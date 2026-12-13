import {
  semanticRequestHash,
  verifyV2Envelope,
  type CommandResult,
  type V2Envelope,
} from '@permahub/shared/contracts/v2';
import { strictObject, opaqueId, publicHex, integer, ContractError } from '@permahub/shared/contracts/v2';
import type { Env } from '../../core';
import { ControlError, executeDomainCommand, type ControlContext, type SqlGuard } from './commands';

const configurePayload = strictObject({ recovery_public_key: publicHex, expected_version: integer });
const versionPayload = strictObject({ expected_version: integer });
const reviewPayload = strictObject({
  request_id: opaqueId,
  approved: (v: unknown, f?: string) => {
    if (typeof v !== 'boolean') throw new ContractError(f ?? 'approved');
    return v;
  },
  expected_version: integer,
});
const seconds = () => Math.floor(Date.now() / 1000);
const iso = (at: number) => new Date(at * 1000).toISOString();
const recoveryKeyId = (publicKeyHex: string) => 'key_' + publicKeyHex;

function accountPath(ctx: ControlContext, accountId: string) {
  if (ctx.envelope.path.split('/')[4] !== accountId || ctx.envelope.account_id !== accountId)
    throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Account not found');
}

function authVersionGuard(accountId: string, expected: number): SqlGuard {
  return {
    name: 'recovery-account-version',
    predicate: "EXISTS(SELECT 1 FROM accounts WHERE id=? AND auth_version=? AND status='active')",
    values: [accountId, expected],
    code: 'VERSION_CONFLICT',
    status: 409,
    message: 'Account authorization version changed',
  };
}

export async function configureRecovery(ctx: ControlContext, accountId: string) {
  accountPath(ctx, accountId);
  const p = configurePayload(ctx.envelope.payload);
  if (p.recovery_public_key === ctx.envelope.public_key)
    throw new ControlError('INVALID_ARGUMENT', 400, 'Recovery key must be independent of the owner key');
  return executeDomainCommand(ctx, { ...p, idempotency_key: ctx.envelope.nonce }, (commandId) => ({
    resourceId: accountId,
    resourceVersion: p.expected_version,
    guards: [
      authVersionGuard(accountId, p.expected_version),
      {
        name: 'recovery-key-independent',
        predicate: 'NOT EXISTS(SELECT 1 FROM account_keys WHERE public_key=?)',
        values: [p.recovery_public_key],
        code: 'CONFLICT',
        status: 409,
        message: 'Recovery key is already registered',
      },
      {
        name: 'recovery-policy-not-configured',
        predicate: 'NOT EXISTS(SELECT 1 FROM recovery_policies WHERE account_id=?)',
        values: [accountId],
        code: 'CONFLICT',
        status: 409,
        message: 'Recovery key is already configured',
      },
    ],
    statements: [
      ctx.db
        .prepare(
          "INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','revoked',?)",
        )
        .bind(recoveryKeyId(p.recovery_public_key), accountId, p.recovery_public_key, seconds()),
      ctx.db
        .prepare(
          'INSERT INTO command_guards(command_id,guard_name,allowed) VALUES(?,?,CASE WHEN changes()=1 THEN 1 ELSE 0 END)',
        )
        .bind(commandId, 'recovery-key-record-created-one'),
      ctx.db
        .prepare('INSERT INTO recovery_policies(account_id,recovery_public_key,created_at,updated_at) VALUES(?,?,?,?)')
        .bind(accountId, p.recovery_public_key, iso(seconds()), iso(seconds())),
      ctx.db
        .prepare(
          'INSERT INTO command_guards(command_id,guard_name,allowed) VALUES(?,?,CASE WHEN changes()=1 THEN 1 ELSE 0 END)',
        )
        .bind(commandId, 'recovery-policy-created-one'),
    ],
  }));
}

export async function cancelRecovery(ctx: ControlContext, accountId: string) {
  accountPath(ctx, accountId);
  const p = versionPayload(ctx.envelope.payload);
  return executeDomainCommand(ctx, { ...p, idempotency_key: ctx.envelope.nonce }, (commandId) => ({
    resourceId: accountId,
    resourceVersion: p.expected_version,
    guards: [
      authVersionGuard(accountId, p.expected_version),
      {
        name: 'pending-recovery',
        predicate: "EXISTS(SELECT 1 FROM recovery_requests WHERE account_id=? AND state='pending')",
        values: [accountId],
        code: 'RESOURCE_NOT_FOUND',
        status: 404,
        message: 'No pending recovery request',
      },
    ],
    statements: [
      ctx.db
        .prepare("UPDATE recovery_requests SET state='cancelled' WHERE account_id=? AND state='pending'")
        .bind(accountId),
      ctx.db
        .prepare(
          'INSERT INTO command_guards(command_id,guard_name,allowed) VALUES(?,?,CASE WHEN changes()=1 THEN 1 ELSE 0 END)',
        )
        .bind(commandId, 'recovery-cancelled-one'),
    ],
    eventType: 'accounts.recovery.cancel',
  }));
}

