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
import { generationStorageGuards } from './quota';
import { liveResourcePredicate } from '../access/policy';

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
  account_id: string;
  key_id: string;
  auth_version: number;
}
const seconds = () => Math.floor(Date.now() / 1000);
const hash = (v: unknown) => sha256(new TextEncoder().encode(canonicalize(v)));
async function originCommand(db: D1DatabaseSession, w: WorkloadRow): Promise<OriginCommand> {
  const c = await db
    .prepare(
      'SELECT c.id,c.account_id,c.key_id,c.auth_version FROM commands c JOIN product_workloads w ON w.id=c.resource_id WHERE w.account_id=? AND w.id=? AND c.resource_version=? ORDER BY c.created_at DESC,c.id DESC LIMIT 1',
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
  /** Preparation may stage signed bytes but MUST NOT publish them. Replays use the same source identity. */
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
  /** Read-only lookup: neither unknown nor not_found authorizes another write. */
  reconcile?: (input: {
    generationId: string;
    manifestSha256: string;
    contents: StorageRenewalContent[];
  }) => Promise<{ status: 'verified'; receiptRef: string } | { status: 'unknown' | 'not_found' }>;
  readback: (input: { receiptRef: string; contents: StorageRenewalContent[] }) => Promise<{ evidenceRef: string }>;
  verify: (input: { receiptRef: string; evidenceRef: string; manifestSha256: string }) => Promise<void>;
}
interface RenewalSource {
  id: string;
  account_id: string;
  resource_id: string;
  content_scope: string;
  manifest_sha256: string;
  pointer_version: number | null;
}
interface RenewalJob {
  source_generation_id: string;
  generation_id: string;
  owner: string;
  state: 'prepared' | 'publishing' | 'verified' | 'failed' | 'outcome_unknown';
  receipt_ref: string | null;
  evidence_ref: string | null;
  lease_until: number | null;
  attempts: number;
  version: number;
  prepared_manifest_sha256: string | null;
  prepared_contents: string | null;
  target_snapshot: string | null;
  policy_version: number | null;
  publication_attempted_at: number | null;
}
interface RenewalTargets {
  pointerVersion: number | null;
  releases: { id: string; version: number }[];
}
class RenewalAttention extends Error {}
const siteRenewalTargetsSql =
  "SELECT r.id,COALESCE(a.version,0) AS version FROM site_releases r LEFT JOIN site_release_active_generations a ON a.release_id=r.id WHERE r.site_id=? AND r.account_id=? AND COALESCE(a.generation_id,r.generation_id)=? AND EXISTS(SELECT 1 FROM site_channels c WHERE c.active_release_id=r.id AND c.site_id=r.site_id AND c.account_id=r.account_id AND c.route_state='active')";
const renewalActiveSql =
  "(a.generation_id IS NOT NULL OR (g.content_scope='site-assets' AND EXISTS(SELECT 1 FROM site_releases r LEFT JOIN site_release_active_generations s ON s.release_id=r.id WHERE r.site_id=g.resource_id AND r.account_id=g.account_id AND COALESCE(s.generation_id,r.generation_id)=g.id AND EXISTS(SELECT 1 FROM site_channels c WHERE c.active_release_id=r.id AND c.site_id=r.site_id AND c.account_id=r.account_id AND c.route_state='active'))))";
const MAX_RENEWAL_ATTEMPTS = 8;
/** Every attempted publication has one immutable successor/command identity.
 * Expired leases only permit read-only reconciliation after the publishing marker.
 * Known pre-effect failures may retry; ambiguous effects never call writeReceipt again. */
export async function renewStorageGenerations(
  db: D1DatabaseSession,
  port: StorageRenewalPort,
  options: { owner: string; now?: number; limit?: number; leaseSeconds?: number; clock?: () => number },
) {
  if (port.network !== 'irys-devnet') throw new ControlError('NETWORK_DISABLED', 403, 'Irys Devnet required');
  const clock = options.clock ?? (options.now === undefined ? seconds : () => options.now!);
  const now = integer(clock()),
    limit = options.limit ?? 25,
    leaseSeconds = options.leaseSeconds ?? 300;
  if (
    !options.owner ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isSafeInteger(leaseSeconds) ||
    leaseSeconds < 1 ||
    leaseSeconds > 3600
  )
    throw new ControlError('INVALID_ARGUMENT', 400, 'Bounded renewal poll and lease required');
  // Existing unfinished jobs remain discoverable even if their source ceased to
  // be active. They retain publication liability and must reconcile or alert.
  const due = await db
    .prepare(
      `SELECT g.*,a.version AS pointer_version FROM product_generations g
     LEFT JOIN product_active_generations a ON a.generation_id=g.id AND a.resource_id=g.resource_id AND a.account_id=g.account_id
     LEFT JOIN storage_renewal_jobs j ON j.source_generation_id=g.id
     WHERE g.state='verified' AND (
       (j.source_generation_id IS NULL AND ${liveResourcePredicate('g.resource_id')} AND (g.prepare_due_at<=? OR g.cycle_due_at<=?) AND ${renewalActiveSql})
       OR (j.state<>'verified' AND j.manual_attention=0 AND j.next_run_at<=? AND (j.lease_until IS NULL OR j.lease_until<=?)))
     ORDER BY COALESCE(j.next_run_at,g.prepare_due_at,g.cycle_due_at),g.id LIMIT ?`,
    )
    .bind(now, now, now, now, limit)
    .all<RenewalSource>();
  const result = { claimed: 0, activated: 0, failed: 0 };
  for (const g of due.results) {
    const claimAt = integer(clock());
    await db
      .prepare(
        "INSERT INTO storage_renewal_jobs(source_generation_id,generation_id,owner,state,created_at,next_run_at,updated_at) VALUES(?,?,?,'prepared',?,?,?) ON CONFLICT(source_generation_id) DO NOTHING",
      )
      .bind(g.id, crypto.randomUUID(), options.owner, claimAt, claimAt, claimAt)
      .run();
    const job = await db
      .prepare(
        "UPDATE storage_renewal_jobs SET owner=?,lease_until=?,attempts=attempts+1,version=version+1,updated_at=? WHERE source_generation_id=? AND state<>'verified' AND manual_attention=0 AND next_run_at<=? AND (lease_until IS NULL OR lease_until<=?) RETURNING *",
      )
      .bind(options.owner, claimAt + leaseSeconds, claimAt, g.id, claimAt, claimAt)
      .first<RenewalJob>();
    if (!job) continue;
    result.claimed++;
    const id = job.generation_id;
    // Include version as well as owner: a caller may reuse the same owner name
    // after a restart, but can never reuse its predecessor's lease capability.
    const ownedSql = 'source_generation_id=? AND generation_id=? AND owner=? AND version=? AND lease_until>?';
    const owned = () => [g.id, id, options.owner, job.version, integer(clock())] as SqlValue[];
    const leaseGuard = (fence: string) =>
      assertion(
        db,
        fence,
        'renewal-lease',
        `EXISTS(SELECT 1 FROM storage_renewal_jobs WHERE ${ownedSql} AND state<>'verified' AND manual_attention=0)`,
        owned(),
      );
    const persist = async (sql: string, values: SqlValue[]) => {
      const changed = await db
        .prepare(`UPDATE storage_renewal_jobs SET ${sql},updated_at=? WHERE ${ownedSql}`)
        .bind(...values, integer(clock()), ...owned())
        .run();
      if (changed.meta.changes !== 1)
        throw new ControlError('VERSION_CONFLICT', 409, 'Renewal lease changed or expired');
    };
    try {
      let targets: RenewalTargets;
      let p: { manifestSha256: string; contents: StorageRenewalContent[] };
      const wasAttempted =
        job.publication_attempted_at !== null || job.state === 'publishing' || job.state === 'outcome_unknown';
      if (
        wasAttempted &&
        (!job.prepared_contents || !job.prepared_manifest_sha256 || !job.target_snapshot || job.policy_version === null)
      )
        throw new RenewalAttention('PREPARED_EVIDENCE_MISSING');
      if (wasAttempted) {
        targets = JSON.parse(job.target_snapshot!) as RenewalTargets;
        p = { manifestSha256: job.prepared_manifest_sha256!, contents: JSON.parse(job.prepared_contents!) };
      } else {
        targets = {
          pointerVersion: g.pointer_version,
          releases:
            g.content_scope === 'site-assets'
              ? (
                  await db
                    .prepare(siteRenewalTargetsSql)
                    .bind(g.resource_id, g.account_id, g.id)
                    .all<{ id: string; version: number }>()
                ).results
              : [],
        };
        if (targets.pointerVersion === null && !targets.releases.length)
          throw new RenewalAttention('SOURCE_NO_LONGER_ACTIVE');
        const policy = await db
          .prepare(
            "SELECT version FROM meter_policies WHERE account_id=? AND meter='storage_bytes' AND window='irys-devnet' AND credit_kind='STORAGE_CREDIT' AND limit_amount IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL",
          )
          .bind(g.account_id)
          .first<{ version: number }>();
        if (!policy) throw new ControlError('POLICY_UNCONFIGURED', 503, 'Approved storage renewal policy required');
        job.policy_version = policy.version;
        // Reconfirm the same durable staged IDs on a pre-effect retry. This can
        // refresh a publisher's bounded stage lease without re-signing bytes;
        // changing an already staged manifest must never create a new intent.
        p = await port.prepare({ id: g.id, resourceId: g.resource_id, manifestSha256: g.manifest_sha256 });
        if (
          job.prepared_contents &&
          (job.prepared_manifest_sha256 !== p.manifestSha256 ||
            canonicalize(JSON.parse(job.prepared_contents)) !==
              canonicalize([...p.contents].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))))
        )
          throw new RenewalAttention('PREPARED_IDENTITY_CHANGED');
      }
      p.contents = p.contents.map((c) => content(c)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      if (
        new Set(p.contents.map((c) => c.path)).size !== p.contents.length ||
        !p.contents.length ||
        !/^[a-f0-9]{64}$/.test(p.manifestSha256) ||
        (await hash(p.contents)) !== p.manifestSha256
      )
        throw new ControlError('INTEGRITY_MISMATCH', 422, 'Renewal manifest mismatch');
      const old = await db
        .prepare(
          'SELECT path,content_sha256 AS sha256,size FROM product_generation_contents WHERE generation_id=? ORDER BY path',
        )
        .bind(g.id)
        .all<{ path: string; sha256: string; size: number }>();
      // D1's binary UTF-8 collation differs from the protocol's UTF-16 path
      // comparator for supplementary-plane characters. Compare both sets in
      // the same canonical order rather than trusting SQL ORDER BY.
      old.results.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      if (
        canonicalize(old.results) !== canonicalize(p.contents.map(({ path, sha256, size }) => ({ path, sha256, size })))
      )
        throw new ControlError('INTEGRITY_MISMATCH', 422, 'Renewal must preserve the complete required content set');
      if (
        !targets ||
        !(targets.pointerVersion === null || Number.isSafeInteger(targets.pointerVersion)) ||
        !Array.isArray(targets.releases) ||
        targets.releases.some((t) => typeof t.id !== 'string' || !Number.isSafeInteger(t.version) || t.version < 0)
      )
        throw new RenewalAttention('TARGET_EVIDENCE_INVALID');
      const pointerGuards = (fence: string) => [
        leaseGuard(fence),
        assertion(db, fence, 'renewal-resource-live', liveResourcePredicate('?'), [g.resource_id]),
        assertion(
          db,
          fence,
          'renewal-resource-pointer',
          targets.pointerVersion !== null
            ? 'EXISTS(SELECT 1 FROM product_active_generations WHERE resource_id=? AND account_id=? AND generation_id=? AND version=?)'
            : 'NOT EXISTS(SELECT 1 FROM product_active_generations WHERE resource_id=? AND account_id=? AND generation_id=?)',
          targets.pointerVersion !== null
            ? [g.resource_id, g.account_id, g.id, targets.pointerVersion]
            : [g.resource_id, g.account_id, g.id],
        ),
        ...(g.content_scope === 'site-assets'
          ? [
              assertion(db, fence, 'site-renewal-target-set', `(SELECT COUNT(*) FROM (${siteRenewalTargetsSql}))=?`, [
                g.resource_id,
                g.account_id,
                g.id,
                targets.releases.length,
              ]),
              ...targets.releases.map((t) =>
                assertion(
                  db,
                  fence,
                  'site-renewal-pointer-' + t.id,
                  `EXISTS(SELECT 1 FROM (${siteRenewalTargetsSql}) t WHERE t.id=? AND t.version=?)`,
                  [g.resource_id, g.account_id, g.id, t.id, t.version],
                ),
              ),
            ]
          : []),
      ];
      const bytes = p.contents.reduce((sum, c) => sum + c.size, 0);
      if (!Number.isSafeInteger(bytes) || bytes < 0)
        throw new ControlError('INVALID_ARGUMENT', 400, 'Nonnegative bounded renewal bytes required');
      let receiptRef = job.receipt_ref;
      if (!wasAttempted) {
        // Staged IDs, complete content set and exact pointer set survive process
        // interruption. Publishing cannot begin until this evidence is durable.
        await persist(
          "state='prepared',prepared_manifest_sha256=?,prepared_contents=?,target_snapshot=?,policy_version=?",
          [p.manifestSha256, canonicalize(p.contents), canonicalize(targets), job.policy_version],
        );
        const origin = await db
          .prepare(
            'SELECT c.id,c.account_id,c.key_id,c.auth_version FROM commands c JOIN product_generations g ON g.id=c.resource_id WHERE g.account_id=? AND g.id=? ORDER BY c.created_at,c.id LIMIT 1',
          )
          .bind(g.account_id, g.id)
          .first<OriginCommand>();
        if (!origin)
          throw new ControlError(
            'DEPENDENCY_UNAVAILABLE',
            503,
            'Renewal requires a traced originating generation operation',
          );
        const publishAt = integer(clock());
        // Empty objects still require approved publication policy and durable
        // command intent. They consume zero storage bytes, so do not create an
        // invalid zero-amount reservation or invent a positive byte charge.
        const capacity =
          bytes === 0
            ? { guards: [], statements: [] }
            : await prepareAccountReservation(
                db,
                g.account_id,
                id,
                {
                  meter: 'storage_bytes',
                  window: 'irys-devnet',
                  creditKind: 'STORAGE_CREDIT',
                  amount: bytes,
                  expiresAt: publishAt + 56 * 86400,
                },
                publishAt,
              );
        const admission = crypto.randomUUID();
        await db.batch([
          ...capacity.guards.map((guard) => assertion(db, admission, guard.name, guard.predicate, guard.values)),
          assertion(
            db,
            admission,
            'renewal-publish-policy',
            "EXISTS(SELECT 1 FROM meter_policies p JOIN accounts a ON a.id=p.account_id WHERE p.account_id=? AND a.status='active' AND p.meter='storage_bytes' AND p.window='irys-devnet' AND p.credit_kind='STORAGE_CREDIT' AND p.version=? AND p.limit_amount IS NOT NULL AND p.approved_by IS NOT NULL AND p.approved_at IS NOT NULL)",
            [g.account_id, job.policy_version],
          ),
          ...pointerGuards(admission),
          ...generationStorageGuards(g.account_id, g.resource_id, bytes).map((guard) =>
            assertion(db, admission, guard.name, guard.predicate, guard.values),
          ),
          db
            .prepare(
              `UPDATE storage_renewal_jobs SET state='publishing',publication_attempted_at=?,lease_until=?,last_error=NULL,updated_at=? WHERE ${ownedSql} AND state='prepared' AND publication_attempted_at IS NULL`,
            )
            .bind(publishAt, publishAt + leaseSeconds, publishAt, ...owned()),
          assertion(db, admission, 'renewal-publish-claim', 'changes()=1', []),
          db
            .prepare(
              "INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at,deadline_at) VALUES(?,?,?,?,'storage.renew',?,?,?,1,'running',?,?,?)",
            )
            .bind(
              id,
              origin.account_id,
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
              publishAt,
              publishAt + 56 * 86400,
            ),
          ...capacity.statements,
        ]);
        // No call after an expired lease, even if a slow admission consumed it.
        await db.batch([leaseGuard(crypto.randomUUID())]);
        const receipt = await port.writeReceipt({ ...p, generationId: id });
        if (!receipt.receiptRef || receipt.receiptRef.length > 512 || /[\x00-\x20\x7f]/.test(receipt.receiptRef))
          throw new ControlError('INTEGRITY_MISMATCH', 422, 'Missing or invalid renewal receipt');
        receiptRef = receipt.receiptRef;
        await persist('receipt_ref=?', [receiptRef]);
      } else if (!receiptRef) {
        if (!port.reconcile) throw new RenewalAttention('PROVIDER_RECONCILIATION_UNAVAILABLE');
        const resolved = await port.reconcile({ ...p, generationId: id });
        if (resolved.status === 'not_found') throw new RenewalAttention('PROVIDER_OUTCOME_NOT_FOUND');
        if (resolved.status !== 'verified')
          throw new ControlError('DEPENDENCY_UNAVAILABLE', 503, 'Renewal provider outcome remains unknown', true);
        if (!resolved.receiptRef || resolved.receiptRef.length > 512 || /[\x00-\x20\x7f]/.test(resolved.receiptRef))
          throw new RenewalAttention('PROVIDER_RECEIPT_INVALID');
        receiptRef = resolved.receiptRef;
        await persist("state='publishing',receipt_ref=?", [receiptRef]);
      }
      let evidenceRef = job.evidence_ref;
      if (!evidenceRef) {
        const readback = await port.readback({ receiptRef: receiptRef!, contents: p.contents });
        if (!readback.evidenceRef || readback.evidenceRef.length > 512 || /[\x00-\x20\x7f]/.test(readback.evidenceRef))
          throw new ControlError('INTEGRITY_MISMATCH', 422, 'Missing or invalid readback evidence');
        await port.verify({
          receiptRef: receiptRef!,
          evidenceRef: readback.evidenceRef,
          manifestSha256: p.manifestSha256,
        });
        evidenceRef = readback.evidenceRef;
        await persist('evidence_ref=?', [evidenceRef]);
      }
      const reservation = await db
        .prepare('SELECT id FROM reservations WHERE command_id=?')
        .bind(id)
        .first<{ id: string }>();
      if (bytes > 0 && !reservation) throw new RenewalAttention('RESERVATION_EVIDENCE_MISSING');
      if (bytes === 0 && reservation) throw new RenewalAttention('ZERO_BYTE_RESERVATION_MISMATCH');
      // Unique settlement is replay safe; failed activation keeps the same
      // provisional liability, never a refund or another reservation. Empty
      // generations have no storage reservation or byte-settlement receipt.
      await db.batch([leaseGuard(crypto.randomUUID())]);
      if (reservation) await settleReservation(db, reservation.id, `renewal_${id}`, bytes);
      const fence = crypto.randomUUID(),
        activatedAt = integer(clock());
      await db.batch([
        assertion(db, fence, 'renewal-account', "EXISTS(SELECT 1 FROM accounts WHERE id=? AND status='active')", [
          g.account_id,
        ]),
        assertion(
          db,
          fence,
          'renewal-policy',
          "EXISTS(SELECT 1 FROM meter_policies WHERE account_id=? AND meter='storage_bytes' AND window='irys-devnet' AND credit_kind='STORAGE_CREDIT' AND version=? AND limit_amount IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL)",
          [g.account_id, job.policy_version],
        ),
        ...pointerGuards(fence),
        ...generationStorageGuards(g.account_id, g.resource_id, bytes, id).map((guard) =>
          assertion(db, fence, guard.name, guard.predicate, guard.values),
        ),
        db
          .prepare(
            "INSERT INTO product_generations(id,account_id,resource_id,predecessor_id,state,content_scope,network,manifest_sha256,version,created_at) VALUES(?,?,?,?,'preparing',?,'irys-devnet',?,1,?)",
          )
          .bind(id, g.account_id, g.resource_id, g.id, g.content_scope, p.manifestSha256, activatedAt),
        ...p.contents.map((c) =>
          db
            .prepare('INSERT INTO product_generation_contents VALUES(?,?,?,?,?)')
            .bind(id, c.path, c.locator, c.sha256, c.size),
        ),
        db
          .prepare(
            "UPDATE product_generations SET state='verified',version=2,verified_at=?,evidence_ref=?,prepare_due_at=?,cycle_due_at=? WHERE id=?",
          )
          .bind(activatedAt, evidenceRef, activatedAt + 52 * 86400, activatedAt + 56 * 86400, id),
        ...targets.releases.flatMap((t) => [
          db
            .prepare(
              'INSERT INTO site_release_active_generations(release_id,generation_id,version,activated_at) VALUES(?,?,1,?) ON CONFLICT(release_id) DO UPDATE SET generation_id=excluded.generation_id,version=site_release_active_generations.version+1,activated_at=excluded.activated_at WHERE site_release_active_generations.version=?',
            )
            .bind(t.id, id, String(activatedAt), t.version),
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
              canonicalize({ old_generation_id: g.id, new_generation_id: id, storage_bytes: bytes }),
              activatedAt,
            ),
        ]),
        ...(targets.pointerVersion !== null
          ? [
              db
                .prepare(
                  'UPDATE product_active_generations SET generation_id=?,version=version+1,activation_evidence_ref=NULL WHERE resource_id=? AND account_id=? AND generation_id=? AND version=?',
                )
                .bind(id, g.resource_id, g.account_id, g.id, targets.pointerVersion),
              assertion(db, fence, 'renewal-resource-cas', 'changes()=1', []),
              db
                .prepare('INSERT INTO audit_events VALUES(?,?,?,?,?,?,?,?)')
                .bind(
                  crypto.randomUUID(),
                  g.account_id,
                  'system:renewal',
                  id,
                  'storage.renew.activated',
                  g.resource_id,
                  canonicalize({ old_generation_id: g.id, new_generation_id: id, storage_bytes: bytes }),
                  activatedAt,
                ),
            ]
          : []),
        db
          .prepare(
            `UPDATE storage_renewal_jobs SET state='verified',evidence_ref=?,lease_until=NULL,last_error=NULL,manual_attention=0,updated_at=? WHERE ${ownedSql} AND state IN ('publishing','outcome_unknown') AND receipt_ref=?`,
          )
          .bind(evidenceRef, activatedAt, ...owned(), receiptRef),
        assertion(db, fence, 'renewal-activation-claim', 'changes()=1', []),
        db
          .prepare("UPDATE commands SET status='succeeded',result=json_set(result,'$.status','succeeded') WHERE id=?")
          .bind(id),
      ]);
      result.activated++;
    } catch (error) {
      const failedAt = integer(clock());
      const reason =
        error instanceof RenewalAttention
          ? error.message
          : error instanceof ControlError
            ? error.code
            : 'RENEWAL_ATTEMPT_FAILED';
      const manual = error instanceof RenewalAttention || job.attempts >= MAX_RENEWAL_ATTEMPTS;
      const retryAt = failedAt + Math.min(3600, 60 * 2 ** Math.min(6, job.attempts - 1));
      // Inspect durable state in SQL, not a local boolean: even an ambiguous DB
      // acknowledgement after publishing admission must never re-enter write.
      await db
        .prepare(
          `UPDATE storage_renewal_jobs SET state=CASE WHEN publication_attempted_at IS NOT NULL OR state IN ('publishing','outcome_unknown') THEN 'outcome_unknown' ELSE 'failed' END,
         manual_attention=CASE WHEN ? OR ((publication_attempted_at IS NOT NULL OR state IN ('publishing','outcome_unknown')) AND receipt_ref IS NULL AND ?) THEN 1 ELSE 0 END,
         last_error=?,next_run_at=?,lease_until=NULL,updated_at=? WHERE ${ownedSql} AND state<>'verified'`,
        )
        .bind(manual ? 1 : 0, port.reconcile ? 0 : 1, reason, retryAt, failedAt, ...owned())
        .run();
      result.failed++;
    }
  }
  return result;
}
