import type { Env } from '../../core';
import { ControlError, type ControlContext, type SqlGuard, type SqlValue } from '../control-plane/commands';

export type Scope = 'workspace' | 'bucket';
export type Role = 'viewer' | 'collaborator' | 'admin' | 'owner';
export type Capability = 'read' | 'write' | 'manage' | 'delete' | 'owner';
export const DAY = 86_400;
export const VIEWER_TENURE = 3 * DAY;
export const COLLABORATOR_TENURE = 7 * DAY;
export const ADMIN_TENURE = 7 * DAY;
export const ADMIN_DELETE_INTERVAL = 25 * 3600;
export const OWNER_DELETE_INTERVAL = 3600;
export const BUCKET_RESTORE_WINDOW = 24 * 3600;
export const WORKSPACE_RESTORE_WINDOW = 28 * DAY;
export const nowSeconds = () => Math.floor(Date.now() / 1000);
const rolesFor = (cap: Capability) =>
  cap === 'read'
    ? "'viewer','collaborator','admin','owner'"
    : cap === 'write'
      ? "'collaborator','admin','owner'"
      : cap === 'owner'
        ? "'owner'"
        : "'admin','owner'";
export function policyGuard(
  name: string,
  predicate: string,
  values: SqlValue[],
  code: SqlGuard['code'] = 'FORBIDDEN',
  status = 403,
  message = 'Resource permission changed',
): SqlGuard {
  return { name, predicate, values, code, status, message };
}
export function liveWorkspacePredicate(id: string): string {
  return `NOT EXISTS(SELECT 1 FROM resource_deletions ad WHERE ad.kind='workspace' AND ad.resource_id=${id} AND ad.status='deleted')`;
}
export function liveResourcePredicate(id: string): string {
  return `EXISTS(SELECT 1 FROM product_resources lr JOIN projects lp ON lp.id=lr.project_id LEFT JOIN bucket_access lb ON lb.bucket_id=lr.id WHERE lr.id=${id} AND lp.status='active' AND NOT EXISTS(SELECT 1 FROM resource_deletions ld WHERE ld.kind='bucket' AND ld.resource_id=lr.id AND ld.status='deleted') AND (lb.scope='standalone' OR ${liveWorkspacePredicate('lp.workspace_id')}))`;
}
export function workspacePermission(
  id: string,
  actor: string,
  cap: Capability = 'read',
  includeDeleted = false,
): { predicate: string; values: SqlValue[] } {
  return {
    predicate: `EXISTS(SELECT 1 FROM workspace_access wa JOIN workspaces w ON w.id=wa.workspace_id WHERE wa.workspace_id=${id} AND EXISTS(SELECT 1 FROM accounts sa WHERE sa.id=w.account_id AND sa.status='active') AND EXISTS(SELECT 1 FROM accounts aa WHERE aa.id=? AND aa.status='active') AND NOT EXISTS(SELECT 1 FROM standalone_bucket_containers sc WHERE sc.workspace_id=wa.workspace_id) AND w.status='active' ${includeDeleted ? '' : `AND ${liveWorkspacePredicate('wa.workspace_id')}`} AND (wa.owner_account_id=? OR EXISTS(SELECT 1 FROM access_members am WHERE am.scope='workspace' AND am.resource_id=wa.workspace_id AND am.account_id=? AND am.removed_at IS NULL AND am.role IN (${rolesFor(cap)}))))`,
    values: [actor, actor, actor],
  };
}
export function resourcePermission(
  id: string,
  actor: string,
  cap: Capability = 'read',
  includeDeleted = false,
): { predicate: string; values: SqlValue[] } {
  const ws = workspacePermission('rp.workspace_id', actor, cap, includeDeleted);
  return {
    predicate: `EXISTS(SELECT 1 FROM product_resources rr JOIN projects rp ON rp.id=rr.project_id LEFT JOIN bucket_access rb ON rb.bucket_id=rr.id WHERE rr.id=${id} AND EXISTS(SELECT 1 FROM accounts aa WHERE aa.id=? AND aa.status='active') AND EXISTS(SELECT 1 FROM accounts sa WHERE sa.id=rr.account_id AND sa.status='active') ${includeDeleted ? '' : `AND ${liveResourcePredicate('rr.id')}`} AND ((rr.kind='bucket' AND rb.scope='standalone' AND (rb.owner_account_id=? OR EXISTS(SELECT 1 FROM access_members bm WHERE bm.scope='bucket' AND bm.resource_id=rr.id AND bm.account_id=? AND bm.removed_at IS NULL AND bm.role IN (${cap === 'manage' || cap === 'delete' || cap === 'owner' ? "'owner'" : rolesFor(cap)})))) OR ((rr.kind<>'bucket' OR rb.scope='workspace') AND ${ws.predicate})))`,
    values: [actor, actor, actor, ...ws.values],
  };
}
export function projectPermission(
  id: string,
  actor: string,
  cap: Capability = 'read',
): { predicate: string; values: SqlValue[] } {
  const ws = workspacePermission('pp.workspace_id', actor, cap);
  return {
    predicate: `EXISTS(SELECT 1 FROM projects pp WHERE pp.id=${id} AND pp.status='active' AND NOT EXISTS(SELECT 1 FROM standalone_bucket_projects sp WHERE sp.project_id=pp.id) AND ${ws.predicate})`,
    values: ws.values,
  };
}
export interface ScopeRow {
  scope: Scope;
  resource_id: string;
  storage_account_id: string;
  owner_account_id: string;
  workspace_id: string | null;
  version: number;
  role: Role;
  role_since: number;
  member_version: number;
}
export async function getScope(
  ctx: ControlContext,
  scope: Scope,
  id: string,
  includeDeleted = false,
  actor = ctx.envelope.account_id,
): Promise<ScopeRow> {
  const query =
    scope === 'workspace'
      ? `SELECT 'workspace' AS scope,w.id AS resource_id,w.account_id AS storage_account_id,a.owner_account_id,w.id AS workspace_id,a.version,CASE WHEN a.owner_account_id=? THEN 'owner' ELSE m.role END AS role,m.role_since,m.version AS member_version FROM workspaces w JOIN workspace_access a ON a.workspace_id=w.id LEFT JOIN access_members m ON m.scope='workspace' AND m.resource_id=w.id AND m.account_id=? AND m.removed_at IS NULL WHERE w.id=? AND w.status='active'`
      : `SELECT 'bucket' AS scope,r.id AS resource_id,r.account_id AS storage_account_id,CASE WHEN a.scope='standalone' THEN a.owner_account_id ELSE w.owner_account_id END AS owner_account_id,a.workspace_id,CASE WHEN a.scope='standalone' THEN a.version ELSE w.version END AS version,CASE WHEN (CASE WHEN a.scope='standalone' THEN a.owner_account_id ELSE w.owner_account_id END)=? THEN 'owner' ELSE m.role END AS role,m.role_since,m.version AS member_version FROM product_resources r JOIN bucket_access a ON a.bucket_id=r.id LEFT JOIN workspace_access w ON w.workspace_id=a.workspace_id LEFT JOIN access_members m ON m.scope=CASE WHEN a.scope='standalone' THEN 'bucket' ELSE 'workspace' END AND m.resource_id=CASE WHEN a.scope='standalone' THEN r.id ELSE a.workspace_id END AND m.account_id=? AND m.removed_at IS NULL WHERE r.id=? AND r.kind='bucket'`;
  const row = await ctx.db.prepare(query).bind(actor, actor, id).first<ScopeRow>();
  if (!row?.role) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Resource not found');
  if (!includeDeleted) {
    const p = scope === 'workspace' ? workspacePermission('?', actor) : resourcePermission('?', actor);
    const allowed = await ctx.db
      .prepare(`SELECT 1 WHERE ${p.predicate}`)
      .bind(id, ...p.values)
      .first();
    if (!allowed) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Resource not found');
  }
  return row;
}
export async function attachResourceAuthority(
  ctx: ControlContext,
  resourceId: string,
  cap: Capability = 'write',
): Promise<void> {
  const p = resourcePermission('?', ctx.envelope.account_id, cap);
  const row = await ctx.db
    .prepare(`SELECT account_id FROM product_resources WHERE id=? AND ${p.predicate}`)
    .bind(resourceId, resourceId, ...p.values)
    .first<{ account_id: string }>();
  if (!row) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Resource not found or permission denied');
  if (ctx.authorityAccountId && ctx.authorityAccountId !== row.account_id)
    throw new ControlError('FORBIDDEN', 403, 'Resources belong to different authorities');
  ctx.authorityAccountId = row.account_id;
  ctx.accessGuards = [
    ...(ctx.accessGuards ?? []),
    policyGuard(`resource-access:${resourceId}`, p.predicate, [resourceId, ...p.values]),
  ];
}
export async function attachProjectAuthority(
  ctx: ControlContext,
  projectId: string,
  cap: Capability = 'write',
): Promise<void> {
  const p = projectPermission('?', ctx.envelope.account_id, cap);
  const row = await ctx.db
    .prepare(`SELECT account_id FROM projects WHERE id=? AND ${p.predicate}`)
    .bind(projectId, projectId, ...p.values)
    .first<{ account_id: string }>();
  if (!row) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Project not found or permission denied');
  ctx.authorityAccountId = row.account_id;
  ctx.accessGuards = [
    ...(ctx.accessGuards ?? []),
    policyGuard(`project-access:${projectId}`, p.predicate, [projectId, ...p.values]),
  ];
}
export async function authorizeProductCommand(ctx: ControlContext, id: string): Promise<void> {
  const path = ctx.envelope.path,
    p = ctx.envelope.payload as Record<string, unknown>;
  if (!id) {
    if (typeof p.project_id === 'string') await attachProjectAuthority(ctx, p.project_id);
    return;
  }
  let resourceId = id;
  if (path.startsWith('/api/v2/generations/'))
    resourceId =
      (
        await ctx.db
          .prepare('SELECT resource_id AS id FROM product_generations WHERE id=?')
          .bind(id)
          .first<{ id: string }>()
      )?.id ?? '';
  else if (path.startsWith('/api/v2/workloads/'))
    resourceId =
      (
        await ctx.db
          .prepare('SELECT service_id AS id FROM product_workloads WHERE id=?')
          .bind(id)
          .first<{ id: string }>()
      )?.id ?? '';
  else if (path.startsWith('/api/v2/appforge/releases/'))
    resourceId =
      (await ctx.db.prepare('SELECT app_id AS id FROM forge_releases WHERE id=?').bind(id).first<{ id: string }>())
        ?.id ?? '';
  await attachResourceAuthority(ctx, resourceId);
  if (typeof p.service_id === 'string' && p.service_id !== resourceId) await attachResourceAuthority(ctx, p.service_id);
}
/** Legacy bytes remain publicly retrievable from their permanent storage gateway.
 * This guard governs Permahub API metadata/ref access, not storage encryption. */