async function verifyEnvelope(env: Env, input: unknown, path: string, action: string): Promise<V2Envelope> {
  if (!env.CONTROL_ENVIRONMENT)
    throw new ControlError('DEPENDENCY_UNAVAILABLE', 503, 'Control environment is not configured');
  try {
    return await verifyV2Envelope(input, { method: 'POST', path, action, environment: env.CONTROL_ENVIRONMENT });
  } catch {
    throw new ControlError('UNAUTHENTICATED', 401, 'Invalid or expired recovery signature');
  }
}

async function recoveryCommandReplay(
  db: D1DatabaseSession,
  e: V2Envelope,
  accountId: string,
): Promise<CommandResult | null> {
  const prior = await db
    .prepare('SELECT request_hash,result FROM commands WHERE account_id=? AND type=? AND idempotency_key=?')
    .bind(accountId, e.action, e.nonce)
    .first<{ request_hash: string; result: string }>();
  if (!prior) return null;
  if (prior.request_hash !== (await semanticRequestHash(e)))
    throw new ControlError('IDEMPOTENCY_CONFLICT', 409, 'Recovery nonce has different semantic content');
  return JSON.parse(prior.result) as CommandResult;
}

/** Recovery v1 uses the signed nonce as its idempotency key. A fresh nonce is a
 * new attempt, not a replay. The completed request remains readable after its
 * one-use policy is removed, but only by the same still-active recovered key. */
async function finalizedRecoveryReplay(db: D1DatabaseSession, e: V2Envelope, accountId: string) {
  const replay = await recoveryCommandReplay(db, e, accountId);
  if (!replay) return null;
  const authorized = await db
    .prepare(
      "SELECT 1 FROM accounts a JOIN account_keys k ON k.account_id=a.id JOIN recovery_requests r ON r.account_id=a.id WHERE a.id=? AND a.status='active' AND k.id=? AND k.public_key=? AND k.role='owner' AND k.status='active' AND r.id=? AND r.state='finalized' AND r.recovery_public_key=?",
    )
    .bind(accountId, e.key_id, e.public_key, replay.resource_id, e.public_key)
    .first();
  if (!authorized || replay.status !== 'succeeded')
    throw new ControlError('FORBIDDEN', 403, 'Finalized recovery authorization is no longer current');
  return replay;
}

interface RecoveryMutation {
  statement: D1PreparedStatement;
  guardName: string;
  expectedChanges?: number;
}

