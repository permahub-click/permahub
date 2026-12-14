import { Hono } from 'hono';
import { ContractError } from '@permahub/shared/contracts/v2';
import { catalog, HttpError, repoStub, rpc, type Env } from '../../core';
import { attachResourceAuthority, policyGuard } from '../access/policy';
import {
  authenticateRequest,
  resourceAccount,
  ControlError,
  executePrivateQuery,
  type ControlContext,
} from '../control-plane/commands';
import {
  activeStates,
  admit,
  batchObjects,
  boundPush,
  conflict,
  endPush,
  hashJson,
  requireCurrentRefs,
} from './admission';
import { readGitPush, type GitPushRow } from './authority';
import { parseOperation, parsePermit, parseRegistration } from './contracts';

export function requireGitGateway(env: Env) {
  const gateway = env.IRYS_DEVNET_GATEWAY;
  const url = gateway && URL.canParse(gateway) ? new URL(gateway) : null;
  if (
    env.ENABLE_V2_IRYS_WRITE !== 'true' ||
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  )
    throw new ControlError(
      'POLICY_UNCONFIGURED',
      503,
      'POLICY_UNCONFIGURED: Enable native writes and configure an HTTPS Devnet gateway',
    );
}

function requireActive(ctx: ControlContext, id: string) {
  ctx.accessGuards!.push(
    policyGuard(
      'git-active',
      `EXISTS(SELECT 1 FROM git_pushes WHERE id=? AND state IN ${activeStates} AND expires_at>unixepoch())`,
      [id],
      'VERSION_CONFLICT',
      409,
      'Push expired or already closed',
    ),
  );
}

async function permit(env: Env, ctx: ControlContext, push: GitPushRow) {
  const { batch_index: index, operation_id: id } = parsePermit(ctx.envelope.payload);
  const { batch } = batchObjects(push, index),
    db = ctx.db;
  requireActive(ctx, id);
  await requireCurrentRefs(env, push.legacy_owner, push.repo, JSON.parse(push.updates_json));
  ctx.accessGuards!.push(
    policyGuard(
      'git-permit-policy',
      `EXISTS(SELECT 1 FROM meter_policies p JOIN git_pushes g ON g.storage_account_id=p.account_id LEFT JOIN reservations v ON v.command_id=g.id AND v.meter=p.meter AND v.window=p.window LEFT JOIN usage_counters u ON u.account_id=p.account_id AND u.meter=p.meter AND u.window=p.window WHERE g.id=? AND p.meter='storage_bytes' AND p.window='irys-devnet' AND p.credit_kind='STORAGE_CREDIT' AND p.approved_by IS NOT NULL AND p.approved_at IS NOT NULL AND p.limit_amount>=COALESCE(u.used+u.reserved,0) AND (g.reserved_bytes=0 OR (v.state='held' AND v.policy_version=p.version AND v.amount=g.reserved_bytes AND v.expires_at>unixepoch() AND u.reserved>=v.amount)))`,
      [id],
      'POLICY_UNCONFIGURED',
      503,
      'Storage reservation is no longer approved',
    ),
  );
  const shas = JSON.stringify(batch.shas);
  // Only the request that wins this CAS can instruct a client to upload.
  const results = await executePrivateQuery<{ state: string }>(ctx, [
    db
      .prepare(
        `UPDATE git_push_batches SET state='upload_attempted',updated_at=unixepoch() WHERE operation_id=? AND batch_index=? AND state='admitted' AND (SELECT count(*) FROM git_object_claims WHERE operation_id=? AND state='reserved' AND expires_at>unixepoch() AND sha IN (SELECT value FROM json_each(?)))=?`,
      )
      .bind(id, index, id, shas, batch.shas.length),
    db
      .prepare(
        `UPDATE git_object_claims SET state='attempted',updated_at=unixepoch() WHERE operation_id=? AND state='reserved' AND sha IN (SELECT value FROM json_each(?)) AND changes()=1`,
      )
      .bind(id, shas),
    db
      .prepare(
        `UPDATE git_pushes SET state='uploading',updated_at=unixepoch() WHERE id=? AND state='admitted' AND changes()>0`,
      )
      .bind(id),
    db.prepare('SELECT state FROM git_push_batches WHERE operation_id=? AND batch_index=?').bind(id, index),
  ]);
  const state =
    results[0]!.meta.changes === 1
      ? 'upload_attempted'
      : results[3]!.results[0]?.state === 'registered'
        ? 'registered'
        : 'outcome_unknown';
  return { operation_id: id, batch_index: index, shas: state === 'upload_attempted' ? batch.shas : [], state };
}

