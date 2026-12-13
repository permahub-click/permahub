import {
  ContractError,
  semanticRequestHash,
  verifyV2Envelope,
  type V2Envelope,
  type ErrorCode,
  type CommandResult,
  type CreditKind,
} from '@permahub/shared/contracts/v2';
import type { Env } from '../../core';
import { catalog, repoStub, rpc } from '../../core';
import { OWNER_RE, NAME_RE } from '@permahub/shared';
import { strictObject, text, enumeration, opaqueId } from '@permahub/shared/contracts/v2';
import { dailyWriteQuotaGuard } from '../products/quota';

const legacyAliasPayload = strictObject({
  idempotency_key: opaqueId,
  legacy_owner: text(OWNER_RE, 72),
  action: enumeration(['refs/update', 'deploy', 'objects.register'] as const),
  repo: text(NAME_RE, 63),
  payload: (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ContractError('payload.payload');
    return value as Record<string, unknown>;
  },
});

export async function authorizeLegacyAlias(ctx: ControlContext) {
  const payload = legacyAliasPayload(ctx.envelope.payload);
  if (payload.action === 'objects.register')
    throw new ControlError('FORBIDDEN', 403, 'Register managed objects through signed Git push admission');
  await currentPrincipal(ctx.db, ctx.envelope);
  const alias = await ctx.db
    .prepare('SELECT account_id FROM legacy_owners WHERE owner=?')
    .bind(payload.legacy_owner)
    .first<{ account_id: string }>();
  if (!alias) throw new ControlError('FORBIDDEN', 403, 'Legacy alias not found');
  if (payload.action === 'deploy' && alias.account_id !== ctx.envelope.account_id)
    throw new ControlError('FORBIDDEN', 403, 'Legacy deployment requires the storage account owner');
  const repo = await ctx.db
    .prepare('SELECT bucket_id FROM bucket_repositories WHERE account_id=? AND name=?')
    .bind(alias.account_id, payload.repo)
    .first<{ bucket_id: string }>();
  if (repo) {
    const { attachResourceAuthority } = await import('../access/policy');
    await attachResourceAuthority(ctx, repo.bucket_id);
  } else if (alias.account_id !== ctx.envelope.account_id)
    throw new ControlError('FORBIDDEN', 403, 'Legacy alias does not belong to this account');
  ctx.authorityAccountId = alias.account_id;
  return payload;
}

// The original v2 signature, not a synthesized old-owner signature, crosses the DO boundary.
export async function verifyLegacyAliasOperation(env: Env, envelope: unknown, operationId: string) {
  const ctx = await authenticateRequest(env, envelope, '/api/v2/legacy-alias/write', 'legacy_alias_write');
  const payload = await authorizeLegacyAlias(ctx);
  const command = await ctx.db
    .prepare('SELECT request_hash FROM commands WHERE id=? AND account_id=? AND type=?')
    .bind(operationId, ctx.envelope.account_id, 'legacy_alias_write')
    .first<{ request_hash: string }>();
  if (!command || command.request_hash !== (await semanticRequestHash(ctx.envelope)))
    throw new ControlError('FORBIDDEN', 403, 'Alias operation is not admitted or does not match');
  return payload;
}