async function commandResult(
  db: D1DatabaseSession,
  e: V2Envelope,
  accountId: string,
  status: CommandResult['status'],
  resourceId: string,
  resourceVersion: number,
  mutations: RecoveryMutation[],
  eventType: string,
  actor: string,
  guards: { name: string; predicate: string; values: (string | number | null)[] }[],
  auditDetail: Record<string, unknown> = {},
  storageKeyId = e.key_id,
): Promise<CommandResult> {
  const now = seconds();
  const id = crypto.randomUUID();
  const hash = await semanticRequestHash(e);
  const result: CommandResult = {
    operation_id: id,
    status,
    resource_id: resourceId,
    resource_version: resourceVersion,
    status_url: '/api/v2/operations/query',
  };
  const batch = [
    ...guards.map((g) =>
      db
        .prepare(
          'INSERT INTO command_guards(command_id,guard_name,allowed) SELECT ?,?,CASE WHEN (' +
            g.predicate +
            ') THEN 1 ELSE 0 END',
        )
        .bind(id, g.name, ...g.values),
    ),
    db
      .prepare('INSERT INTO auth_nonces(key_id,nonce,expires_at) VALUES(?,?,?)')
      .bind(storageKeyId, e.nonce, e.timestamp + 301),
    db
      .prepare(
        'INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      )
      .bind(
        id,
        accountId,
        storageKeyId,
        Number(e.payload.expected_version),
        e.action,
        e.nonce,
        hash,
        resourceId,
        resourceVersion,
        status,
        JSON.stringify(result),
        now,
      ),
    ...mutations.flatMap(({ statement, guardName, expectedChanges = 1 }) => [
      statement,
      db
        .prepare(
          'INSERT INTO command_guards(command_id,guard_name,allowed) VALUES(?,?,CASE WHEN changes()=? THEN 1 ELSE 0 END)',
        )
        .bind(id, guardName, expectedChanges),
    ]),
    db
      .prepare(
        'INSERT INTO audit_events(id,account_id,actor,operation_id,event_type,resource_id,redacted_detail,created_at) VALUES(?,?,?,?,?,?,?,?)',
      )
      .bind(
        crypto.randomUUID(),
        accountId,
        actor,
        id,
        eventType,
        resourceId,
        JSON.stringify({ state: status, ...auditDetail }),
        now,
      ),
    db
      .prepare('INSERT INTO outbox(event_id,command_id,account_id,type,resource_id,created_at) VALUES(?,?,?,?,?,?)')
      .bind(crypto.randomUUID(), id, accountId, eventType, resourceId, now),
  ];
  try {
    await db.batch(batch);
  } catch (error) {
    const replay =
      e.action === 'accounts.recovery.finalize'
        ? await finalizedRecoveryReplay(db, e, accountId)
        : await recoveryCommandReplay(db, e, accountId);
    if (replay) return replay;
    if (String(error).includes('UNIQUE constraint failed: auth_nonces'))
      throw new ControlError('NONCE_REPLAY', 409, 'Request nonce has already been used');
    if (String(error).includes('CHECK constraint failed: allowed=1'))
      throw new ControlError('VERSION_CONFLICT', 409, 'Recovery state changed; refresh and retry');
    if (String(error).includes('one_active_recovery_per_account'))
      throw new ControlError('CONFLICT', 409, 'An active recovery request already exists');
    throw error;
  }
  return result;
}

async function recoveryContext(env: Env, input: unknown, path: string, action: string, accountId: string) {
  const db = env.CONTROL_DB?.withSession('first-primary');
  if (!db || !env.CONTROL_ENVIRONMENT)
    throw new ControlError('DEPENDENCY_UNAVAILABLE', 503, 'Recovery storage is not configured');
  const e = await verifyEnvelope(env, input, path, action);
  if (e.account_id !== accountId || e.key_id !== recoveryKeyId(e.public_key))
    throw new ControlError('UNAUTHENTICATED', 401, 'Recovery signature identity mismatch');
  const replay = action === 'accounts.recovery.finalize' ? await finalizedRecoveryReplay(db, e, accountId) : null;
  if (replay) return { db, e, replay };
  const policy = await db
    .prepare('SELECT recovery_public_key FROM recovery_policies WHERE account_id=?')
    .bind(accountId)
    .first<{ recovery_public_key: string }>();
  const enrolledKey = await db
    .prepare('SELECT status FROM account_keys WHERE id=? AND account_id=? AND public_key=?')
    .bind(recoveryKeyId(e.public_key), accountId, e.public_key)
    .first<{ status: string }>();
  if (!policy || policy.recovery_public_key !== e.public_key || !enrolledKey || enrolledKey.status !== 'revoked') {
    // Another finalize may have committed between the first replay lookup and
    // these policy/key reads. Recheck its immutable result before rejecting.
    const completed = action === 'accounts.recovery.finalize' ? await finalizedRecoveryReplay(db, e, accountId) : null;
    if (completed) return { db, e, replay: completed };
    throw new ControlError('UNAUTHENTICATED', 401, 'Recovery key is not enrolled');
  }
  return { db, e, replay: null };
}

async function requiresAdminReview(db: D1DatabaseSession, accountId: string): Promise<boolean> {
  const now = new Date();
  const monthStart = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) / 1000);
  const [storage, build, escrow, flag] = await Promise.all([
    db
      .prepare('SELECT COALESCE(SUM(bytes),0) AS used FROM storage_byte_attribution WHERE account_id=?')
      .bind(accountId)
      .first<{ used: number }>(),
    db
      .prepare(
        "SELECT COALESCE(SUM(r.consumed),0) AS used FROM usage_receipts r JOIN reservations u ON u.id=r.reservation_id WHERE u.account_id=? AND u.meter='build_wall_ms' AND r.created_at>=?",
      )
      .bind(accountId, monthStart)
      .first<{ used: number }>(),
    db
      .prepare(
        "SELECT COALESCE(SUM(r.consumed),0) AS used FROM usage_receipts r JOIN reservations u ON u.id=r.reservation_id WHERE u.account_id=? AND u.meter LIKE '%escrow%' AND r.created_at>=?",
      )
      .bind(accountId, monthStart)
      .first<{ used: number }>(),
    db.prepare('SELECT 1 FROM recovery_admin_flags WHERE account_id=?').bind(accountId).first(),
  ]);
  return (
    (storage?.used ?? 0) > 100 * 1024 * 1024 ||
    (build?.used ?? 0) > 30 * 60 * 1000 ||
    (escrow?.used ?? 0) > 2_000_000 ||
    Boolean(flag)
  );
}

