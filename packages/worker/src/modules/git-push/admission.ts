import { CHUNK_SIZE, DIRECT_LIMIT, canonicalize, encoder, sha256, validRef } from '@permahub/shared';
import { ContractError, semanticRequestHash } from '@permahub/shared/contracts/v2';
import { repoStub, rpc, type Env } from '../../core';
import { nowSeconds, policyGuard } from '../access/policy';
import { ControlError, executeDomainCommand, resourceAccount, type ControlContext } from '../control-plane/commands';
import { generationStorageGuards } from '../products/quota';
import { readGitPush, type GitPushRow } from './authority';
import {
  permitWindow,
  GIT_PUSH_TTL_SECONDS,
  parseGitPushPayload,
  ZERO_SHA,
  type GitBatch,
  type GitObjectDescriptor,
} from './contracts';

export const hashJson = (value: unknown) => sha256(encoder.encode(canonicalize(value)));
export const conflict = (message: string) => new ControlError('VERSION_CONFLICT', 409, message);
export const activeStates = "('admitted','uploading','registering')";
export const endPush = `UPDATE git_pushes SET updated_at=unixepoch(),error_code=?,state=CASE WHEN EXISTS(
  SELECT 1 FROM git_object_claims WHERE operation_id=git_pushes.id AND state IN ('attempted','outcome_unknown')) THEN 'outcome_unknown' ELSE ? END WHERE state IN ${activeStates}`;

/** Close a bounded page of abandoned pushes. The settlement trigger retains
 * attempted claims and releases only those that never received a permit. */
export async function expireGitPushes(db: D1DatabaseSession) {
  const result = await db
    .prepare(
      `${endPush} AND id IN (SELECT id FROM git_pushes WHERE state IN ${activeStates} AND expires_at<=unixepoch() ORDER BY expires_at,id LIMIT 25) RETURNING state`,
    )
    .bind('EXPIRED', 'expired')
    .all<{ state: string }>();
  const unknown = result.results.filter((row) => row.state === 'outcome_unknown').length;
  return { expired: result.results.length - unknown, unknown };
}

export async function requireCurrentRefs(
  env: Env,
  owner: string,
  repo: string,
  updates: { name: string; old: string }[],
) {
  const { refs } = await rpc(repoStub(env, owner, repo), '/refs');
  if (updates.some((update) => (refs[update.name] ?? ZERO_SHA) !== update.old))
    throw conflict('Ref changed. Fetch before pushing');
}

export async function boundPush(env: Env, ctx: ControlContext, bucket: string, id: string): Promise<GitPushRow> {
  const push = await readGitPush(env, id);
  if (
    push.actor_account_id !== ctx.envelope.account_id ||
    push.key_id !== ctx.envelope.key_id ||
    push.auth_version !== ctx.authVersion ||
    push.bucket_id !== bucket ||
    push.storage_account_id !== resourceAccount(ctx)
  )
    throw new ControlError('FORBIDDEN', 403, 'Push belongs to a different principal or repository');
  ctx.accessGuards!.push(
    policyGuard(
      'git-repository',
      `EXISTS(SELECT 1 FROM bucket_git b JOIN legacy_owners l ON l.account_id=b.account_id WHERE b.bucket_id=? AND b.account_id=? AND l.owner=? AND b.name=? AND 'refs/heads/'||b.default_branch=?)`,
      [bucket, push.storage_account_id, push.legacy_owner, push.repo, push.head],
    ),
  );
  return push;
}

