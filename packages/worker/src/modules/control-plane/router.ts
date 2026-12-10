import { Hono } from 'hono';
import { projectPermission, workspacePermission } from '../access/policy';
import { ContractError, queryPayload, type CommandResult, type QueryPayload } from '@permahub/shared/contracts/v2';
import type { Env } from '../../core';
import {
  authenticateRequest,
  ControlError,
  executePrivateQuery,
  legacyAliasWrite,
  type ControlContext,
} from './commands';
import { claimAccount, changeKey, createProject, createWorkspace, revokeKey } from './identity';
import { reserveAccountHandle, resolveSignedGitAlias, setAccountHandle, setWorkspaceHandle } from './handles';
import { cancelRecovery, configureRecovery, finalizeRecovery, requestRecovery, reviewRecovery } from './recovery';
import { storageUsageStatement, summarizeStorageUsage } from '../products/storage';
export const v2Router = new Hono<{ Bindings: Env }>();
v2Router.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  if (new URL(c.req.url).search) throw new ContractError('path', 'Query strings are not allowed on signed routes');
  await next();
});
v2Router.onError((error, c) => {
  const requestId = crypto.randomUUID();
  if (error instanceof ContractError)
    return c.json(
      {
        error: {
          code: 'INVALID_ARGUMENT',
          message: error.message,
          retryable: false,
          request_id: requestId,
          field_errors: { [error.field]: error.message },
        },
      },
      400,
    );
  if (error instanceof SyntaxError)
    return c.json(
      { error: { code: 'INVALID_ARGUMENT', message: 'Malformed JSON', retryable: false, request_id: requestId } },
      400,
    );
  if (error instanceof ControlError)
    return c.json(
      { error: { code: error.code, message: error.message, retryable: error.retryable, request_id: requestId } },
      error.status as 400,
    );
  console.error('Control-plane failure', requestId); // never log signed payloads or raw SQL/provider errors
  return c.json(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal control-plane error',
        retryable: false,
        request_id: requestId,
      },
    },
    500,
  );
});
function command(
  path: string,
  action: string,
  handler: (ctx: ControlContext) => Promise<CommandResult>,
  claim = false,
) {
  v2Router.post(path, async (c) => {
    const ctx = await authenticateRequest(c.env, await c.req.json(), new URL(c.req.url).pathname, action, claim);
    const result = await handler(ctx);
    const bookmark = ctx.db.getBookmark();
    if (bookmark) c.header('X-D1-Bookmark', bookmark);
    return c.json(result, result.status === 'accepted' ? 202 : 201);
  });
}
v2Router.post('/git/resolve', async (c) => {
  const ctx = await authenticateRequest(c.env, await c.req.json(), new URL(c.req.url).pathname, 'git.resolve');
  const result = await resolveSignedGitAlias(ctx);
  const bookmark = ctx.db.getBookmark();
  if (bookmark) c.header('X-D1-Bookmark', bookmark);
  return c.json(result);
});
command('/accounts/claim', 'accounts.claim', claimAccount, true);
v2Router.post('/legacy-alias/write', async (c) => {
  const ctx = await authenticateRequest(c.env, await c.req.json(), '/api/v2/legacy-alias/write', 'legacy_alias_write');
  return c.json(await legacyAliasWrite(c.env, ctx));
});
command('/workspaces', 'workspaces.create', createWorkspace);
command('/projects', 'projects.create', createProject);
command('/accounts/handle', 'accounts.handle.set', setAccountHandle);
command('/accounts/handle/reserve', 'accounts.handle.reserve', reserveAccountHandle);
command('/workspaces/:id/handle', 'workspaces.handle.set', async (ctx) =>
  setWorkspaceHandle(ctx, ctx.envelope.path.split('/')[4]!),
);
command('/accounts/:id/keys/add', 'keys.add', async (ctx) => {
  requireAccountPath(ctx);
  return changeKey(ctx, false);
});
command('/accounts/:id/keys/rotate', 'keys.rotate', async (ctx) => {
  requireAccountPath(ctx);
  return changeKey(ctx, true);
});
command('/accounts/:id/keys/revoke', 'keys.revoke', async (ctx) => {
  requireAccountPath(ctx);
  return revokeKey(ctx);
});
v2Router.post('/accounts/:id/recovery/configure', async (c) => {
  const path = new URL(c.req.url).pathname;
  const ctx = await authenticateRequest(c.env, await c.req.json(), path, 'accounts.recovery.configure');
  requireAccountPath(ctx);
  const result = await configureRecovery(ctx, c.req.param('id'));
  const bookmark = ctx.db.getBookmark();
  if (bookmark) c.header('X-D1-Bookmark', bookmark);
  return c.json(result, result.status === 'accepted' ? 202 : 201);
});
v2Router.post('/accounts/:id/recovery/cancel', async (c) => {
  const path = new URL(c.req.url).pathname;
  const ctx = await authenticateRequest(c.env, await c.req.json(), path, 'accounts.recovery.cancel');
  requireAccountPath(ctx);
  const result = await cancelRecovery(ctx, c.req.param('id'));
  const bookmark = ctx.db.getBookmark();
  if (bookmark) c.header('X-D1-Bookmark', bookmark);
  return c.json(result, result.status === 'accepted' ? 202 : 201);
});
v2Router.post('/accounts/:id/recovery/request', async (c) => {
  const result = await requestRecovery(c.env, await c.req.json(), c.req.param('id'));
  return c.json(result, result.status === 'accepted' ? 202 : 201);
});
v2Router.post('/accounts/:id/recovery/finalize', async (c) => {
  const result = await finalizeRecovery(c.env, await c.req.json(), c.req.param('id'));
  return c.json(result, result.status === 'accepted' ? 202 : 201);
});
v2Router.post('/accounts/:id/recovery/admin-review', async (c) => {
  const result = await reviewRecovery(c.env, await c.req.json(), c.req.param('id'));
  return c.json(result, result.status === 'accepted' ? 202 : 201);
});
function requireAccountPath(ctx: ControlContext) {
  if (ctx.envelope.path.split('/')[4] !== ctx.envelope.account_id)
    throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Account not found');
}
function query(path: string, action: string, handler: (ctx: ControlContext, p: QueryPayload) => Promise<unknown>) {
  v2Router.post(path, async (c) => {
    const ctx = await authenticateRequest(c.env, await c.req.json(), new URL(c.req.url).pathname, action);
    const result = await handler(ctx, queryPayload(ctx.envelope.payload));
    const bookmark = ctx.db.getBookmark();
    if (bookmark) c.header('X-D1-Bookmark', bookmark);
    return c.json(result as Record<string, unknown>);
  });
}
const tables = {
  workspaces: 'workspaces',
  projects: 'projects',
  operations: 'commands',
  activity: 'audit_events',
} as const;
for (const kind of ['workspaces', 'projects', 'operations', 'activity'] as const) {
  query(`/${kind}/query`, `${kind}.query`, async (ctx, p) => {
    const table = tables[kind],
      limit = p.limit ?? 50,
      permission =
        kind === 'workspaces'
          ? workspacePermission('workspaces.id', ctx.envelope.account_id)
          : kind === 'projects'
            ? projectPermission('projects.id', ctx.envelope.account_id)
            : { predicate: 'account_id=?', values: [ctx.envelope.account_id] },
      conditions = [permission.predicate, 'id>?'],
      values = [...permission.values, p.cursor ?? ''];
    if (p.workspace_id) {
      if (kind === 'projects') {
        conditions.push('workspace_id=?');
        values.push(p.workspace_id);
      } else if (kind === 'workspaces') {
        conditions.push('id=?');
        values.push(p.workspace_id);
      } else throw new ContractError('payload.workspace_id', 'Workspace filtering is not supported on this query');
    }
    if (p.resource_id) {
      conditions.push(kind === 'projects' || kind === 'workspaces' ? 'id=?' : 'resource_id=?');
      values.push(p.resource_id);
    }
    if (p.operation_id) {
      if (kind !== 'operations') throw new ContractError('payload.operation_id');
      conditions.push('id=?');
      values.push(p.operation_id);
    }
    const columns =
      kind === 'operations'
        ? 'id AS operation_id,type,resource_id,resource_version,status,result,error_code,created_at,deadline_at'
        : kind === 'activity'
          ? 'id,actor,operation_id,event_type,resource_id,redacted_detail,created_at'
          : kind === 'projects'
            ? 'id,workspace_id,slug,kind,status,version,created_at'
            : `id,name,status,version,created_at,(SELECT handle FROM public_handles WHERE workspace_id=workspaces.id AND status='active') AS handle,(SELECT version FROM public_handles WHERE workspace_id=workspaces.id AND status='active') AS handle_version`;
    const statements = [
      ctx.db
        .prepare(`SELECT ${columns} FROM ${table} WHERE ${conditions.join(' AND ')} ORDER BY id LIMIT ?`)
        .bind(...values, limit + 1),
    ];
    if (p.operation_id)
      statements.push(
        ctx.db
          .prepare(
            'SELECT step,state,version,updated_at,receipt_ref FROM operation_steps WHERE command_id IN(SELECT id FROM commands WHERE id=? AND account_id=?) ORDER BY step',
          )
          .bind(p.operation_id, ctx.envelope.account_id),
      );
    const results = await executePrivateQuery<Record<string, unknown>>(ctx, statements),
      rows = results[0]!.results;
    if (p.operation_id && !rows.length) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Operation not found');
    const page = rows.slice(0, limit),
      last = page.at(-1);
    return {
      items: page,
      next_cursor: rows.length > limit ? String(last?.id ?? last?.operation_id) : null,
      ...(p.operation_id ? { steps: results[1]!.results } : {}),
      observed_at: Math.floor(Date.now() / 1000),
    };
  });
}
query('/handles/query', 'handles.query', async (ctx, p) => {
  if (p.workspace_id || p.resource_id || p.operation_id)
    throw new ContractError('payload', 'Handles use cursor and limit only');
  const permission = workspacePermission('h.workspace_id', ctx.envelope.account_id),
    limit = p.limit ?? 50;
  const result = await executePrivateQuery<Record<string, unknown>>(ctx, [
    ctx.db
      .prepare(
        `SELECT h.handle,h.kind,h.status,h.account_id,h.workspace_id,h.version FROM public_handles h WHERE h.handle>? AND (h.account_id=? OR h.reserved_by_account_id=? OR ${permission.predicate}) ORDER BY h.handle LIMIT ?`,
      )
      .bind(p.cursor ?? '', ctx.envelope.account_id, ctx.envelope.account_id, ...permission.values, limit + 1),
  ]);
  const rows = result[0]!.results,
    items = rows.slice(0, limit);
  return {
    items,
    next_cursor: rows.length > limit ? String(items.at(-1)!.handle) : null,
    observed_at: Math.floor(Date.now() / 1000),
  };
});
query('/identity/query', 'identity.query', async (ctx, p) => {
  if (Object.keys(p).length) throw new ContractError('payload', 'Identity query accepts an empty payload');
  const result = await executePrivateQuery(ctx, [
    ctx.db
      .prepare(
        "SELECT id,status,auth_version,(SELECT handle FROM public_handles WHERE account_id=accounts.id AND status='active') AS handle,(SELECT version FROM public_handles WHERE account_id=accounts.id AND status='active') AS handle_version FROM accounts WHERE id=?",
      )
      .bind(ctx.envelope.account_id),
    ctx.db
      .prepare(
        'SELECT id,public_key,role,status,created_at,revoked_at FROM account_keys WHERE account_id=? ORDER BY id',
      )
      .bind(ctx.envelope.account_id),
    ctx.db
      .prepare('SELECT recovery_public_key,created_at FROM recovery_policies WHERE account_id=? LIMIT 1')
      .bind(ctx.envelope.account_id),
    ctx.db
      .prepare(
        "SELECT id,state,requested_at,expires_at,admin_review_required,admin_reviewed_at FROM recovery_requests WHERE account_id=? AND state='pending' LIMIT 1",
      )
      .bind(ctx.envelope.account_id),
  ]);
  const policy = result[2]?.results[0] ?? null;
  const pending = result[3]?.results[0] ?? null;
  return {
    account: result[0]!.results[0],
    keys: result[1]!.results,
    recovery: {
      status: policy ? 'configured' : 'POLICY_UNCONFIGURED',
      policy,
      pending_request: pending,
    },
  };
});
query('/usage/query', 'usage.query', async (ctx, p) => {
  if (p.workspace_id || p.resource_id || p.operation_id) throw new ContractError('payload', 'Usage is account scoped');
  // Reference the account-owned row containing the composite (meter,window)
  // position. This keeps arbitrary UTF-8 meter/window values within the shared
  // 128-character opaque cursor grammar without truncation or delimiter ambiguity.
  if (p.cursor && !/^usage1_[1-9a-f][0-9a-f]{0,15}$/.test(p.cursor))
    throw new ContractError('payload.cursor', 'Invalid usage cursor');
  const anchor = p.cursor ? BigInt(`0x${p.cursor.slice(7)}`) : 0n;
  if (anchor > 9223372036854775807n) throw new ContractError('payload.cursor', 'Invalid usage cursor');
  const limit = p.limit ?? 50,
    account = ctx.envelope.account_id;
  const result = await executePrivateQuery<Record<string, unknown>>(ctx, [
    ctx.db
      .prepare('SELECT meter,window FROM meter_policies WHERE account_id=? AND rowid=?')
      .bind(account, String(anchor)),
    ctx.db
      .prepare(
        `SELECT CAST(p.rowid AS TEXT) AS cursor_position,p.meter,p.window,p.credit_kind,p.version AS policy_version,p.limit_amount,p.approved_at,u.used,u.reserved,u.version AS usage_version FROM meter_policies p LEFT JOIN usage_counters u ON u.account_id=p.account_id AND u.meter=p.meter AND u.window=p.window WHERE p.account_id=? AND (?=0 OR (p.meter,p.window)>(SELECT meter,window FROM meter_policies WHERE account_id=? AND rowid=?)) ORDER BY p.meter,p.window LIMIT ?`,
      )
      .bind(account, p.cursor ? 1 : 0, account, String(anchor), limit + 1),
    ctx.db.prepare('SELECT 1 FROM meter_policies WHERE account_id=? LIMIT 1').bind(account),
    ctx.db.prepare("SELECT * FROM entitlement_versions WHERE policy_version='free-v1' LIMIT 1").bind(),
    storageUsageStatement(ctx.db, account),
  ]);
  if (p.cursor && !result[0]!.results.length)
    throw new ContractError('payload.cursor', 'Usage cursor is no longer available');
  const rows = result[1]!.results,
    page = rows.slice(0, limit),
    last = page.at(-1);
  return {
    items: page.map(({ cursor_position, ...item }) => item),
    next_cursor: rows.length > limit ? `usage1_${BigInt(String(last!.cursor_position)).toString(16)}` : null,
    policy_status: result[2]!.results.length ? 'configured_records' : 'POLICY_UNCONFIGURED',
    storage: summarizeStorageUsage(account, result[4]!.results),
    observed_at: Math.floor(Date.now() / 1000),
  };
});
v2Router.notFound((c) =>
  c.json(
    {
      error: {
        code: 'RESOURCE_NOT_FOUND',
        message: 'Route not found',
        retryable: false,
        request_id: crypto.randomUUID(),
      },
    },
    404,
  ),
);