export async function requestRecovery(env: Env, input: unknown, accountId: string): Promise<CommandResult> {
  const path = '/api/v2/accounts/' + accountId + '/recovery/request';
  const { db, e } = await recoveryContext(env, input, path, 'accounts.recovery.request', accountId);
  const p = versionPayload(e.payload);
  const requestId = crypto.randomUUID();
  const now = seconds();
  const created = iso(now);
  const mature = iso(now + 14 * 86400);
  const adminReviewRequired = await requiresAdminReview(db, accountId);
  return commandResult(
    db,
    e,
    accountId,
    'accepted',
    requestId,
    p.expected_version + 1,
    [
      {
        statement: db
          .prepare(
            "INSERT INTO recovery_requests(id,account_id,state,recovery_public_key,requested_at,expires_at,admin_review_required) VALUES(?,?,'pending',?,?,?,?)",
          )
          .bind(requestId, accountId, e.public_key, created, mature, adminReviewRequired ? 1 : 0),
        guardName: 'recovery-request-created-one',
      },
    ],
    'accounts.recovery.request',
    e.public_key,
    [
      {
        name: 'recovery-key',
        predicate: 'EXISTS(SELECT 1 FROM recovery_policies WHERE account_id=? AND recovery_public_key=?)',
        values: [accountId, e.public_key],
      },
      {
        name: 'recovery-version',
        predicate: "EXISTS(SELECT 1 FROM accounts WHERE id=? AND auth_version=? AND status='active')",
        values: [accountId, p.expected_version],
      },
    ],
    { admin_review_required: adminReviewRequired },
  );
}

export async function finalizeRecovery(env: Env, input: unknown, accountId: string): Promise<CommandResult> {
  const path = '/api/v2/accounts/' + accountId + '/recovery/finalize';
  const { db, e, replay } = await recoveryContext(env, input, path, 'accounts.recovery.finalize', accountId);
  const p = versionPayload(e.payload);
  if (replay) return replay;
  const req = await db
    .prepare("SELECT * FROM recovery_requests WHERE account_id=? AND state='pending'")
    .bind(accountId)
    .first<{
      id: string;
      recovery_public_key: string;
      expires_at: string;
      admin_review_required: number;
      admin_reviewed_at: string | null;
    }>();
  if (!req || req.recovery_public_key !== e.public_key) {
    const completed = await finalizedRecoveryReplay(db, e, accountId);
    if (completed) return completed;
    throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Pending recovery request not found');
  }
  if (Date.parse(req.expires_at) > Date.now())
    throw new ControlError('CONFLICT', 409, 'Recovery time-lock has not expired');
  if (req.admin_review_required && !req.admin_reviewed_at)
    throw new ControlError('FORBIDDEN', 403, 'High-value recovery requires administrator review');
  const now = iso(seconds());
  const keyId = recoveryKeyId(e.public_key);
  // Recovery revokes the complete old authority set, including an empty set
  // after key loss. Capture identity as well as cardinality: adding, revoking or
  // replacing a key during planning must invalidate the whole transaction.
  const owners = await db
    .prepare("SELECT id FROM account_keys WHERE account_id=? AND role='owner' AND status='active' ORDER BY id")
    .bind(accountId)
    .all<{ id: string }>();
  const ownerIds = JSON.stringify(owners.results.map(({ id }) => id));
  return commandResult(
    db,
    e,
    accountId,
    'succeeded',
    req.id,
    p.expected_version + 1,
    [
      {
        statement: db
          .prepare(
            "UPDATE account_keys SET status='revoked',revoked_at=? WHERE account_id=? AND role='owner' AND status='active'",
          )
          .bind(seconds(), accountId),
        guardName: 'recovery-owner-set-revoked',
        expectedChanges: owners.results.length,
      },
      {
        statement: db
          .prepare(
            "UPDATE account_keys SET status='active',revoked_at=NULL WHERE id=? AND account_id=? AND public_key=? AND status='revoked'",
          )
          .bind(keyId, accountId, e.public_key),
        guardName: 'recovery-key-activated-one',
      },
      {
        statement: db
          .prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=? AND auth_version=?')
          .bind(accountId, p.expected_version),
        guardName: 'recovery-auth-version-bumped-one',
      },
      {
        statement: db
          .prepare("UPDATE recovery_requests SET state='finalized',finalized_at=? WHERE id=? AND state='pending'")
          .bind(now, req.id),
        guardName: 'recovery-request-finalized-one',
      },
      {
        statement: db.prepare('DELETE FROM recovery_policies WHERE account_id=?').bind(accountId),
        guardName: 'recovery-policy-removed-one',
      },
    ],
    'accounts.recovery.finalize',
    e.public_key,
    [
      {
        name: 'recovery-key',
        predicate:
          "EXISTS(SELECT 1 FROM recovery_policies p JOIN account_keys k ON k.account_id=p.account_id AND k.public_key=p.recovery_public_key WHERE p.account_id=? AND p.recovery_public_key=? AND k.id=? AND k.role='owner' AND k.status='revoked')",
        values: [accountId, e.public_key, keyId],
      },
      {
        name: 'recovery-owner-set',
        predicate:
          "(SELECT COUNT(*) FROM account_keys WHERE account_id=? AND role='owner' AND status='active')=? AND NOT EXISTS(SELECT 1 FROM account_keys WHERE account_id=? AND role='owner' AND status='active' AND id NOT IN (SELECT value FROM json_each(?)))",
        values: [accountId, owners.results.length, accountId, ownerIds],
      },
      {
        name: 'recovery-version',
        predicate: "EXISTS(SELECT 1 FROM accounts WHERE id=? AND auth_version=? AND status='active')",
        values: [accountId, p.expected_version],
      },
      {
        name: 'recovery-expired',
        predicate:
          "EXISTS(SELECT 1 FROM recovery_requests WHERE id=? AND account_id=? AND recovery_public_key=? AND state='pending' AND expires_at<=? AND (admin_review_required=0 OR admin_reviewed_at IS NOT NULL))",
        values: [req.id, accountId, e.public_key, now],
      },
    ],
  );
}