export async function legacyAliasWrite(env: Env, ctx: ControlContext) {
  const payload = await authorizeLegacyAlias(ctx);
  if (payload.action === 'deploy' && payload.payload.project !== payload.repo)
    throw new ContractError('payload.repo', 'Deployment project must match repo');
  const admission = await executeDomainCommand(ctx, payload, () => ({
    resourceId: payload.legacy_owner,
    resourceVersion: 1,
    status: 'accepted',
    guards: [
      {
        name: 'legacy-alias',
        predicate: 'EXISTS(SELECT 1 FROM legacy_owners WHERE owner=? AND account_id=?)',
        values: [payload.legacy_owner, resourceAccount(ctx)],
        code: 'FORBIDDEN',
        status: 403,
        message: 'Legacy alias ownership changed',
      },
    ],
  }));
  const stub = payload.action === 'refs/update' ? repoStub(env, payload.legacy_owner, payload.repo) : catalog(env);
  const receipt = await rpc(stub, '/legacy-alias-write', {
    envelope: ctx.envelope,
    operation_id: admission.operation_id,
  });
  return { ...admission, receipt };
}
export class ControlError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly status: number,
    message: string,
    public readonly retryable = false,
  ) {
    super(message);
  }
}
export function controlDatabase(env: Env): D1DatabaseSession {
  if (!env.CONTROL_DB || !env.CONTROL_ENVIRONMENT)
    throw new ControlError('DEPENDENCY_UNAVAILABLE', 503, 'Control-plane database/environment is not configured', true);
  return env.CONTROL_DB.withSession('first-primary');
}
export interface ControlContext {
  db: D1DatabaseSession;
  envelope: V2Envelope;
  authVersion: number;
  bootstrap?: boolean;
  /** Storage/billing authority selected by server ACL; signed envelope always remains the actor. */
  authorityAccountId?: string;
  accessGuards?: SqlGuard[];
}
export function resourceAccount(ctx: { authorityAccountId?: string; envelope: { account_id: string } }): string {
  return ctx.authorityAccountId ?? ctx.envelope.account_id;
}
export interface PrincipalRow {
  auth_version: number;
  account_status: string;
  key_status: string;
  public_key: string;
  role: string;
}
export async function currentPrincipal(db: D1DatabaseSession, e: V2Envelope): Promise<PrincipalRow> {
  const row = await db
    .prepare(
      `SELECT a.auth_version,a.status AS account_status,k.status AS key_status,k.public_key,k.role FROM accounts a JOIN account_keys k ON k.account_id=a.id WHERE a.id=? AND k.id=?`,
    )
    .bind(e.account_id, e.key_id)
    .first<PrincipalRow>();
  if (!row || row.public_key !== e.public_key)
    throw new ControlError('UNAUTHENTICATED', 401, 'Account/key is not authorized');
  if (row.key_status !== 'active') throw new ControlError('KEY_REVOKED', 403, 'Key is revoked');
  if (row.account_status !== 'active' || row.role !== 'owner')
    throw new ControlError('FORBIDDEN', 403, 'Active account owner required');
  return row;
}
export async function authenticateRequest(
  env: Env,
  input: unknown,
  path: string,
  action: string,
  allowClaim = false,
): Promise<ControlContext> {
  const db = controlDatabase(env);
  let e: V2Envelope;
  try {
    e = await verifyV2Envelope(input, { method: 'POST', path, action, environment: env.CONTROL_ENVIRONMENT! });
  } catch (error) {
    if (error instanceof ContractError && !['signature', 'timestamp'].includes(error.field)) throw error;
    throw new ControlError('UNAUTHENTICATED', 401, 'Invalid or expired request signature');
  }
  const account = await db.prepare('SELECT id FROM accounts WHERE id=?').bind(e.account_id).first();
  if (allowClaim && !account) return { db, envelope: e, authVersion: 1, bootstrap: true };
  const principal = await currentPrincipal(db, e);
  return { db, envelope: e, authVersion: principal.auth_version };
}
export type SqlValue = string | number | null | ArrayBuffer;
export interface SqlGuard {
  name: string;
  predicate: string;
  values: SqlValue[];
  code: ErrorCode;
  status: number;
  message: string;
}
export interface DomainCommandPlan {
  resourceId: string;
  resourceVersion: number;
  status?: 'accepted' | 'succeeded';
  resultDetails?: Pick<CommandResult, 'released_fqdn' | 'build_state'>;
  auditDetail?: Pick<CommandResult, 'released_fqdn'> & {
    storage_bytes?: number;
    handle?: string;
    previous_handle?: string;
    status?: 'reserved';
  };
  guards?: SqlGuard[];
  // Bootstrap is only used by account claim. All normal domain writes follow the auth guard.
  bootstrap?: D1PreparedStatement[];
  statements?: D1PreparedStatement[];
  reservations?: ReservationRequest[];
  eventType?: string;
  reconcile?: { deadlineAt: number; nextRunAt: number };
}
export function sqlGuard(ctx: ControlContext, commandId: string, guard: SqlGuard): D1PreparedStatement {
  return ctx.db
    .prepare(
      'INSERT INTO command_guards(command_id,guard_name,allowed) SELECT ?,?,CASE WHEN (' +
        guard.predicate +
        ') THEN 1 ELSE 0 END',
    )
    .bind(commandId, guard.name, ...guard.values);
}
export function authorizationGuard(ctx: ControlContext): SqlGuard {
  const e = ctx.envelope;
  return {
    name: 'authorization',
    predicate: `EXISTS(SELECT 1 FROM accounts a JOIN account_keys k ON k.account_id=a.id WHERE a.id=? AND a.status='active' AND a.auth_version=? AND k.id=? AND k.public_key=? AND k.status='active' AND k.role='owner')`,
    values: [e.account_id, ctx.authVersion, e.key_id, e.public_key],
    code: 'FORBIDDEN',
    status: 403,
    message: 'Authorization changed; reauthorize the request',
  };
}
export function changedOne(ctx: ControlContext, commandId: string, name: string): D1PreparedStatement {
  return sqlGuard(ctx, commandId, {
    name,
    predicate: 'changes()=1',
    values: [],
    code: 'VERSION_CONFLICT',
    status: 409,
    message: 'Resource version changed',
  });
}
async function checkGuards(ctx: ControlContext, guards: SqlGuard[]): Promise<void> {
  for (const guard of guards) {
    const row = await ctx.db
      .prepare('SELECT CASE WHEN (' + guard.predicate + ') THEN 1 ELSE 0 END AS allowed')
      .bind(...guard.values)
      .first<{ allowed: number }>();
    if (row?.allowed !== 1) throw new ControlError(guard.code, guard.status, guard.message);
  }
}
function nonceStatement(ctx: ControlContext): D1PreparedStatement {
  const e = ctx.envelope;
  return ctx.db
    .prepare('INSERT INTO auth_nonces(key_id,nonce,expires_at) VALUES(?,?,?)')
    .bind(e.key_id, e.nonce, e.timestamp + 301);
}
async function rejectNonce(ctx: ControlContext): Promise<void> {
  if (
    await ctx.db
      .prepare('SELECT 1 FROM auth_nonces WHERE key_id=? AND nonce=?')
      .bind(ctx.envelope.key_id, ctx.envelope.nonce)
      .first()
  )
    throw new ControlError('NONCE_REPLAY', 409, 'Request nonce has already been used');
}
interface CommandRow {
  request_hash: string;
  result: string;
}
async function existingCommand(ctx: ControlContext, idempotencyKey: string): Promise<CommandRow | null> {
  const e = ctx.envelope;
  return ctx.db
    .prepare('SELECT request_hash,result FROM commands WHERE account_id=? AND type=? AND idempotency_key=?')
    .bind(e.account_id, e.action, idempotencyKey)
    .first<CommandRow>();
}
async function replayCommand(ctx: ControlContext, row: CommandRow, hash: string): Promise<CommandResult> {
  // Even idempotent lookups must reauthorize and consume a fresh authoritative nonce.
  await currentPrincipal(ctx.db, ctx.envelope);
  if (row.request_hash !== hash)
    throw new ControlError('IDEMPOTENCY_CONFLICT', 409, 'Idempotency key has different semantic content');
  await rejectNonce(ctx);
  const guards = [authorizationGuard(ctx), ...(ctx.accessGuards ?? [])];
  try {
    const statements = [...guards.map((guard) => sqlGuard(ctx, crypto.randomUUID(), guard)), nonceStatement(ctx)];
    // Legacy backup rows can contain the initial acceptance JSON even after
    // successful settlement. Observe the current status inside the replay fence.
    const backup = ctx.envelope.action === 'appforge.backup';
    if (backup)
      statements.push(
        ctx.db
          .prepare(
            `SELECT status FROM commands WHERE id=json_extract(?, '$.operation_id') AND account_id=? AND type='appforge.backup' AND request_hash=?`,
          )
          .bind(row.result, ctx.envelope.account_id, hash),
      );
    const results = await ctx.db.batch<{ status: string }>(statements);
    if (backup && results.at(-1)?.results[0]?.status === 'succeeded')
      return { ...JSON.parse(row.result), status: 'succeeded' };
  } catch {
    await rejectNonce(ctx);
    await checkGuards(ctx, guards);
    throw new ControlError('CONFLICT', 409, 'Request admission raced; retry with a fresh nonce', true);
  }
  return JSON.parse(row.result) as CommandResult;
}
// All domains use this one bounded D1 transaction, never copy nonce/quota/outbox SQL.
// plan() only prepares SQL; it MUST NOT perform external effects.
export async function executeDomainCommand(
  ctx: ControlContext,
  payload: { idempotency_key: string },
  plan: (commandId: string) => Promise<DomainCommandPlan> | DomainCommandPlan,
  preflight?: () => Promise<void>,
): Promise<CommandResult> {
  const e = ctx.envelope,
    hash = await semanticRequestHash(e),
    prior = await existingCommand(ctx, payload.idempotency_key);
  if (prior) return replayCommand(ctx, prior, hash);
  if (!ctx.bootstrap) await currentPrincipal(ctx.db, e);
  await rejectNonce(ctx);
  await preflight?.();
  const id = crypto.randomUUID(),
    p = await plan(id),
    now = Math.floor(Date.now() / 1000);
  const reservationPlans = await Promise.all((p.reservations ?? []).map((r) => prepareReservation(ctx, id, r)));
  const guards = [
    ...(ctx.bootstrap ? [] : [authorizationGuard(ctx)]),
    ...(ctx.accessGuards ?? []),
    dailyWriteQuotaGuard(ctx),
    ...(p.guards ?? []),
    ...reservationPlans.flatMap((r) => r.guards),
  ];
  await checkGuards(ctx, guards);
  const result: CommandResult = {
    operation_id: id,
    status: p.status ?? 'succeeded',
    resource_id: p.resourceId,
    resource_version: p.resourceVersion,
    status_url: '/api/v2/operations/query',
    ...p.resultDetails,
  };
  const statements = [
    ...guards.map((g) => sqlGuard(ctx, id, g)),
    ...(p.bootstrap ?? []),
    nonceStatement(ctx),
    ctx.db
      .prepare(
        'INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at,deadline_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      )
      .bind(
        id,
        e.account_id,
        e.key_id,
        ctx.authVersion,
        e.action,
        payload.idempotency_key,
        hash,
        p.resourceId,
        p.resourceVersion,
        result.status,
        JSON.stringify(result),
        now,
        p.reconcile?.deadlineAt ?? null,
      ),
    ...reservationPlans.flatMap((r) => r.statements),
    ...(p.statements ?? []),
    ctx.db
      .prepare(
        'INSERT INTO audit_events(id,account_id,actor,operation_id,event_type,resource_id,redacted_detail,created_at) VALUES(?,?,?,?,?,?,?,?)',
      )
      .bind(
        crypto.randomUUID(),
        e.account_id,
        e.key_id,
        id,
        e.action,
        p.resourceId,
        JSON.stringify(p.auditDetail ?? {}),
        now,
      ),
    ctx.db
      .prepare('INSERT INTO outbox(event_id,command_id,account_id,type,resource_id,created_at) VALUES(?,?,?,?,?,?)')
      .bind(crypto.randomUUID(), id, resourceAccount(ctx), p.eventType ?? e.action, p.resourceId, now),
  ];
  if (p.reconcile)
    statements.push(
      ctx.db
        .prepare(
          `INSERT INTO reconcile_jobs(id,account_id,command_id,resource_id,state,next_run_at,deadline_at) VALUES(?,?,?,?,'due',?,?)`,
        )
        .bind(
          crypto.randomUUID(),
          resourceAccount(ctx),
          id,
          p.resourceId,
          p.reconcile.nextRunAt,
          p.reconcile.deadlineAt,
        ),
    );
  try {
    await ctx.db.batch(statements);
  } catch (error) {
    const raced = await existingCommand(ctx, payload.idempotency_key);
    if (raced) return replayCommand(ctx, raced, hash);
    await rejectNonce(ctx);
    if (!ctx.bootstrap) await currentPrincipal(ctx.db, e);
    await checkGuards(ctx, guards);
    if (String(error).includes('UNIQUE constraint failed'))
      throw new ControlError('CONFLICT', 409, 'Resource already exists');
    if (String(error).includes('CHECK constraint failed'))
      throw new ControlError('VERSION_CONFLICT', 409, 'Concurrent resource change; refresh and retry');
    throw error;
  }
  return result;
}
// Queries consume a nonce and are executed in the SAME transaction as their authorization guard.
export async function executePrivateQuery<T>(
  ctx: ControlContext,
  queries: D1PreparedStatement[],
): Promise<D1Result<T>[]> {
  await currentPrincipal(ctx.db, ctx.envelope);
  await rejectNonce(ctx);
  const guards = [authorizationGuard(ctx), ...(ctx.accessGuards ?? [])];
  try {
    const results = await ctx.db.batch<T>([
      ...guards.map((guard) => sqlGuard(ctx, crypto.randomUUID(), guard)),
      nonceStatement(ctx),
      ...queries,
    ]);
    return results.slice(guards.length + 1);
  } catch (error) {
    await rejectNonce(ctx);
    await checkGuards(ctx, guards);
    throw error;
  }
}
export interface ReservationRequest {
  meter: string;
  window: string;
  amount: number;
  creditKind: CreditKind;
  expiresAt: number;
}
export async function prepareReservation(
  ctx: ControlContext,
  commandId: string,
  r: ReservationRequest,
): Promise<{ guards: SqlGuard[]; statements: D1PreparedStatement[] }> {
  return prepareAccountReservation(ctx.db, resourceAccount(ctx), commandId, r);
}
// Server-only scheduler planner: no signature or nonce is synthesized. The caller
// must atomically persist a traced system command and its own authority fences.
export async function prepareAccountReservation(
  db: D1DatabaseSession,
  accountId: string,
  commandId: string,
  r: ReservationRequest,
  now = Math.floor(Date.now() / 1000),
): Promise<{ guards: SqlGuard[]; statements: D1PreparedStatement[] }> {
  if (!Number.isSafeInteger(r.amount) || r.amount <= 0 || !Number.isSafeInteger(r.expiresAt) || r.expiresAt <= now)
    throw new ControlError('INVALID_ARGUMENT', 400, 'A positive bounded reservation and expiry are required');
  const policy = await db
    .prepare(
      'SELECT version FROM meter_policies WHERE account_id=? AND meter=? AND window=? AND credit_kind=? AND limit_amount IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL',
    )
    .bind(accountId, r.meter, r.window, r.creditKind)
    .first<{ version: number }>();
  if (!policy) throw new ControlError('POLICY_UNCONFIGURED', 503, 'Approved numeric policy is not configured');
  const base = [accountId, r.meter, r.window, policy.version, r.creditKind];
  const guards: SqlGuard[] = [
    {
      name: `policy:${r.meter}:${r.window}`,
      predicate:
        'EXISTS(SELECT 1 FROM meter_policies WHERE account_id=? AND meter=? AND window=? AND version=? AND credit_kind=? AND limit_amount IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL)',
      values: base,
      code: 'POLICY_UNCONFIGURED',
      status: 503,
      message: 'Approved numeric policy changed or is not configured',
    },
    {
      name: `quota:${r.meter}:${r.window}`,
      predicate: `EXISTS(SELECT 1 FROM meter_policies p LEFT JOIN usage_counters u ON u.account_id=p.account_id AND u.meter=p.meter AND u.window=p.window WHERE p.account_id=? AND p.meter=? AND p.window=? AND p.limit_amount-COALESCE(u.reserved,0)-? >= COALESCE(u.used,0))`,
      values: [accountId, r.meter, r.window, r.amount],
      code: 'QUOTA_EXCEEDED',
      status: 429,
      message: 'Reservation exceeds approved capacity',
    },
  ];
  const statements = [
    db
      .prepare('INSERT INTO usage_counters(account_id,meter,window) VALUES(?,?,?) ON CONFLICT DO NOTHING')
      .bind(accountId, r.meter, r.window),
    db
      .prepare(
        'UPDATE usage_counters SET reserved=reserved+?,version=version+1 WHERE account_id=? AND meter=? AND window=?',
      )
      .bind(r.amount, accountId, r.meter, r.window),
    db
      .prepare('INSERT INTO command_guards VALUES(?,?,CASE WHEN changes()=1 THEN 1 ELSE 0 END)')
      .bind(commandId, `reserve:${r.meter}:${r.window}`),
    db
      .prepare(
        `INSERT INTO reservations(id,command_id,account_id,meter,window,policy_version,amount,state,expires_at) VALUES(?,?,?,?,?,?,?,'held',?)`,
      )
      .bind(crypto.randomUUID(), commandId, accountId, r.meter, r.window, policy.version, r.amount, r.expiresAt),
  ];
  return { guards, statements };
}
// Trusted reconciliation entrypoint: a verified, unique receipt settles/release counters once.
// Unknown external outcome must NOT call this function. Expiry alone never releases liability.
export async function settleReservation(
  db: D1DatabaseSession,
  reservationId: string,
  receiptId: string,
  consumed: number,
): Promise<void> {
  if (!Number.isSafeInteger(consumed) || consumed < 0)
    throw new ControlError('INVALID_ARGUMENT', 400, 'Invalid consumed amount');
  const prior = await db
    .prepare('SELECT reservation_id,consumed FROM usage_receipts WHERE id=? OR reservation_id=?')
    .bind(receiptId, reservationId)
    .first<{ reservation_id: string; consumed: number }>();
  if (prior) {
    if (prior.reservation_id === reservationId && prior.consumed === consumed) return;
    throw new ControlError('IDEMPOTENCY_CONFLICT', 409, 'Settlement receipt differs');
  }
  const id = crypto.randomUUID(),
    now = Math.floor(Date.now() / 1000);
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO command_guards VALUES(?,'settlement',CASE WHEN EXISTS(SELECT 1 FROM reservations WHERE id=? AND state='held' AND amount>=?) THEN 1 ELSE 0 END)`,
        )
        .bind(id, reservationId, consumed),
      db.prepare('INSERT INTO usage_receipts VALUES(?,?,?,?)').bind(receiptId, reservationId, consumed, now),
      db
        .prepare(
          `UPDATE usage_counters SET used=used+?, reserved=reserved-(SELECT amount FROM reservations WHERE id=?),version=version+1 WHERE (account_id,meter,window)=(SELECT account_id,meter,window FROM reservations WHERE id=?)`,
        )
        .bind(consumed, reservationId, reservationId),
      db
        .prepare(`UPDATE reservations SET state=?,consumed=? WHERE id=? AND state='held'`)
        .bind(consumed === 0 ? 'released' : 'settled', consumed, reservationId),
    ]);
  } catch (error) {
    const raced = await db
      .prepare('SELECT id,consumed FROM usage_receipts WHERE reservation_id=?')
      .bind(reservationId)
      .first<{ id: string; consumed: number }>();
    if (raced?.id === receiptId && raced.consumed === consumed) return;
    if (raced) throw new ControlError('IDEMPOTENCY_CONFLICT', 409, 'Reservation already settled');
    throw error;
  }
}