async function register(env: Env, ctx: ControlContext, push: GitPushRow) {
  const { operation_id: id, batch_index: index, objects } = parseRegistration(ctx.envelope.payload);
  const expected = batchObjects(push, index),
    db = ctx.db;
  if (
    objects.length !== expected.objects.length ||
    objects.some((m, i) => {
      const o = expected.objects[i]!;
      return (
        m.git_sha1 !== o.git_sha1 || m.object_type !== o.object_type || m.size !== o.size || m.chunked !== o.chunked
      );
    })
  )
    throw new ContractError('payload.objects', 'Mappings must match the assigned batch');
  const digest = await hashJson(objects),
    json = JSON.stringify(objects);
  const rows = await executePrivateQuery<{ state: string; receipt_sha256: string }>(ctx, [
    db
      .prepare(
        `UPDATE git_push_batches SET state='registering',receipt_sha256=?,receipt_json=?,updated_at=unixepoch() WHERE operation_id=? AND batch_index=? AND state='upload_attempted' AND EXISTS(SELECT 1 FROM git_pushes WHERE id=? AND ((state IN ${activeStates} AND expires_at>unixepoch()) OR state='outcome_unknown'))`,
      )
      .bind(digest, json, id, index, id),
    db
      .prepare('SELECT state,receipt_sha256 FROM git_push_batches WHERE operation_id=? AND batch_index=?')
      .bind(id, index),
  ]);
  const row = rows[1]!.results[0];
  if (!row || !['registering', 'registered'].includes(row.state))
    throw conflict('No current upload permit for this batch');
  if (row.receipt_sha256 !== digest)
    throw new ControlError('IDEMPOTENCY_CONFLICT', 409, 'A different receipt is already bound to this batch');
  if (row.state !== 'registered') {
    await rpc(catalog(env), '/git-register', { operation_id: id, batch_index: index });
    await db.batch([
      db
        .prepare(
          `UPDATE git_object_claims AS c SET state='verified',mapping_json=(SELECT value FROM json_each(?) WHERE json_extract(value,'$.git_sha1')=c.sha),updated_at=unixepoch() WHERE operation_id=? AND state IN ('attempted','outcome_unknown') AND sha IN (SELECT json_extract(value,'$.git_sha1') FROM json_each(?))`,
        )
        .bind(json, id, json),
      db
        .prepare(
          `UPDATE git_push_batches SET state='registered',updated_at=unixepoch() WHERE operation_id=? AND batch_index=? AND state='registering' AND receipt_sha256=? AND changes()=?`,
        )
        .bind(id, index, digest, objects.length),
      // Reuse the settlement trigger only after all liabilities have evidence.
      // A closed push can settle storage but can never advance Git refs.
      db
        .prepare(`UPDATE git_pushes SET state='failed',updated_at=unixepoch()
        WHERE id=? AND state='outcome_unknown' AND changes()=1
        AND NOT EXISTS (SELECT 1 FROM git_object_claims WHERE operation_id=? AND state<>'verified')`)
        .bind(id, id),
    ]);
    const done = await db
      .prepare("SELECT 1 FROM git_push_batches WHERE operation_id=? AND batch_index=? AND state='registered'")
      .bind(id, index)
      .first();
    if (!done) throw conflict('Push was closed during registration');
  }
  return { operation_id: id, batch_index: index, state: 'registered' };
}

