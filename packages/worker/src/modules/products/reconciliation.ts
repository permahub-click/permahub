import { canonicalize, sha256 } from '@permahub/shared';
import {
  ContractError,
  strictObject,
  literal,
  opaqueId,
  text,
  integer,
  optional,
  enumeration,
  type CommandResult,
} from '@permahub/shared/contracts/v2';
import { ControlError, prepareAccountReservation, settleReservation, type SqlValue } from '../control-plane/commands';
import { positive, content } from './contracts';

const externalId = text(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/, 256);
const endpoint = strictObject({
  url: (v: unknown, f?: string) => {
    const s = text(/^https:\/\/[^\s]+$/, 2048)(v, f);
    let u: URL;
    try {
      u = new URL(s);
    } catch {
      throw new ContractError(f ?? 'endpoint');
    }
    if (u.protocol !== 'https:' || u.username || u.password || u.hash) throw new ContractError(f ?? 'endpoint');
    return u.href;
  },
  reachable: (v: unknown, f?: string) => {
    if (v !== true && v !== false && v !== null) throw new ContractError(f ?? 'reachable');
    return v;
  },
});
const observation = strictObject({
  schema_version: literal(1),
  network: literal('akash-sandbox'),
  observation_id: opaqueId,
  account_id: opaqueId,
  workload_id: opaqueId,
  observed_generation: positive,
  chain_id: externalId,
  deployment_id: optional(externalId),
  provider_id: optional(externalId),
  lease_id: optional(externalId),
  chain_state: enumeration(['unknown', 'pending', 'confirmed', 'failed'] as const),
  lease_state: enumeration(['unknown', 'open', 'active', 'closing', 'closed'] as const),
  runtime_state: enumeration(['unknown', 'starting', 'ready', 'unhealthy', 'stopped'] as const),
  endpoint: optional(endpoint),
  observed_at: integer,
  external_evidence_ref: text(/^[^\x00-\x20\x7f]{1,512}$/, 512),
});
export type WorkloadObservation = ReturnType<typeof observation>;
export interface ObservationTarget {
  accountId: string;
  workloadId: string;
  desiredGeneration: number;
  desiredState: 'running' | 'stopped';
  chainId: string;
  version: number;
}
/** Server-only authority: implementation authenticates the adapter, correlates
 * tenant/deployment/lease ownership and validates chain/provider evidence. It must
 * never wrap an unauthenticated user-supplied JSON body. No public callback route. */
export interface TrustedObservationPort {
  network: 'akash-sandbox';
  chainId: string;
  source: string;
  observe: (target: ObservationTarget) => Promise<unknown>;
}
interface WorkloadRow {
  id: string;
  account_id: string;
  version: number;
  chain_id: string | null;
  desired_generation: number;
  desired_state: 'running' | 'stopped';
  expires_at: number | null;
  desired_release_id: string;
}
interface OriginCommand {
  id: string;
  key_id: string;
  auth_version: number;
}
const seconds = () => Math.floor(Date.now() / 1000);
const hash = (v: unknown) => sha256(new TextEncoder().encode(canonicalize(v)));
async function originCommand(db: D1DatabaseSession, w: WorkloadRow): Promise<OriginCommand> {
  const c = await db
    .prepare(
      'SELECT id,key_id,auth_version FROM commands WHERE account_id=? AND resource_id=? AND resource_version=? ORDER BY created_at DESC,id DESC LIMIT 1',
    )
    .bind(w.account_id, w.id, w.version)
    .first<OriginCommand>();
  if (!c)
    throw new ControlError('DEPENDENCY_UNAVAILABLE', 503, 'Workload has no authoritative originating operation', true);
  return c;
}
function assertion(db: D1DatabaseSession, id: string, name: string, predicate: string, values: SqlValue[]) {
  return db
    .prepare(`INSERT INTO command_guards VALUES(?,?,CASE WHEN (${predicate}) THEN 1 ELSE 0 END)`)
    .bind(id, name, ...values);
}