export async function reviewRecovery(env: Env, input: unknown, accountId: string): Promise<CommandResult> {
  const path = '/api/v2/accounts/' + accountId + '/recovery/admin-review';
  const db = env.CONTROL_DB?.withSession('first-primary');
  if (!db || !env.CONTROL_ENVIRONMENT || !env.RECOVERY_ADMIN_PUBLIC_KEY)
    throw new ControlError('DEPENDENCY_UNAVAILABLE', 503, 'Recovery administrator identity is not configured');
  const e = await verifyEnvelope(env, input, path, 'accounts.recovery.admin_review');
  if (e.account_id !== accountId || e.public_key !== env.RECOVERY_ADMIN_PUBLIC_KEY)
    throw new ControlError('FORBIDDEN', 403, 'Configured recovery administrator required');
  const p = reviewPayload(e.payload);
  const reviewedAt = iso(seconds());
  const req = await db
    .prepare(
      "SELECT r.id,k.id AS key_id FROM recovery_requests r JOIN recovery_policies p ON p.account_id=r.account_id AND p.recovery_public_key=r.recovery_public_key JOIN account_keys k ON k.account_id=r.account_id AND k.public_key=r.recovery_public_key AND k.status='revoked' WHERE r.id=? AND r.account_id=? AND r.state='pending'",
    )
    .bind(p.request_id, accountId)
    .first<{ id: string; key_id: string }>();
  if (!req) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Pending recovery request not found');
  return commandResult(
    db,
    e,
    accountId,
    'succeeded',
    req.id,
    p.expected_version,
    [
      {
        statement: db
          .prepare(
            "UPDATE recovery_requests SET admin_review_required=1,admin_reviewed_by=?,admin_reviewed_at=?,state=CASE WHEN ?=1 THEN state ELSE 'cancelled' END WHERE id=? AND account_id=? AND state='pending'",
          )
          .bind(env.RECOVERY_ADMIN_PUBLIC_KEY, reviewedAt, p.approved ? 1 : 0, req.id, accountId),
        guardName: 'recovery-admin-review-changed-one',
      },
    ],
    'accounts.recovery.admin_review',
    'admin:' + env.RECOVERY_ADMIN_PUBLIC_KEY,
    [
      {
        name: 'recovery-version',
        predicate: "EXISTS(SELECT 1 FROM accounts WHERE id=? AND auth_version=? AND status='active')",
        values: [accountId, p.expected_version],
      },
    ],
    { approved: p.approved },
    // The administrator is not an account key. This enrolled recovery key keeps
    // the command/nonce foreign keys valid even when no old owner key is active;
    // e and the audit actor retain the actual administrator signing identity.
    req.key_id,
  );
}
