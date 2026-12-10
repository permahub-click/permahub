import { NAME_RE, OWNER_RE } from '@permahub/shared';
import {
  ContractError,
  commandFields,
  opaqueId,
  publicHandle,
  slug,
  strictObject,
  text,
} from '@permahub/shared/contracts/v2';
import type { Env } from '../../core';
import { resourcePermission, workspacePermission, policyGuard, liveResourcePredicate } from '../access/policy';
import {
  changedOne,
  ControlError,
  executeDomainCommand,
  executePrivateQuery,
  type ControlContext,
  type SqlGuard,
  type SqlValue,
} from './commands';

const handlePayload = strictObject({ ...commandFields, handle: publicHandle });
const resolvePayload = strictObject({ url: text(/^permahub:\/\/[^\r\n]+$/, 2048) });
type HandleKind = 'account' | 'workspace';
type HandleRow = { handle: string; version: number };

async function setHandle(ctx: ControlContext, kind: HandleKind, id: string) {
  const p = handlePayload(ctx.envelope.payload),
    column = kind === 'account' ? 'account_id' : 'workspace_id';
  return executeDomainCommand(ctx, p, async (commandId) => {
    const current = await ctx.db
      .prepare(`SELECT handle,version FROM public_handles WHERE kind=? AND ${column}=? AND status='active'`)
      .bind(kind, id)
      .first<HandleRow>();
    if (!current) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Public handle not found');
    const now = Math.floor(Date.now() / 1000),
      version = p.expected_version + 1;
    const guards: SqlGuard[] = [
      policyGuard(
        'handle-version',
        `EXISTS(SELECT 1 FROM public_handles WHERE kind=? AND ${column}=? AND status='active' AND version=?)`,
        [kind, id, p.expected_version],
        'VERSION_CONFLICT',
        409,
        'Public handle changed; refresh and retry',
      ),
      policyGuard(
        'handle-available',
        `NOT EXISTS(SELECT 1 FROM public_handles WHERE handle=?) OR EXISTS(SELECT 1 FROM public_handles WHERE handle=? AND ((kind=? AND ${column}=? AND status='active') OR (status='reserved' AND reserved_by_account_id=?)))`,
        [p.handle, p.handle, kind, id, ctx.envelope.account_id],
        'CONFLICT',
        409,
        'Public handle is already in use or reserved',
      ),
    ];
    const changed = current.handle !== p.handle;
    return {
      resourceId: id,
      resourceVersion: changed ? version : current.version,
      guards,
      statements: changed
        ? [
            ctx.db
              .prepare(
                `UPDATE public_handles SET status='alias',updated_at=? WHERE kind=? AND ${column}=? AND status='active' AND version=?`,
              )
              .bind(now, kind, id, p.expected_version),
            changedOne(ctx, commandId, 'retire-handle'),
            ctx.db
              .prepare(
                `INSERT INTO public_handles(handle,kind,account_id,workspace_id,status,version,created_at,updated_at) VALUES(?,?,?,?,'active',?,?,?) ON CONFLICT(handle) DO UPDATE SET kind=excluded.kind,account_id=excluded.account_id,workspace_id=excluded.workspace_id,status='active',reserved_by_account_id=NULL,version=excluded.version,updated_at=excluded.updated_at`,
              )
              .bind(
                p.handle,
                kind,
                kind === 'account' ? id : null,
                kind === 'workspace' ? id : null,
                version,
                now,
                now,
              ),
            changedOne(ctx, commandId, 'activate-handle'),
          ]
        : [],
      auditDetail: { handle: p.handle, previous_handle: current.handle },
    };
  });
}