export async function recordTrustedWorkloadObservation(
  db: D1DatabaseSession,
  accountId: string,
  workloadId: string,
  port: TrustedObservationPort,
  now = seconds(),
): Promise<{ status: 'recorded' | 'duplicate'; evidence_ref: string }> {
  opaqueId(accountId);
  opaqueId(workloadId);
  opaqueId(port.source, 'source');
  integer(now);
  if (port.network !== 'akash-sandbox' || !port.chainId || /^akashnet(?:-|$)/i.test(port.chainId))
    throw new ControlError(
      'NETWORK_DISABLED',
      403,
      'Observation source must identify an approved isolated Sandbox chain',
    );
  const w = await db
    .prepare('SELECT * FROM product_workloads WHERE id=? AND account_id=?')
    .bind(workloadId, accountId)
    .first<WorkloadRow>();
  if (!w) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Workload not found');
  if (w.chain_id !== port.chainId)
    throw new ControlError('NETWORK_DISABLED', 403, 'Observation source does not match the workload chain');
  const o = observation(
    await port.observe({
      accountId,
      workloadId,
      desiredGeneration: w.desired_generation,
      desiredState: w.desired_state,
      chainId: port.chainId,
      version: w.version,
    }),
  );
  if (o.account_id !== accountId || o.workload_id !== workloadId)
    throw new ControlError('FORBIDDEN', 403, 'Trusted observation tenant/resource does not match its target');
  if (o.chain_id !== port.chainId)
    throw new ControlError('NETWORK_DISABLED', 403, 'Trusted observation chain does not match its source');
  if (o.observed_at > now + 30)
    throw new ControlError('INVALID_ARGUMENT', 400, 'Observation timestamp is in the future');
  if (
    (o.lease_state === 'active' || o.runtime_state === 'ready') &&
    (!o.deployment_id || !o.provider_id || !o.lease_id || o.chain_state !== 'confirmed')
  )
    throw new ControlError(
      'ARTIFACT_INVALID',
      422,
      'Active runtime observations require correlated confirmed deployment, provider and lease identities',
    );
  if (o.runtime_state === 'ready' && o.lease_state !== 'active')
    throw new ControlError('ARTIFACT_INVALID', 422, 'Runtime readiness requires a separately observed active lease');
  const payload = { source: port.source, observation: o },
    payloadHash = await hash(payload);
  async function duplicate() {
    const prior = await db
      .prepare(
        'SELECT id,payload_sha256,account_id,workload_id FROM product_observation_evidence WHERE source=? AND observation_id=?',
      )
      .bind(port.source, o.observation_id)
      .first<{ id: string; payload_sha256: string; account_id: string; workload_id: string }>();
    if (!prior) return null;
    if (prior.payload_sha256 !== payloadHash || prior.account_id !== accountId || prior.workload_id !== workloadId)
      throw new ControlError('IDEMPOTENCY_CONFLICT', 409, 'Observation identity has different evidence');
    return { status: 'duplicate' as const, evidence_ref: prior.id };
  }
  const prior = await duplicate();
  if (prior) return prior;
  if (o.observed_generation !== w.desired_generation)
    throw new ControlError('VERSION_CONFLICT', 409, 'Observation refers to a superseded or future workload generation');
  const c = await originCommand(db, w),
    id = `observation_${crypto.randomUUID()}`,
    fence = crypto.randomUUID();
  try {
    await db.batch([
      assertion(
        db,
        fence,
        'observation-target',
        'EXISTS(SELECT 1 FROM product_workloads WHERE id=? AND account_id=? AND version=? AND desired_generation=? AND chain_id=?)',
        [w.id, w.account_id, w.version, o.observed_generation, o.chain_id],
      ),
      assertion(
        db,
        fence,
        'observation-order',
        'NOT EXISTS(SELECT 1 FROM product_workload_observations WHERE workload_id=? AND (observed_generation>? OR (observed_generation=? AND observed_at>=?)))',
        [w.id, o.observed_generation, o.observed_generation, o.observed_at],
      ),
      db
        .prepare('INSERT INTO product_observation_evidence VALUES(?,?,?,?,?,?,?,?,?,?)')
        .bind(
          id,
          accountId,
          workloadId,
          port.source,
          o.observation_id,
          payloadHash,
          canonicalize(payload),
          o.observed_at,
          now,
          c.id,
        ),
      db
        .prepare(
          `INSERT INTO product_workload_observations(workload_id,observed_generation,chain_id,deployment_id,provider_id,lease_id,chain_state,lease_state,runtime_state,endpoint,endpoint_reachable,observed_at,evidence_ref) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(workload_id) DO UPDATE SET observed_generation=excluded.observed_generation,chain_id=excluded.chain_id,deployment_id=excluded.deployment_id,provider_id=excluded.provider_id,lease_id=excluded.lease_id,chain_state=excluded.chain_state,lease_state=excluded.lease_state,runtime_state=excluded.runtime_state,endpoint=excluded.endpoint,endpoint_reachable=excluded.endpoint_reachable,observed_at=excluded.observed_at,evidence_ref=excluded.evidence_ref`,
        )
        .bind(
          w.id,
          o.observed_generation,
          o.chain_id,
          o.deployment_id ?? null,
          o.provider_id ?? null,
          o.lease_id ?? null,
          o.chain_state,
          o.lease_state,
          o.runtime_state,
          o.endpoint?.url ?? null,
          o.endpoint?.reachable == null ? null : o.endpoint.reachable ? 1 : 0,
          o.observed_at,
          id,
        ),
      db
        .prepare('INSERT INTO audit_events VALUES(?,?,?,?,?,?,?,?)')
        .bind(
          crypto.randomUUID(),
          accountId,
          `system:${port.source}`,
          c.id,
          'workloads.observed',
          workloadId,
          canonicalize({ evidence_ref: id, observed_generation: o.observed_generation }),
          now,
        ),
      db
        .prepare('INSERT INTO outbox(event_id,command_id,account_id,type,resource_id,created_at) VALUES(?,?,?,?,?,?)')
        .bind(crypto.randomUUID(), c.id, accountId, 'workloads.observed', workloadId, now),
    ]);
  } catch (error) {
    const raced = await duplicate();
    if (raced) return raced;
    if (String(error).includes('CHECK constraint failed'))
      throw new ControlError('VERSION_CONFLICT', 409, 'Observation target or freshness changed');
    throw error;
  }
  return { status: 'recorded', evidence_ref: id };
}