export async function legacyBucketPolicy(
  env: Env,
  owner: string,
  repo?: string,
): Promise<{ restricted: boolean; accountId: string | null; bucketIds: string[]; defaultBranch?: string }> {
  if (!env.CONTROL_DB) return { restricted: false, accountId: null, bucketIds: [] };
  const db = env.CONTROL_DB.withSession('first-primary');
  const account = await db
    .prepare('SELECT account_id FROM legacy_owners WHERE owner=?')
    .bind(owner)
    .first<{ account_id: string }>();
  if (!account) return { restricted: false, accountId: null, bucketIds: [] };
  const result = await db
    .prepare(
      `SELECT r.bucket_id,r.visibility,r.default_branch,${liveResourcePredicate('r.bucket_id')} AS live FROM bucket_repositories r WHERE r.account_id=? ${repo ? 'AND r.name=?' : ''}`,
    )
    .bind(account.account_id, ...(repo ? [repo] : []))
    .all<{ bucket_id: string; visibility: string; default_branch: string; live: number }>();
  return {
    restricted: result.results.some((r) => r.visibility === 'private' || !r.live),
    accountId: account.account_id,
    defaultBranch: repo ? result.results[0]?.default_branch : undefined,
    bucketIds: result.results.map((r) => r.bucket_id),
  };
}