export async function setAccountHandle(ctx: ControlContext) {
  return setHandle(ctx, 'account', ctx.envelope.account_id);
}
export async function setWorkspaceHandle(ctx: ControlContext, workspaceId: string) {
  opaqueId(workspaceId, 'path.id');
  // The owner can differ from the immutable storage account after transfer.
  // Put this fence on ctx so idempotent replays also recheck current ownership.
  const permission = workspacePermission('?', ctx.envelope.account_id, 'owner');
  ctx.accessGuards = [
    ...(ctx.accessGuards ?? []),
    policyGuard(
      'workspace-handle-owner',
      permission.predicate,
      [workspaceId, ...permission.values],
      'RESOURCE_NOT_FOUND',
      404,
      'Workspace not found or owner access required',
    ),
  ];
  return setHandle(ctx, 'workspace', workspaceId);
}
export async function reserveAccountHandle(ctx: ControlContext) {
  const p = handlePayload(ctx.envelope.payload),
    account = ctx.envelope.account_id;
  if (p.expected_version !== 0)
    throw new ControlError('VERSION_CONFLICT', 409, 'A new reservation requires expected_version=0');
  return executeDomainCommand(ctx, p, () => {
    const now = Math.floor(Date.now() / 1000);
    return {
      resourceId: account,
      resourceVersion: 1,
      guards: [
        policyGuard(
          'reservation-available',
          "NOT EXISTS(SELECT 1 FROM public_handles WHERE handle=?) OR EXISTS(SELECT 1 FROM public_handles WHERE handle=? AND status='reserved' AND reserved_by_account_id=?)",
          [p.handle, p.handle, account],
          'CONFLICT',
          409,
          'Public handle is already in use or reserved',
        ),
        policyGuard(
          'reservation-limit',
          "(SELECT COUNT(*) FROM public_handles WHERE status='reserved' AND reserved_by_account_id=?)<20 OR EXISTS(SELECT 1 FROM public_handles WHERE handle=? AND status='reserved' AND reserved_by_account_id=?)",
          [account, p.handle, account],
          'QUOTA_EXCEEDED',
          429,
          'At most 20 pending public handles may be reserved',
        ),
      ],
      statements: [
        ctx.db
          .prepare(
            "INSERT INTO public_handles(handle,kind,status,reserved_by_account_id,created_at,updated_at) VALUES(?,'reservation','reserved',?,?,?) ON CONFLICT(handle) DO NOTHING",
          )
          .bind(p.handle, account, now, now),
      ],
      auditDetail: { handle: p.handle, status: 'reserved' },
    };
  });
}