interface Repo {
  owner: string;
  default_branch: string;
  project_id: string;
  workspace_id: string;
  version: number;
}
interface Claim {
  sha: string;
  size: number;
  object_type: string;
  state: string;
}
export async function admit(env: Env, ctx: ControlContext, bucket: string) {
  const payload = parseGitPushPayload(ctx.envelope.payload);
  const db = ctx.db,
    account = resourceAccount(ctx),
    actor = ctx.envelope.account_id;
  const repo = await db
    .prepare(`SELECT l.owner,b.default_branch,r.project_id,p.workspace_id,b.version FROM bucket_git b
    JOIN product_resources r ON r.id=b.bucket_id JOIN projects p ON p.id=r.project_id JOIN legacy_owners l ON l.account_id=b.account_id
    WHERE b.bucket_id=? AND b.account_id=? AND b.name=?`)
    .bind(bucket, account, payload.repo)
    .first<Repo>();
  if (!repo) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Managed repository not found');
  const head = 'refs/heads/' + repo.default_branch;
  if (!validRef(head) || (payload.head !== undefined && payload.head !== head))
    throw new ContractError('payload.head', 'Use the remote default branch');
  // Expiry is lazy. Never allow a new command to reuse credit or claims until
  // the old reservation has been closed in the same database transaction.
  await db
    .prepare(`${endPush} AND storage_account_id=? AND expires_at<=unixepoch()`)
    .bind('EXPIRED', 'expired', account)
    .run();
  const plan = async (id: string) => {
    await requireCurrentRefs(env, repo.owner, payload.repo, payload.updates);
    const objectsJson = JSON.stringify(payload.objects);
    const claims = await db
      .prepare(
        `SELECT sha,size,object_type,state FROM git_object_claims WHERE storage_account_id=? AND bucket_id=? AND sha IN (SELECT json_extract(value,'$.git_sha1') FROM json_each(?))`,
      )
      .bind(account, bucket, objectsJson)
      .all<Claim>();
    const known = new Map(claims.results.map((c) => [c.sha, c]));
    const missing = payload.objects.filter((o) => {
      const claim = known.get(o.git_sha1);
      if (!claim) return true;
      if (claim.state === 'outcome_unknown')
        throw new ControlError(
          'RESOURCE_BUSY',
          409,
          `Unresolved prior upload for ${o.git_sha1}. Recover its signed receipt before pushing again`,
        );
      if (claim.state !== 'verified')
        throw new ControlError('RESOURCE_BUSY', 409, 'An earlier push owns this object. Resume that operation');
      if (claim.size !== o.size || claim.object_type !== o.object_type)
        throw conflict('Object descriptor disagrees with verified content');
      return false;
    });
    const bytes = missing.reduce((n, o) => n + o.size, 0);
    if (env.GIT_STORAGE_MODE === 'free') {
      let transactions = 0;
      for (const object of missing) {
        const chunks = Math.ceil(object.size / CHUNK_SIZE);
        // Match the v1 helper's conservative manifest estimate before any permit.
        if (object.chunked && chunks * 160 + 256 > DIRECT_LIMIT)
          throw new ContractError('payload.objects', 'Git object exceeds the v1 chunk manifest limit');
        transactions += object.chunked ? chunks + 1 : 1;
      }
      if (bytes > 128 * 1024 * 1024 || transactions > 3000)
        throw new ContractError('payload.objects', 'Free push exceeds 128 MiB or 3000 estimated transactions');
    }
    const batches: GitBatch[] = [];
    const window = permitWindow(missing.length);
    for (let start = 0; start < missing.length; start += window) {
      const batch = missing.slice(start, start + window);
      batches.push({
        batch_index: batches.length,
        shas: batch.map((o) => o.git_sha1),
        batch_sha256: await hashJson(batch),
      });
    }
    const now = nowSeconds(),
      expiry = now + GIT_PUSH_TTL_SECONDS;
    const guards = [
      policyGuard(
        'git-repository',
        `EXISTS(SELECT 1 FROM bucket_git b JOIN legacy_owners l ON l.account_id=b.account_id WHERE b.bucket_id=? AND b.account_id=? AND b.name=? AND b.default_branch=? AND b.version=? AND l.owner=?)`,
        [bucket, account, payload.repo, repo.default_branch, repo.version, repo.owner],
      ),
      ...generationStorageGuards(account, bucket, bytes),
    ];
    if (missing.length && !bytes)
      guards.push(
        policyGuard(
          'git-storage-policy',
          `EXISTS(SELECT 1 FROM meter_policies WHERE account_id=? AND meter='storage_bytes' AND window='irys-devnet' AND credit_kind='STORAGE_CREDIT' AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND limit_amount IS NOT NULL)`,
          [account],
          'POLICY_UNCONFIGURED',
          503,
          'Storage policy not configured',
        ),
      );
    return {
      resourceId: bucket,
      resourceVersion: repo.version,
      status: 'accepted' as const,
      guards,
      auditDetail: { storage_bytes: bytes },
      reservations: bytes
        ? [
            {
              meter: 'storage_bytes',
              window: 'irys-devnet',
              amount: bytes,
              expiresAt: expiry,
              creditKind: 'STORAGE_CREDIT' as const,
            },
          ]
        : [],
      statements: [
        db
          .prepare(
            `INSERT INTO git_pushes(id,actor_account_id,key_id,auth_version,storage_account_id,bucket_id,repo,legacy_owner,request_sha256,objects_json,batches_json,updates_json,head,object_count,reserved_bytes,state,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'admitted',?,?,?)`,
          )
          .bind(
            id,
            actor,
            ctx.envelope.key_id,
            ctx.authVersion,
            account,
            bucket,
            payload.repo,
            repo.owner,
            await semanticRequestHash(ctx.envelope),
            objectsJson,
            JSON.stringify(batches),
            JSON.stringify(payload.updates),
            head,
            payload.objects.length,
            bytes,
            expiry,
            now,
            now,
          ),
        db
          .prepare(
            `INSERT INTO git_push_batches(operation_id,batch_index,batch_sha256,state,updated_at) SELECT ?,key,json_extract(value,'$.batch_sha256'),'admitted',? FROM json_each(?)`,
          )
          .bind(id, now, JSON.stringify(batches)),
        db
          .prepare(`INSERT INTO git_object_claims(storage_account_id,bucket_id,sha,project_id,workspace_id,size,object_type,operation_id,state,expires_at,created_at,updated_at)
          SELECT ?,?,json_extract(value,'$.git_sha1'),?,?,json_extract(value,'$.size'),json_extract(value,'$.object_type'),?,'reserved',?,?,? FROM json_each(?)`)
          .bind(account, bucket, repo.project_id, repo.workspace_id, id, expiry, now, now, JSON.stringify(missing)),
      ],
    };
  };
  // Two identical requests may both miss the initial command lookup. The
  // loser may observe a busy claim or stale refs during planning, before the
  // shared command executor reaches its normal transaction-race handler.
  const result = await executeDomainCommand(ctx, payload, plan).catch(async (error) => {
    const raced = await db
      .prepare('SELECT 1 FROM commands WHERE account_id=? AND type=? AND idempotency_key=?')
      .bind(actor, ctx.envelope.action, payload.idempotency_key)
      .first();
    if (!raced) throw error;
    return executeDomainCommand(ctx, payload, () => {
      throw error;
    });
  });
  const push = await boundPush(env, ctx, bucket, result.operation_id);
  // Replays can recover receipts even after abort. Permit and commit still require active state.
  const rows = await db
    .prepare('SELECT batch_index,state FROM git_push_batches WHERE operation_id=? ORDER BY batch_index')
    .bind(push.id)
    .all<{ batch_index: number; state: string }>();
  const batches = (JSON.parse(push.batches_json) as GitBatch[]).map(({ batch_index, shas }) => ({
    batch_index,
    shas,
    state: rows.results[batch_index]!.state,
  }));
  return { operation_id: push.id, state: push.state, expires_at: push.expires_at, batches };
}

export function batchObjects(push: GitPushRow, index: number) {
  const batch = (JSON.parse(push.batches_json) as GitBatch[])[index];
  if (!batch) throw new ContractError('payload.batch_index');
  const descriptors = new Map((JSON.parse(push.objects_json) as GitObjectDescriptor[]).map((o) => [o.git_sha1, o]));
  return { batch, objects: batch.shas.map((sha) => descriptors.get(sha)!) };
}
