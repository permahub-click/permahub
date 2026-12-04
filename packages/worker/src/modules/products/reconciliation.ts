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
import { ControlError } from '../control-plane/commands';
import { positive } from './contracts';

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
function assertion(
  db: D1DatabaseSession,
  id: string,
  name: string,
  predicate: string,
  values: (string | number | null)[],
) {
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
