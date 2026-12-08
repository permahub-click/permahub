import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { ContractError, opaqueId, type CommandResult } from '@permahub/shared/contracts/v2';
import { BuildError, buildPolicySchema, createBuildClient, hashJSON } from '@permahub/builds';
import type { Env } from '../../core';
import { attachProjectAuthority, projectPermission } from '../access/policy';
import {
  resourceAccount,
  authenticateRequest,
  authorizationGuard,
  ControlError,
  currentPrincipal,
  executePrivateQuery,
  sqlGuard,
  type ControlContext,
} from '../control-plane/commands';
import * as C from './contracts';
import {
  assertPipelineConfigured,
  cancelBuild,
  createBuild,
  createConfiguration,
  createSource,
  loadBuild,
} from './domain';
import type { BuildsPorts } from './ports';
import { consumeBuildLogRate } from '../products/quota';

export function createBuildsRouter(ports: BuildsPorts = {}) {
  const router = new Hono<{ Bindings: Env }>();
  router.use(
    '*',
    bodyLimit({
      maxSize: 1_000_000,
      onError: (c) =>
        c.json(
          {
            error: {
              code: 'PAYLOAD_TOO_LARGE',
              message: 'Request exceeds control-plane envelope limit',
              retryable: false,
              request_id: crypto.randomUUID(),
            },
          },
          413,
        ),
    }),
  );
  router.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (new URL(c.req.url).search) throw new ContractError('path', 'Query strings are not allowed on signed routes');
    await next();
  });
  router.onError((error, c) => {
    const request_id = crypto.randomUUID();
    if (error instanceof ContractError)
      return c.json(
        {
          error: {
            code: 'INVALID_ARGUMENT',
            message: error.message,
            retryable: false,
            request_id,
            field_errors: { [error.field]: error.message },
          },
        },
        400,
      );
    if (error instanceof SyntaxError)
      return c.json(
        { error: { code: 'INVALID_ARGUMENT', message: 'Malformed JSON', retryable: false, request_id } },
        400,
      );
    if (error instanceof ControlError)
      return c.json(
        { error: { code: error.code, message: error.message, retryable: error.retryable, request_id } },
        error.status as 400,
      );
    if (error instanceof BuildError) {
      const code = error.code === 'PROTOCOL_INVALID' ? 'INVALID_ARGUMENT' : error.code;
      const status = ['POLICY_UNCONFIGURED', 'DEPENDENCY_UNAVAILABLE'].includes(code)
        ? 503
        : ['INTEGRITY_MISMATCH', 'SOURCE_INVALID'].includes(code)
          ? 422
          : 400;
      return c.json(
        { error: { code, message: error.message, retryable: code === 'DEPENDENCY_UNAVAILABLE', request_id } },
        status as 400,
      );
    }
    console.error('Build request failure', request_id);
    return c.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal build error', retryable: false, request_id } },
      500,
    );
  });
  function command(path: string, action: string, handler: (ctx: ControlContext, id: string) => Promise<CommandResult>) {
    router.post(path, async (c) => {
      const ctx = await authenticateRequest(c.env, await c.req.json(), new URL(c.req.url).pathname, action);
      const id = c.req.param('id');
      if (id) opaqueId(id, 'path.id');
      const payload = ctx.envelope.payload as Record<string, unknown>;
      const projectId = id
        ? (
            await ctx.db
              .prepare('SELECT project_id FROM source_builds WHERE id=?')
              .bind(id)
              .first<{ project_id: string }>()
          )?.project_id
        : payload.project_id;
      if (typeof projectId !== 'string') throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Project not found');
      await attachProjectAuthority(ctx, projectId);
      const result = await handler(ctx, id ?? '');
      const bookmark = ctx.db.getBookmark();
      if (bookmark) c.header('X-D1-Bookmark', bookmark);
      return c.json(result, result.status === 'accepted' ? 202 : 201);
    });
  }
  command('/sources', 'sources.create', (ctx) => createSource(ctx));
  command('/build-configs', 'builds.configs.create', (ctx) => createConfiguration(ctx));
  command('/builds', 'builds.create', (ctx) => createBuild(ctx, ports));
  command('/builds/:id/cancel', 'builds.cancel', cancelBuild);

  for (const spec of [
    { path: '/sources/query', action: 'sources.query', table: 'build_source_snapshots' },
    { path: '/build-configs/query', action: 'builds.configs.query', table: 'build_configurations' },
    { path: '/builds/query', action: 'builds.query', table: 'source_builds' },
  ]) {
    router.post(spec.path, async (c) => {
      const ctx = await authenticateRequest(c.env, await c.req.json(), new URL(c.req.url).pathname, spec.action);
      const p = C.query(ctx.envelope.payload);
      const limit = p.limit ?? 50;
      let cursor = '';
      if (p.cursor) {
        try {
          cursor = atob(p.cursor);
          if (btoa(cursor) !== p.cursor) throw new Error();
          opaqueId(cursor);
        } catch {
          throw new ContractError('payload.cursor', 'Invalid list cursor');
        }
      }
      const permission = projectPermission(`${spec.table}.project_id`, ctx.envelope.account_id);
      const conditions = [permission.predicate, 'id>?'];
      const values = [...permission.values, cursor];
      if (p.project_id) {
        conditions.push('project_id=?');
        values.push(p.project_id);
      }
      if (p.resource_id) {
        conditions.push('id=?');
        values.push(p.resource_id);
      }
      const columns =
        spec.table === 'source_builds'
          ? 'id,account_id,project_id,source_snapshot_id,config_id,operation_id,request_sha256,policy_version,state,dispatch_state,cancel_requested,version,observation_sequence,observed_at,reason_code,image_json,provenance_json,provenance_sha256,verified_at,created_at,deadline_at'
          : '*';
      const results = await executePrivateQuery<Record<string, unknown>>(ctx, [
        ctx.db
          .prepare(`SELECT ${columns} FROM ${spec.table} WHERE ${conditions.join(' AND ')} ORDER BY id LIMIT ?`)
          .bind(...values, limit + 1),
      ]);
      const rows = results[0]!.results;
      const page = rows.slice(0, limit).map((row) => {
        const item = { ...row };
        for (const [column, key] of [
          ['config_json', 'config'],
          ['image_json', 'image'],
          ['provenance_json', 'provenance'],
        ] as const) {
          if (typeof item[column] === 'string') item[key] = JSON.parse(item[column] as string);
          else if (column in item) item[key] = null;
          delete item[column];
        }
        if ('cancel_requested' in item) item.cancel_requested = item.cancel_requested === 1;
        return item;
      });
      const bookmark = ctx.db.getBookmark();
      if (bookmark) c.header('X-D1-Bookmark', bookmark);
      return c.json({
        items: page,
        next_cursor: rows.length > limit ? btoa(String(page.at(-1)!.id)) : null,
        observed_at: Math.floor(Date.now() / 1000),
      });
    });
  }

  router.post('/builds/:id/logs/query', async (c) => {
    const ctx = await authenticateRequest(c.env, await c.req.json(), new URL(c.req.url).pathname, 'builds.logs.query');
    const buildId = opaqueId(c.req.param('id'), 'path.id');
    const p = C.logsQuery(ctx.envelope.payload);
    const projectId = (
      await ctx.db
        .prepare('SELECT project_id FROM source_builds WHERE id=?')
        .bind(buildId)
        .first<{ project_id: string }>()
    )?.project_id;
    if (!projectId) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Build not found');
    await attachProjectAuthority(ctx, projectId, 'read');
    const results = await executePrivateQuery<{ id: string }>(ctx, [
      ctx.db.prepare('SELECT id FROM source_builds WHERE id=? AND account_id=?').bind(buildId, resourceAccount(ctx)),
    ]);
    if (!results[0]!.results.length) throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Build not found');
    assertPipelineConfigured(ports.pipeline);
    const stored = await loadBuild(ctx.db, buildId, resourceAccount(ctx));
    const buildCreatedAt = Date.parse(stored.request.created_at);
    const maxRetentionAt = buildCreatedAt + 7 * 86400_000;
    if (Date.now() > maxRetentionAt)
      throw new ControlError('RESOURCE_NOT_FOUND', 404, 'Build logs expired (retention limit 7 days).');
    const policy = buildPolicySchema.parse(ports.pipeline.configuration.policy);
    if ((await hashJSON(policy)) !== stored.row.policy_sha256)
      throw new ControlError(
        'DEPENDENCY_UNAVAILABLE',
        503,
        'Historical build log policy/transport is not configured',
        true,
      );
    const logConfiguration = {
      ...ports.pipeline.configuration,
      policy: {
        ...policy,
        maxLogBytes: Math.min(policy.maxLogBytes, 1_048_576),
        maxLogBytesPerSecond: Math.min(policy.maxLogBytesPerSecond, 102_400),
        logRetentionMs: Math.min(policy.logRetentionMs, 7 * 86400_000),
      },
    };
    const page = await createBuildClient(logConfiguration).readBuildLog(stored.request, p.cursor);
    const pageBytes = page.chunks.reduce((total, chunk) => total + new TextEncoder().encode(chunk.text).length, 0);
    if (pageBytes > 1_048_576)
      throw new ControlError('QUOTA_EXCEEDED', 429, 'Free-v1 log stream byte limit exceeded (limit 1048576 bytes).');
    // Revocation/auth-version changes during a slow log read stop disclosure.
    const principal = await currentPrincipal(ctx.db, ctx.envelope);
    if (principal.auth_version !== ctx.authVersion)
      throw new ControlError('FORBIDDEN', 403, 'Authorization changed during log read');
    try {
      await ctx.db.batch(
        [authorizationGuard(ctx), ...(ctx.accessGuards ?? [])].map((guard) =>
          sqlGuard(ctx, crypto.randomUUID(), guard),
        ),
      );
    } catch {
      throw new ControlError('FORBIDDEN', 403, 'Authorization changed during log read');
    }
    if (!(await consumeBuildLogRate(ctx.db, ctx.envelope.account_id, buildId, pageBytes)))
      throw new ControlError('QUOTA_EXCEEDED', 429, 'Free-v1 log rate exceeded (limit 102400 bytes per second).');
    const bookmark = ctx.db.getBookmark();
    if (bookmark) c.header('X-D1-Bookmark', bookmark);
    return c.json({
      ...page,
      retention_until: new Date(Math.min(Date.parse(page.retention_until), maxRetentionAt)).toISOString(),
    });
  });
  return router;
}
export const buildsRouter = createBuildsRouter();