async function projectReceipt(db: D1DatabaseSession, push: GitPushRow, receipt: Record<string, unknown>) {
  const id = push.id;
  if (receipt?.operation_id !== id) throw new HttpError(502, 'Missing Git commit receipt');
  if (receipt.status === 'rejected' && receipt.code === 'VERSION_CONFLICT') {
    // The DO records its decision before replying. A lost reply or a later
    // change back to the same SHA cannot turn that decision into a commit.
    await db
      .prepare(
        `UPDATE git_pushes SET state='failed',receipt_json=?,error_code='VERSION_CONFLICT',updated_at=unixepoch() WHERE id=? AND state='committing'`,
      )
      .bind(JSON.stringify(receipt), id)
      .run();
    return false;
  }
  const refs = receipt.receipts;
  if ((receipt.status !== 'committed' && receipt.status !== 'committed_projection_pending') || !Array.isArray(refs))
    throw new HttpError(502, 'Unconfirmed Git commit');
  const updates = JSON.parse(push.updates_json) as { name: string; new: string }[];
  if (
    refs.length !== updates.length ||
    !updates.every((update) =>
      refs.some(
        (r: { operation_id: string; ref_name: string; committed_sha: string }) =>
          r.operation_id === id && r.ref_name === update.name && r.committed_sha === update.new,
      ),
    )
  )
    throw new HttpError(502, 'Git commit receipt does not match admitted refs');
  await db.batch([
    db
      .prepare(
        `UPDATE git_pushes SET state='committed',receipt_json=?,updated_at=unixepoch() WHERE id=? AND state='committing'`,
      )
      .bind(JSON.stringify(receipt), id),
    db
      .prepare(
        `UPDATE commands SET status='succeeded',result=json_set(result,'$.status','succeeded') WHERE id=? AND status='accepted'`,
      )
      .bind(id),
  ]);
  return true;
}

// Recover a lost commit response without issuing another ref update or provider request.
async function status(env: Env, ctx: ControlContext, push: GitPushRow) {
  const { id, repo, bucket_id } = push;
  const rows = await executePrivateQuery<{ state: string }>(ctx, [
    ctx.db.prepare(`${endPush} AND id=? AND expires_at<=unixepoch()`).bind('EXPIRED', 'expired', id),
    ctx.db.prepare('SELECT state FROM git_pushes WHERE id=?').bind(id),
  ]);
  let state = rows[1]!.results[0]!.state;
  if (state === 'committing') {
    const receipt = await rpc(repoStub(env, push.legacy_owner, repo), '/git-status', { operation_id: id });
    if (receipt !== null) {
      await projectReceipt(ctx.db, push, receipt);
      state = (await readGitPush(env, id)).state;
    }
  }
  return { operation_id: id, state, repo, bucket_id };
}

async function commit(env: Env, ctx: ControlContext, push: GitPushRow) {
  const id = push.id,
    db = ctx.db;
  const rows = await executePrivateQuery<{ state: string; receipt_json: string }>(ctx, [
    db
      .prepare(
        `UPDATE git_pushes SET state='committing',updated_at=unixepoch() WHERE id=? AND state IN ${activeStates} AND expires_at>unixepoch() AND NOT EXISTS(SELECT 1 FROM git_push_batches WHERE operation_id=? AND state<>'registered') AND object_count=(SELECT count(*) FROM git_object_claims WHERE storage_account_id=? AND bucket_id=? AND state='verified' AND sha IN (SELECT json_extract(value,'$.git_sha1') FROM json_each(git_pushes.objects_json)))`,
      )
      .bind(id, id, push.storage_account_id, push.bucket_id),
    db.prepare('SELECT state,receipt_json FROM git_pushes WHERE id=?').bind(id),
  ]);
  const row = rows[1]!.results[0]!;
  if (row.state === 'committing') {
    const receipt = await rpc(repoStub(env, push.legacy_owner, push.repo), '/git-commit', { operation_id: id });
    if (!(await projectReceipt(db, push, receipt))) throw conflict('Ref changed. Fetch before pushing');
  } else if (row.state !== 'committed') throw conflict('Push expired or some mappings are still unverified');
  const result = await readGitPush(env, id, ['committed']);
  return { operation_id: id, state: 'committed', receipt: JSON.parse(result.receipt_json!) };
}

