import type { Env } from '../../core';
import { ControlError } from '../control-plane/commands';
import { resourcePermission } from '../access/policy';

export interface GitPushRow {
  id: string;
  actor_account_id: string;
  key_id: string;
  auth_version: number;
  storage_account_id: string;
  bucket_id: string;
  repo: string;
  legacy_owner: string;
  request_sha256: string;
  objects_json: string;
  batches_json: string;
  updates_json: string;
  head: string | null;
  state: string;
  expires_at: number;
  receipt_json: string | null;
}

/** Check both the admitted identity and the current ACL at each external boundary. */
export async function readGitPush(env: Env, operationId: string, states?: readonly string[]): Promise<GitPushRow> {
  if (!env.CONTROL_DB || !env.CONTROL_ENVIRONMENT)
    throw new ControlError('DEPENDENCY_UNAVAILABLE', 503, 'Git push control storage is unavailable', true);
  const db = env.CONTROL_DB.withSession('first-primary');
  const row = await db.prepare('SELECT * FROM git_pushes WHERE id=?').bind(operationId).first<GitPushRow>();
  if (!row) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Git push operation not found');
  if (states && !states.includes(row.state))
    throw new ControlError('VERSION_CONFLICT', 409, 'Git push operation is not in the requested phase');
  const auth = await db
    .prepare(
      "SELECT 1 FROM accounts a JOIN account_keys k ON k.account_id=a.id WHERE a.id=? AND a.status='active' AND a.auth_version=? AND k.id=? AND k.status='active' AND k.role='owner'",
    )
    .bind(row.actor_account_id, row.auth_version, row.key_id)
    .first();
  if (!auth) throw new ControlError('FORBIDDEN', 403, 'Git push authorization is no longer current');
  const access = resourcePermission('?', row.actor_account_id, 'write');
  const allowed = await db
    .prepare(
      `SELECT 1 FROM product_resources r JOIN bucket_repositories b ON b.bucket_id=r.id AND b.account_id=r.account_id JOIN legacy_owners l ON l.account_id=r.account_id WHERE r.id=? AND r.account_id=? AND b.name=? AND l.owner=? AND 'refs/heads/'||b.default_branch=? AND ${access.predicate}`,
    )
    .bind(row.bucket_id, row.storage_account_id, row.repo, row.legacy_owner, row.head, row.bucket_id, ...access.values)
    .first();
  if (!allowed) throw new ControlError('FORBIDDEN', 403, 'Current Bucket write permission is required');
  return row;
}

/** Raw v1 ref writes are retained for compatibility, but managed repos follow current ACL. */
export async function assertLegacyRepositoryWrite(env: Env, owner: string, repo: string): Promise<void> {
  if (!env.CONTROL_DB || !env.CONTROL_ENVIRONMENT) return;
  const db = env.CONTROL_DB.withSession('first-primary');
  const resource = await db
    .prepare(
      'SELECT r.bucket_id,r.account_id FROM legacy_owners l JOIN bucket_repositories r ON r.account_id=l.account_id WHERE l.owner=? AND r.name=?',
    )
    .bind(owner, repo)
    .first<{ bucket_id: string; account_id: string }>();
  // Historical, unmigrated repositories keep their owner-key compatibility path.
  if (!resource) return;
  // Transfer retains the old owner as an admin. Only the current owner may
  // use v1. Admin/collaborator authority requires an account-scoped v2 signature.
  const permission = resourcePermission('?', resource.account_id, 'owner');
  const allowed = await db
    .prepare(`SELECT 1 FROM product_resources r WHERE r.id=? AND r.account_id=? AND ${permission.predicate}`)
    .bind(resource.bucket_id, resource.account_id, resource.bucket_id, ...permission.values)
    .first();
  if (!allowed) throw new ControlError('FORBIDDEN', 403, 'Current repository write permission is required');
}