export interface ExpiryOptions {
  now?: number;
  limit?: number;
  cleanupDeadlineSeconds?: number;
}
/** Trusted scheduler safety path, not a user command. Retains historical key and
 * originating auth version for traceability, without asserting a new signature.
 * Safety closure remains admissible after owner revocation/policy suspension.
 * Only bounded SQL intent is committed here; external closure stays unknown. */
export async function expireProductWorkloads(
  db: D1DatabaseSession,
  options: ExpiryOptions = {},
): Promise<{ stopped: number; raced: number; operation_ids: string[] }> {
  const now = integer(options.now ?? seconds()),
    limit = options.limit ?? 25,
    cleanup = options.cleanupDeadlineSeconds ?? 300;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isSafeInteger(cleanup) ||
    cleanup < 1 ||
    cleanup > 86400
  )
    throw new ControlError('INVALID_ARGUMENT', 400, 'Bounded expiry poll and cleanup deadline required');
  const due = await db
    .prepare(
      "SELECT * FROM product_workloads WHERE desired_state='running' AND network='akash-sandbox' AND expires_at<=? ORDER BY expires_at,id LIMIT ?",
    )
    .bind(now, limit)
    .all<WorkloadRow>();
  const result = { stopped: 0, raced: 0, operation_ids: [] as string[] };
  for (const w of due.results) {
    const c = await originCommand(db, w),
      id = crypto.randomUUID(),
      key = `expiry_${w.id}_${w.desired_generation}`,
      version = w.version + 1;
    const response: CommandResult = {
      operation_id: id,
      status: 'accepted',
      resource_id: w.id,
      resource_version: version,
      status_url: '/api/v2/operations/query',
    };
    const intentHash = await hash({
      domain: 'permahub-system-expiry-v1',
      account_id: w.account_id,
      workload_id: w.id,
      expected_version: w.version,
      desired_generation: w.desired_generation,
      expires_at: w.expires_at,
    });
    try {
      await db.batch([
        assertion(
          db,
          id,
          'expiry-target',
          "EXISTS(SELECT 1 FROM product_workloads WHERE id=? AND account_id=? AND version=? AND desired_generation=? AND desired_state='running' AND expires_at=? AND expires_at<=?)",
          [w.id, w.account_id, w.version, w.desired_generation, w.expires_at, now],
        ),
        db
          .prepare(
            "INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at,deadline_at) VALUES(?,?,?,?,'workloads.expire',?,?,?,?,'accepted',?,?,?)",
          )
          .bind(
            id,
            w.account_id,
            c.key_id,
            c.auth_version,
            key,
            intentHash,
            w.id,
            version,
            canonicalize(response),
            now,
            now + cleanup,
          ),
        db
          .prepare(
            "UPDATE product_workloads SET desired_state='stopped',desired_generation=desired_generation+1,version=version+1 WHERE id=? AND account_id=? AND version=? AND desired_state='running' AND expires_at<=?",
          )
          .bind(w.id, w.account_id, w.version, now),
        assertion(db, id, 'expiry-cas', 'changes()=1', []),
        db
          .prepare(
            "UPDATE commands SET status='cancelled',error_code='VERSION_CONFLICT',result=json_set(result,'$.status','cancelled') WHERE account_id=? AND resource_id=? AND id<>? AND status IN ('accepted','running')",
          )
          .bind(w.account_id, w.id, id),
        db.prepare('INSERT INTO audit_events VALUES(?,?,?,?,?,?,?,?)').bind(
          crypto.randomUUID(),
          w.account_id,
          'system:expiry',
          id,
          'workloads.expired',
          w.id,
          canonicalize({
            source_operation_id: c.id,
            expired_at: w.expires_at,
            desired_generation: w.desired_generation + 1,
          }),
          now,
        ),
        db
          .prepare(
            "INSERT INTO outbox(event_id,command_id,account_id,type,resource_id,created_at) VALUES(?,?,?,'workloads.stop',?,?)",
          )
          .bind(crypto.randomUUID(), id, w.account_id, w.id, now),
        db
          .prepare(
            "INSERT INTO reconcile_jobs(id,account_id,command_id,resource_id,state,next_run_at,deadline_at) VALUES(?,?,?,?,'due',?,?)",
          )
          .bind(crypto.randomUUID(), w.account_id, id, w.id, now, now + cleanup),
      ]);
      result.stopped++;
      result.operation_ids.push(id);
    } catch (error) {
      const current = await db
        .prepare('SELECT version,desired_state,expires_at FROM product_workloads WHERE id=? AND account_id=?')
        .bind(w.id, w.account_id)
        .first<{ version: number; desired_state: string; expires_at: number | null }>();
      if (
        !current ||
        current.version !== w.version ||
        current.desired_state !== 'running' ||
        current.expires_at !== w.expires_at
      ) {
        result.raced++;
        continue;
      }
      throw error;
    }
  }
  return result;
}