export const gitPushRouter = new Hono<{ Bindings: Env }>();
gitPushRouter.onError((e, c) => {
  const status =
    e instanceof ControlError || e instanceof HttpError
      ? e.status
      : e instanceof ContractError || e instanceof SyntaxError
        ? 400
        : 500;
  return c.json(
    {
      error: {
        code:
          e instanceof ControlError
            ? e.code
            : status === 400
              ? 'INVALID_ARGUMENT'
              : status === 409
                ? 'VERSION_CONFLICT'
                : status === 422
                  ? 'INTEGRITY_MISMATCH'
                  : 'INTERNAL_ERROR',
        message: status === 500 ? 'Git push failed' : e.message,
        retryable: e instanceof ControlError ? e.retryable : status >= 500,
        request_id: crypto.randomUUID(),
      },
    },
    status as 400,
  );
});
gitPushRouter.post('/bucket/:id/git/push/:phase', async (c) => {
  c.header('Cache-Control', 'no-store');
  const url = new URL(c.req.url),
    phase = c.req.param('phase'),
    bucket = c.req.param('id');
  if (url.search || !['admit', 'permit', 'register', 'commit', 'abort', 'status'].includes(phase))
    throw new ContractError('path');
  const ctx = await authenticateRequest(c.env, await c.req.json(), url.pathname, `bucket.git.push.${phase}`);
  await attachResourceAuthority(ctx, bucket, 'write');
  if (phase !== 'abort' && phase !== 'status') requireGitGateway(c.env);
  if (phase === 'admit') {
    // The operator's Free plan declaration grants a byte allowance, never token
    // funding. Do not overwrite a revoked or more restrictive existing policy.
    if (c.env.GIT_STORAGE_MODE === 'free')
      await ctx.db
        .prepare(
          "INSERT OR IGNORE INTO meter_policies(account_id,meter,window,credit_kind,version,limit_amount,approved_by,approved_at) SELECT ?,'storage_bytes','irys-devnet','STORAGE_CREDIT',1,storage_bytes_limit,'free-plan-zero-spend',unixepoch() FROM entitlement_versions WHERE policy_version='free-v1'",
        )
        .bind(resourceAccount(ctx))
        .run();
    return c.json(await admit(c.env, ctx, bucket));
  }
  const input = ctx.envelope.payload;
  const { operation_id: id } =
    phase === 'permit' ? parsePermit(input) : phase === 'register' ? parseRegistration(input) : parseOperation(input);
  const push = await boundPush(c.env, ctx, bucket, id);
  if (phase === 'status') return c.json(await status(c.env, ctx, push));
  if (phase === 'permit') return c.json(await permit(c.env, ctx, push));
  if (phase === 'register') return c.json(await register(c.env, ctx, push));
  if (phase === 'commit') return c.json(await commit(c.env, ctx, push));
  const rows = await executePrivateQuery<{ state: string }>(ctx, [
    ctx.db.prepare(`${endPush} AND id=?`).bind('ABORTED', 'failed', id),
    ctx.db.prepare('SELECT state FROM git_pushes WHERE id=?').bind(id),
  ]);
  const state = rows[1]!.results[0]!.state;
  if (state === 'committing' || state === 'committed') throw conflict('Commit has already started');
  return c.json({ operation_id: id, state });
});