export function encodeGitSegment(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}
function bucketSegment(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    !/[\x00-\x1f\x7f/\\]/.test(value) &&
    value !== '.' &&
    value !== '..'
  );
}
export function parseGitAlias(url: string): string[] {
  if (!url.startsWith('permahub://') || url.length > 2048 || /[?#\x00-\x1f\x7f]/.test(url))
    throw new ContractError('url', 'Expected a permahub alias URL without query or fragment');
  let parts: string[];
  try {
    parts = url.slice('permahub://'.length).split('/').map(decodeURIComponent);
  } catch {
    throw new ContractError('url', 'Invalid UTF-8 or percent encoding in repository URL');
  }
  if (parts.length !== 3 && parts.length !== 4)
    throw new ContractError('url', 'Use handle/bucket/repo or workspace-handle/project-slug/bucket/repo');
  publicHandle(parts[0], 'url.handle');
  if (parts.length === 4) slug(parts[1], 'url.project');
  if (!bucketSegment(parts.at(-2))) throw new ContractError('url.bucket', 'Invalid Bucket URL segment');
  if (!NAME_RE.test(parts.at(-1)!))
    throw new ContractError('url.repo', 'Git requires a lowercase repository slug of at most 63 characters');
  return parts;
}
export interface CloneMetadata {
  name: string;
  legacy_owner: string | null;
  scope: string;
  project_slug: string;
  bucket_name: string;
  owner_handle: string | null;
  workspace_handle: string | null;
}
export function repositoryCloneUrls(row: CloneMetadata): { clone_url: string | null; legacy_clone_url: string | null } {
  const supported = NAME_RE.test(row.name) && row.legacy_owner !== null && OWNER_RE.test(row.legacy_owner);
  const legacy_clone_url = supported ? `permahub://${row.legacy_owner}/${row.name}` : null;
  if (!supported || !bucketSegment(row.bucket_name)) return { clone_url: null, legacy_clone_url };
  const segments =
    row.scope === 'standalone'
      ? [row.owner_handle, row.bucket_name, row.name]
      : [row.workspace_handle, row.project_slug, row.bucket_name, row.name];
  if (segments.some((part) => !part)) return { clone_url: null, legacy_clone_url };
  return { clone_url: `permahub://${segments.map((part) => encodeGitSegment(part!)).join('/')}`, legacy_clone_url };
}

export const repositoryAliasColumns = `
  ba.scope,p.slug AS project_slug,r.name AS bucket_name,
  (SELECT handle FROM public_handles WHERE kind='account' AND account_id=ba.owner_account_id AND status='active') AS owner_handle,
  (SELECT handle FROM public_handles WHERE kind='workspace' AND workspace_id=p.workspace_id AND status='active') AS workspace_handle`;

type AliasRow = CloneMetadata & { bucket_id: string; authenticated: number };
function aliasStatement(db: D1DatabaseSession, parts: string[], actor?: string): D1PreparedStatement {
  const permission = actor ? resourcePermission('r.id', actor, 'read') : { predicate: '0', values: [] };
  const personal = parts.length === 3;
  const location = personal
    ? "h.kind='account' AND ba.scope='standalone' AND h.account_id=ba.owner_account_id"
    : "h.kind='workspace' AND ba.scope='workspace' AND h.workspace_id=p.workspace_id AND ba.workspace_id=p.workspace_id AND w.status='active'";
  const values: SqlValue[] = [
    ...permission.values,
    parts[0]!,
    parts.at(-2)!,
    parts.at(-1)!,
    ...(personal ? [] : [parts[1]!]),
    ...permission.values,
  ];
  return db
    .prepare(`
    SELECT br.name,l.owner AS legacy_owner,r.id AS bucket_id,${repositoryAliasColumns},
      CASE WHEN ${permission.predicate} THEN 1 ELSE 0 END AS authenticated
    FROM public_handles h
    JOIN bucket_access ba ON ${personal ? 'ba.owner_account_id=h.account_id' : 'ba.workspace_id=h.workspace_id'}
    JOIN product_resources r ON r.id=ba.bucket_id AND r.kind='bucket'
    JOIN projects p ON p.id=r.project_id AND p.status='active'
    JOIN workspaces w ON w.id=p.workspace_id
    JOIN accounts a ON a.id=r.account_id AND a.status='active'
    JOIN bucket_repositories br ON br.bucket_id=r.id AND br.account_id=r.account_id
    JOIN legacy_owners l ON l.account_id=br.account_id
    WHERE h.handle=? AND h.status IN ('active','alias') AND ${location}
      AND r.name=? AND br.name=? ${personal ? '' : 'AND p.slug=?'}
      AND ${liveResourcePredicate('r.id')}
      AND (br.visibility='public' OR ${permission.predicate})
    LIMIT 2
  `)
    .bind(...values);
}
function aliasResponse(rows: AliasRow[]) {
  if (rows.length !== 1) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Repository alias not found');
  const row = rows[0]!,
    urls = repositoryCloneUrls(row);
  if (!urls.clone_url) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Repository alias not found');
  return {
    legacy_owner: row.legacy_owner!,
    repo: row.name,
    bucket_id: row.bucket_id,
    ...urls,
    authenticated: row.authenticated === 1,
  };
}
export async function resolvePublicGitAlias(env: Env, url: string) {
  const parts = parseGitAlias(url);
  if (!env.CONTROL_DB)
    throw new ControlError('DEPENDENCY_UNAVAILABLE', 503, 'Git alias database is not configured', true);
  const result = await aliasStatement(env.CONTROL_DB.withSession('first-primary'), parts).all<AliasRow>();
  return aliasResponse(result.results);
}
export async function resolveSignedGitAlias(ctx: ControlContext) {
  const payload = resolvePayload(ctx.envelope.payload),
    parts = parseGitAlias(payload.url);
  const results = await executePrivateQuery<AliasRow>(ctx, [aliasStatement(ctx.db, parts, ctx.envelope.account_id)]);
  return aliasResponse(results[0]!.results);
}