export interface StorageRenewalContent {
  path: string;
  locator: string;
  sha256: string;
  size: number;
}
export interface StorageRenewalPort {
  network: 'irys-devnet';
  prepare: (input: {
    id: string;
    resourceId: string;
    manifestSha256: string;
  }) => Promise<{ manifestSha256: string; contents: StorageRenewalContent[] }>;
  writeReceipt: (input: {
    generationId: string;
    manifestSha256: string;
    contents: StorageRenewalContent[];
  }) => Promise<{ receiptRef: string }>;
  readback: (input: { receiptRef: string; contents: StorageRenewalContent[] }) => Promise<{ evidenceRef: string }>;
  verify: (input: { receiptRef: string; evidenceRef: string; manifestSha256: string }) => Promise<void>;
}
/** Uncertain publication is held for explicit reconciliation, never resubmitted.
 * The port owns separately approved publication authority; no signer lives here. */
export async function renewStorageGenerations(
  db: D1DatabaseSession,
  port: StorageRenewalPort,
  options: { owner: string; now?: number; limit?: number },
) {
  if (port.network !== 'irys-devnet') throw new ControlError('NETWORK_DISABLED', 403, 'Irys Devnet required');
  const now = integer(options.now ?? seconds()),
    limit = options.limit ?? 25;
  if (!options.owner || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new ControlError('INVALID_ARGUMENT', 400, 'Bounded renewal poll required');
  // One bounded scan covers resource pointers and active Site release pointers.
  const due = await db
    .prepare(
      "SELECT g.*,a.version AS pointer_version,0 AS is_site FROM product_generations g JOIN product_active_generations a ON a.generation_id=g.id AND a.resource_id=g.resource_id WHERE g.state='verified' AND g.prepare_due_at<=? AND NOT EXISTS(SELECT 1 FROM storage_renewal_jobs j WHERE j.source_generation_id=g.id) UNION SELECT g.*,0 AS pointer_version,1 AS is_site FROM site_channels c JOIN site_releases r ON r.id=c.active_release_id AND r.site_id=c.site_id AND r.account_id=c.account_id LEFT JOIN site_release_active_generations a ON a.release_id=r.id JOIN product_generations g ON g.id=COALESCE(a.generation_id,r.generation_id) AND g.resource_id=r.site_id AND g.account_id=r.account_id WHERE c.route_state='active' AND g.state='verified' AND g.content_scope='site-assets' AND (g.prepare_due_at<=? OR g.cycle_due_at<=?) AND NOT EXISTS(SELECT 1 FROM storage_renewal_jobs j WHERE j.source_generation_id=g.id) ORDER BY prepare_due_at,id LIMIT ?",
    )
    .bind(now, now, now, limit)
    .all<{
      id: string;
      account_id: string;
      resource_id: string;
      content_scope: string;
      manifest_sha256: string;
      pointer_version: number;
      is_site: number;
    }>();
  const result = { claimed: 0, activated: 0, failed: 0 };
  for (const g of due.results) {
    const isSite = g.is_site === 1;
    const targets = isSite
      ? (
          await db
            .prepare(
              "SELECT DISTINCT r.id,COALESCE(a.version,0) AS version FROM site_channels c JOIN site_releases r ON r.id=c.active_release_id AND r.site_id=c.site_id AND r.account_id=c.account_id LEFT JOIN site_release_active_generations a ON a.release_id=r.id WHERE c.route_state='active' AND r.site_id=? AND r.account_id=? AND COALESCE(a.generation_id,r.generation_id)=?",
            )
            .bind(g.resource_id, g.account_id, g.id)
            .all<{ id: string; version: number }>()
        ).results
      : [];
    if (isSite && !targets.length) continue;
    const pointerGuards = (fence: string) =>
      targets.map((t) =>
        assertion(
          db,
          fence,
          'site-renewal-pointer-' + t.id,
          "EXISTS(SELECT 1 FROM site_releases r LEFT JOIN site_release_active_generations a ON a.release_id=r.id WHERE r.id=? AND r.site_id=? AND r.account_id=? AND COALESCE(a.generation_id,r.generation_id)=? AND COALESCE(a.version,0)=? AND EXISTS(SELECT 1 FROM site_channels c WHERE c.active_release_id=r.id AND c.site_id=r.site_id AND c.route_state='active'))",
          [t.id, g.resource_id, g.account_id, g.id, t.version],
        ),
      );
    const id = crypto.randomUUID();
    const claim = await db
      .prepare(
        "INSERT INTO storage_renewal_jobs(source_generation_id,generation_id,owner,state,created_at) VALUES(?,?,?,'prepared',?) ON CONFLICT(source_generation_id) DO NOTHING",
      )
      .bind(g.id, id, options.owner, now)
      .run();
    if (!claim.meta.changes) continue;
    result.claimed++;
    let publishing = false;
    try {
      const policy = await db
        .prepare(
          "SELECT version FROM meter_policies WHERE account_id=? AND meter='storage_bytes' AND window='irys-devnet' AND credit_kind='STORAGE_CREDIT' AND limit_amount IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL",
        )
        .bind(g.account_id)
        .first<{ version: number }>();
      if (!policy) throw new ControlError('POLICY_UNCONFIGURED', 503, 'Approved storage renewal policy required');
      const p = await port.prepare({ id: g.id, resourceId: g.resource_id, manifestSha256: g.manifest_sha256 });
      p.contents = p.contents.map((c) => content(c)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      if (new Set(p.contents.map((c) => c.path)).size !== p.contents.length)
        throw new ControlError('INTEGRITY_MISMATCH', 422, 'Duplicate renewal content');
      const old = await db
        .prepare(
          'SELECT path,content_sha256 AS sha256,size FROM product_generation_contents WHERE generation_id=? ORDER BY path',
        )
        .bind(g.id)
        .all<{ path: string; sha256: string; size: number }>();
      if (
        canonicalize(old.results) !== canonicalize(p.contents.map(({ path, sha256, size }) => ({ path, sha256, size })))
      )
        throw new ControlError('INTEGRITY_MISMATCH', 422, 'Renewal must preserve the complete required content set');
      if (
        !/^[a-f0-9]{64}$/.test(p.manifestSha256) ||
        !p.contents.length ||
        (await hash(p.contents)) !== p.manifestSha256
      )
        throw new ControlError('INTEGRITY_MISMATCH', 422, 'Renewal manifest mismatch');
      // Recheck authority after preparation, immediately before the first possible
      // publication. A final activation guard alone cannot prevent revoked spend.
      const admission = crypto.randomUUID();
      const origin = await db
        .prepare(
          'SELECT id,key_id,auth_version FROM commands WHERE account_id=? AND resource_id=? ORDER BY created_at,id LIMIT 1',
        )
        .bind(g.account_id, g.id)
        .first<OriginCommand>();
      if (!origin)
        throw new ControlError(
          'DEPENDENCY_UNAVAILABLE',
          503,
          'Renewal requires a traced originating generation operation',
        );
      const bytes = p.contents.reduce((sum, c) => sum + c.size, 0);
      const capacity = await prepareAccountReservation(
        db,
        g.account_id,
        id,
        {
          meter: 'storage_bytes',
          window: 'irys-devnet',
          creditKind: 'STORAGE_CREDIT',
          amount: bytes,
          expiresAt: now + 56 * 86400,
        },
        now,
      );
      await db.batch([
        ...capacity.guards.map((guard) => assertion(db, admission, guard.name, guard.predicate, guard.values)),
        assertion(
          db,
          admission,
          'renewal-publish-policy',
          "EXISTS(SELECT 1 FROM meter_policies p JOIN accounts a ON a.id=p.account_id WHERE p.account_id=? AND a.status='active' AND p.meter='storage_bytes' AND p.window='irys-devnet' AND p.credit_kind='STORAGE_CREDIT' AND p.version=? AND p.limit_amount IS NOT NULL AND p.approved_by IS NOT NULL AND p.approved_at IS NOT NULL)",
          [g.account_id, policy.version],
        ),
        ...(isSite
          ? pointerGuards(admission)
          : [
              assertion(
                db,
                admission,
                'renewal-publish-pointer',
                'EXISTS(SELECT 1 FROM product_active_generations WHERE resource_id=? AND account_id=? AND generation_id=? AND version=?)',
                [g.resource_id, g.account_id, g.id, g.pointer_version],
              ),
            ]),
        db
          .prepare(
            "UPDATE storage_renewal_jobs SET state='publishing' WHERE source_generation_id=? AND generation_id=? AND owner=? AND state='prepared'",
          )
          .bind(g.id, id, options.owner),
        assertion(db, admission, 'renewal-publish-claim', 'changes()=1', []),
        db
          .prepare(
            "INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at,deadline_at) VALUES(?,?,?,?,'storage.renew',?,?,?,1,'running',?,?,?)",
          )
          .bind(
            id,
            g.account_id,
            origin.key_id,
            origin.auth_version,
            `renew_${g.id}`,
            await hash({ source_generation_id: g.id, manifest_sha256: p.manifestSha256 }),
            id,
            canonicalize({
              operation_id: id,
              status: 'running',
              resource_id: id,
              resource_version: 1,
              status_url: '/api/v2/operations/query',
            }),
            now,
            now + 56 * 86400,
          ),
        ...capacity.statements,
      ]);
      publishing = true;
      const receipt = await port.writeReceipt({ ...p, generationId: id });
      if (!receipt.receiptRef) throw new Error('Missing receipt');
      await db
        .prepare('UPDATE storage_renewal_jobs SET receipt_ref=? WHERE source_generation_id=?')
        .bind(receipt.receiptRef, g.id)
        .run();
      const readback = await port.readback({ receiptRef: receipt.receiptRef, contents: p.contents });
      if (!readback.evidenceRef) throw new Error('Missing readback evidence');
      await port.verify({
        receiptRef: receipt.receiptRef,
        evidenceRef: readback.evidenceRef,
        manifestSha256: p.manifestSha256,
      });
      // Only this trusted verification can establish publication consumption.
      // Ambiguous writes/readbacks retain their held reservation.
      const reservation = await db
        .prepare('SELECT id FROM reservations WHERE command_id=?')
        .bind(id)
        .first<{ id: string }>();
      if (!reservation) throw new Error('Missing renewal reservation');
      await settleReservation(db, reservation.id, `renewal_${id}`, bytes);
      const fence = crypto.randomUUID();
      await db.batch([
        assertion(db, fence, 'renewal-account', "EXISTS(SELECT 1 FROM accounts WHERE id=? AND status='active')", [
          g.account_id,
        ]),
        assertion(
          db,
          fence,
          'renewal-policy',
          "EXISTS(SELECT 1 FROM meter_policies WHERE account_id=? AND meter='storage_bytes' AND window='irys-devnet' AND version=? AND approved_by IS NOT NULL AND approved_at IS NOT NULL)",
          [g.account_id, policy.version],
        ),
        ...(isSite
          ? pointerGuards(fence)
          : [
              assertion(
                db,
                fence,
                'renewal-pointer',
                'EXISTS(SELECT 1 FROM product_active_generations WHERE resource_id=? AND generation_id=? AND version=?)',
                [g.resource_id, g.id, g.pointer_version],
              ),
            ]),
        // Trace Site activation to its originating generation operation.
        ...(isSite
          ? [
              db
                .prepare(
                  "INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at) SELECT ?,account_id,key_id,auth_version,'sites.renew',?,?,?,1,'succeeded',?,? FROM commands WHERE account_id=? AND resource_id=? ORDER BY created_at,id LIMIT 1 ON CONFLICT(id) DO NOTHING",
                )
                .bind(
                  id,
                  'site_renew_' + g.id,
                  await hash({ source_generation_id: g.id, generation_id: id }),
                  id,
                  canonicalize({
                    operation_id: id,
                    status: 'succeeded',
                    resource_id: id,
                    resource_version: 1,
                    status_url: '/api/v2/operations/query',
                  }),
                  now,
                  g.account_id,
                  g.id,
                ),
            ]
          : []),
        db
          .prepare(
            "INSERT INTO product_generations(id,account_id,resource_id,predecessor_id,state,content_scope,network,manifest_sha256,version,created_at) VALUES(?,?,?,?,'preparing',?,'irys-devnet',?,1,?)",
          )
          .bind(id, g.account_id, g.resource_id, g.id, g.content_scope, p.manifestSha256, now),
        ...p.contents.map((c) =>
          db
            .prepare('INSERT INTO product_generation_contents VALUES(?,?,?,?,?)')
            .bind(id, c.path, c.locator, c.sha256, c.size),
        ),
        db
          .prepare(
            "UPDATE product_generations SET state='verified',version=2,verified_at=?,evidence_ref=?,prepare_due_at=?,cycle_due_at=? WHERE id=?",
          )
          .bind(now, readback.evidenceRef, now + 52 * 86400, now + 56 * 86400, id),
        ...(isSite
          ? targets.flatMap((t) => [
              db
                .prepare(
                  'INSERT INTO site_release_active_generations(release_id,generation_id,version,activated_at) VALUES(?,?,1,?) ON CONFLICT(release_id) DO UPDATE SET generation_id=excluded.generation_id,version=site_release_active_generations.version+1,activated_at=excluded.activated_at WHERE site_release_active_generations.version=?',
                )
                .bind(t.id, id, String(now), t.version),
              assertion(db, fence, 'site-renewal-cas-' + t.id, 'changes()=1', []),
              db
                .prepare('INSERT INTO audit_events VALUES(?,?,?,?,?,?,?,?)')
                .bind(
                  crypto.randomUUID(),
                  g.account_id,
                  'system:renewal',
                  id,
                  'site.renewal.activated',
                  t.id,
                  canonicalize({ old_generation_id: g.id, new_generation_id: id }),
                  now,
                ),
            ])
          : [
              db
                .prepare(
                  'UPDATE product_active_generations SET generation_id=?,version=version+1,activation_evidence_ref=NULL WHERE resource_id=? AND generation_id=? AND version=?',
                )
                .bind(id, g.resource_id, g.id, g.pointer_version),
            ]),
        db
          .prepare("UPDATE storage_renewal_jobs SET state='verified',evidence_ref=? WHERE source_generation_id=?")
          .bind(readback.evidenceRef, g.id),
        db
          .prepare("UPDATE commands SET status='succeeded',result=json_set(result,'$.status','succeeded') WHERE id=?")
          .bind(id),
      ]);
      result.activated++;
    } catch {
      await db
        .prepare('UPDATE storage_renewal_jobs SET state=? WHERE source_generation_id=? AND owner=?')
        .bind(publishing ? 'outcome_unknown' : 'failed', g.id, options.owner)
        .run();
      result.failed++;
    }
  }
  return result;
}
