import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { ContractError, opaqueId, type CommandResult } from '@permahub/shared/contracts/v2';
import type { Env } from '../../core';
import { authorizeProductCommand, resourcePermission, projectPermission } from '../access/policy';
import { authenticateRequest, ControlError, executePrivateQuery, type ControlContext } from '../control-plane/commands';
import * as D from './domain';
import * as C from './contracts';
import { repositoryAliasColumns, repositoryCloneUrls, type CloneMetadata } from '../control-plane/handles';

interface QuerySpec {
  path: string;
  action: string;
  from: string;
  columns: string;
  id: string;
  parent: string;
  project: string;
  kind?: string;
}
const queries: QuerySpec[] = [
  ...[
    { path: '/bucket/query', action: 'bucket.query', kind: 'bucket' },
    { path: '/sites/query', action: 'sites.query', kind: 'site' },
    { path: '/services/query', action: 'services.query', kind: 'service' },
    { path: '/appforge/apps/query', action: 'appforge.apps.query', kind: 'forge_app' },
  ].map((s) => ({
    ...s,
    from:
      s.kind === 'bucket'
        ? 'product_resources t JOIN projects p ON p.id=t.project_id JOIN bucket_access ba ON ba.bucket_id=t.id LEFT JOIN bucket_git bg ON bg.bucket_id=t.id'
        : 'product_resources t',
    columns:
      't.*,a.generation_id AS active_generation_id,a.version AS active_generation_version,a.activation_evidence_ref' +
      (s.kind === 'bucket'
        ? `,bg.name AS git_name,bg.visibility,bg.default_branch,(SELECT owner FROM legacy_owners WHERE account_id=t.account_id) AS legacy_owner,${repositoryAliasColumns.replaceAll('r.name', 't.name')}`
        : ''),
    id: 't.id',
    parent: 't.id',
    project: 't.project_id',
  })),
  {
    path: '/bucket/git/query',
    action: 'bucket.git.query',
    from: 'bucket_git t JOIN product_resources r ON r.id=t.bucket_id JOIN projects p ON p.id=r.project_id JOIN bucket_access ba ON ba.bucket_id=r.id',
    columns: `t.*,(SELECT owner FROM legacy_owners WHERE account_id=t.account_id) AS legacy_owner,'bucket-acl' AS visibility_enforcement,${repositoryAliasColumns}`,
    id: 't.id',
    parent: 't.bucket_id',
    project: 'r.project_id',
  },
  {
    path: '/generations/query',
    action: 'generations.query',
    from: 'product_generations t JOIN product_resources r ON r.id=t.resource_id LEFT JOIN product_readback_evidence e ON e.id=t.evidence_ref',
    columns: `t.*,e.verification_scope,e.receipt_verification,e.gateway AS verification_gateway,a.generation_id=t.id AS is_active,(SELECT json_group_array(json_object('path',c.path,'locator',c.locator,'sha256',c.content_sha256,'size',c.size)) FROM product_generation_contents c WHERE c.generation_id=t.id) AS contents_json`,
    id: 't.id',
    parent: 't.resource_id',
    project: 'r.project_id',
  },
  {
    path: '/evidence/query',
    action: 'evidence.query',
    from: 'product_readback_evidence t JOIN product_generations g ON g.id=t.generation_id JOIN product_resources r ON r.id=g.resource_id',
    columns: 't.*',
    id: 't.id',
    parent: 'g.resource_id',
    project: 'r.project_id',
  },
  {
    path: '/workloads/observations/query',
    action: 'workloads.observations.query',
    from: 'product_observation_evidence t JOIN product_workloads w ON w.id=t.workload_id JOIN product_resources r ON r.id=w.service_id',
    columns: 't.*',
    id: 't.id',
    parent: 't.workload_id',
    project: 'r.project_id',
  },
  {
    path: '/sites/releases/query',
    action: 'sites.releases.query',
    from: 'site_releases t JOIN product_resources r ON r.id=t.site_id LEFT JOIN site_release_active_generations a ON a.release_id=t.id JOIN product_generations g ON g.id=COALESCE(a.generation_id,t.generation_id) AND g.resource_id=t.site_id AND g.account_id=t.account_id',
    columns:
      't.*,g.id AS active_generation_id,COALESCE(a.version,0) AS active_generation_version,g.state AS generation_state,g.verified_at,g.evidence_ref,g.prepare_due_at,g.cycle_due_at',
    id: 't.id',
    parent: 't.site_id',
    project: 'r.project_id',
  },
  {
    path: '/sites/channels/query',
    action: 'sites.channels.query',
    from: 'site_channels t JOIN product_resources r ON r.id=t.site_id',
    columns: "t.*,t.site_id||':'||t.branch AS id",
    id: "t.site_id||':'||t.branch",
    parent: 't.site_id',
    project: 'r.project_id',
  },
  {
    path: '/sites/history/query',
    action: 'sites.history.query',
    from: 'site_activation_history t JOIN product_resources r ON r.id=t.site_id',
    columns: 't.*',
    id: 't.id',
    parent: 't.site_id',
    project: 'r.project_id',
  },
  {
    path: '/services/releases/query',
    action: 'services.releases.query',
    from: 'service_releases t JOIN product_resources r ON r.id=t.service_id',
    columns: 't.*',
    id: 't.id',
    parent: 't.service_id',
    project: 'r.project_id',
  },
  {
    path: '/workloads/query',
    action: 'workloads.query',
    from: 'product_workloads t JOIN product_resources r ON r.id=t.service_id LEFT JOIN product_workload_observations o ON o.workload_id=t.id',
    columns:
      "t.*,o.observed_generation,o.chain_state,o.lease_state,o.runtime_state,o.deployment_id,o.provider_id,o.lease_id,o.endpoint,o.endpoint_reachable,o.observed_at,o.evidence_ref,CASE WHEN o.workload_id IS NULL THEN 'unknown' WHEN o.observed_generation<>t.desired_generation THEN 'previous-generation' ELSE 'current-generation' END AS observation_status",
    id: 't.id',
    parent: 't.id',
    project: 'r.project_id',
  },
  {
    path: '/appforge/drafts/query',
    action: 'appforge.drafts.query',
    from: 'forge_drafts t JOIN product_resources r ON r.id=t.app_id',
    columns: 't.*,t.app_id AS id',
    id: 't.app_id',
    parent: 't.app_id',
    project: 'r.project_id',
  },
  {
    path: '/appforge/releases/query',
    action: 'appforge.releases.query',
    from: 'forge_releases t JOIN product_resources r ON r.id=t.app_id LEFT JOIN forge_verifications v ON v.release_id=t.id',
    columns:
      "t.*,1 AS version,'structure-valid' AS manifest_state,v.scope AS verification_scope,v.verified_at,v.evidence_ref",
    id: 't.id',
    parent: 't.app_id',
    project: 'r.project_id',
  },
  {
    path: '/appforge/links/query',
    action: 'appforge.links.query',
    from: 'forge_deployment_links t JOIN forge_releases f ON f.id=t.release_id JOIN product_resources r ON r.id=f.app_id JOIN product_workloads w ON w.id=t.workload_id',
    columns: 't.*,w.desired_state,w.desired_generation,w.desired_release_id,w.version AS workload_version',
    id: 't.id',
    parent: 't.release_id',
    project: 'r.project_id',
  },
];

export type ProductPortsFactory = (env: Env) => D.ProductPorts;
export function createProductsRouter(source: D.ProductPorts | ProductPortsFactory = {}) {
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
    console.error('Product command failure', request_id);
    return c.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal product error', retryable: false, request_id } },
      500,
    );
  });
  function command(
    path: string,
    action: string,
    handler: (
      ctx: ControlContext,
      id: string,
      ports: D.ProductPorts,
      binding: string | undefined,
      env: Env,
      releaseId: string | undefined,
    ) => Promise<CommandResult>,
  ) {
    router.post(path, async (c) => {
      const ctx = await authenticateRequest(c.env, await c.req.json(), new URL(c.req.url).pathname, action);
      const id = c.req.param('id');
      if (id) opaqueId(id, 'path.id');
      if (!id) C.createResource(ctx.envelope.payload);
      await authorizeProductCommand(ctx, id ?? '');
      const ports = typeof source === 'function' ? source(c.env) : source;
      const result = await handler(ctx, id ?? '', ports, c.req.param('binding'), c.env, c.req.param('releaseId'));
      const bookmark = ctx.db.getBookmark();
      if (bookmark) c.header('X-D1-Bookmark', bookmark);
      return c.json(result, result.status === 'accepted' ? 202 : 201);
    });
  }
  command('/bucket', 'bucket.create', (ctx) => D.createProduct(ctx, 'bucket'));
  command('/sites', 'sites.create', (ctx) => D.createProduct(ctx, 'site'));
  command('/services', 'services.create', (ctx) => D.createProduct(ctx, 'service'));
  command('/appforge/apps', 'appforge.apps.create', (ctx) => D.createProduct(ctx, 'forge_app'));
  command('/bucket/:id/git/configure', 'bucket.git.configure', D.configureBucketGit);
  command('/bucket/:id/generations', 'bucket.generations.create', (ctx, id) => D.createGeneration(ctx, id, 'bucket'));
  command('/sites/:id/generations', 'sites.generations.create', (ctx, id) => D.createGeneration(ctx, id, 'site'));
  command('/appforge/apps/:id/generations', 'appforge.generations.create', (ctx, id) =>
    D.createGeneration(ctx, id, 'forge_app'),
  );
  command('/generations/:id/verify', 'generations.verify', (ctx, id, ports) => D.verifyGeneration(ctx, id, ports));
  command('/bucket/:id/activate', 'bucket.activate', (ctx, id, ports) => D.activateBucket(ctx, id, ports));
  command('/sites/:id/releases', 'sites.releases.create', D.createSiteRelease);
  command('/sites/:id/releases/:releaseId/renew', 'sites.renew', (ctx, id, _ports, _binding, _env, releaseId) => {
    opaqueId(releaseId, 'path.releaseId');
    const payload = ctx.envelope.payload as Record<string, unknown>;
    return D.renewSiteGeneration(ctx, releaseId!, opaqueId(payload.new_generation_id, 'payload.new_generation_id'), id);
  });
  command('/sites/:id/bindings', 'sites.bindings.create', (ctx, id, _ports, _binding, env) =>
    D.createSiteBinding(ctx, id, env),
  );
  command('/sites/:id/bindings/:binding/unbind', 'sites.bindings.unbind', (ctx, id, _ports, binding) =>
    D.unbindSiteBinding(ctx, id, binding ?? ''),
  );
  command('/sites/:id/activate', 'sites.activate', (ctx, id, ports) => D.activateSite(ctx, id, false, ports));
  command('/sites/:id/rollback', 'sites.rollback', (ctx, id, ports) => D.activateSite(ctx, id, true, ports));
  command('/services/:id/releases', 'services.releases.create', D.createServiceRelease);
  command('/services/:id/workloads', 'workloads.create', (ctx, id, ports) => D.createWorkload(ctx, id, false, ports));
  command('/services/:id/preview', 'services.preview', (ctx, id, ports) => D.createWorkload(ctx, id, true, ports));
  command('/workloads/:id/update', 'workloads.update', (ctx, id, ports) => D.updateWorkload(ctx, id, false, ports));
  command('/workloads/:id/renew', 'workloads.renew', (ctx, id, ports) => D.updateWorkload(ctx, id, true, ports));
  command('/workloads/:id/stop', 'workloads.stop', D.stopWorkload);
  command('/appforge/apps/:id/drafts', 'appforge.drafts.save', D.saveDraft);
  command('/appforge/apps/:id/releases', 'appforge.releases.create', D.publishForgeRelease);
  command('/appforge/releases/:id/verify', 'appforge.releases.verify', (ctx, id, ports) =>
    D.verifyForge(ctx, id, ports),
  );
  command('/appforge/releases/:id/deploy-preview', 'appforge.preview.deploy', (ctx, id, ports) =>
    D.deployForgePreview(ctx, id, ports),
  );
  command('/bucket/:id/renew', 'bucket.renew', (ctx, id) => D.unavailableStorageCommand(ctx, id, 'bucket'));
  command('/sites/:id/renew', 'sites.renew', (ctx, id) => D.unavailableStorageCommand(ctx, id, 'site'));
  command('/appforge/releases/:id/backup', 'appforge.backup', (ctx, id, ports) => D.backupForge(ctx, id, ports));
  for (const q of queries)
    router.post(q.path, async (c) => {
      const ctx = await authenticateRequest(c.env, await c.req.json(), new URL(c.req.url).pathname, q.action),
        p = C.query(ctx.envelope.payload),
        limit = p.limit ?? 50;
      let cursor = '';
      if (p.cursor) {
        try {
          cursor = atob(p.cursor);
        } catch {
          throw new ContractError('payload.cursor');
        }
      }
      const permission = resourcePermission(q.kind ? 't.id' : 'r.id', ctx.envelope.account_id);
      const clauses = [permission.predicate, `(${q.id})>?`],
        values = [...permission.values, cursor];
      if (q.kind) {
        clauses.push('t.kind=?');
        values.push(q.kind);
      }
      if (p.project_id) {
        clauses.push(`${q.project}=?`);
        values.push(p.project_id);
      }
      if (p.resource_id) {
        clauses.push(`${q.parent}=?`);
        values.push(p.resource_id);
      }
      let from = q.from;
      if (q.kind) from += ' LEFT JOIN product_active_generations a ON a.resource_id=t.id';
      else if (q.path === '/generations/query')
        from += ' LEFT JOIN product_active_generations a ON a.resource_id=t.resource_id';
      const result = await executePrivateQuery<Record<string, unknown>>(ctx, [
        ctx.db
          .prepare(
            `SELECT ${q.columns}${q.kind === 'bucket' ? ", (SELECT scope FROM bucket_access WHERE bucket_id=t.id) AS scope, (SELECT workspace_id FROM bucket_access WHERE bucket_id=t.id) AS workspace_id, (SELECT am.role FROM access_members am JOIN bucket_access ba ON ba.bucket_id=t.id WHERE am.account_id=? AND am.removed_at IS NULL AND ((ba.scope='standalone' AND am.scope='bucket' AND am.resource_id=t.id) OR (ba.scope='workspace' AND am.scope='workspace' AND am.resource_id=ba.workspace_id)) LIMIT 1) AS role" : ''} FROM ${from} WHERE ${clauses.join(' AND ')} ORDER BY (${q.id}) LIMIT ?`,
          )
          .bind(...(q.kind === 'bucket' ? [ctx.envelope.account_id] : []), ...values, limit + 1),
      ]);
      const rows = result[0]!.results,
        items = rows.slice(0, limit).map((row) => {
          const item = { ...row };
          for (const [column, key] of [
            ['metadata_json', 'metadata'],
            ['manifest_json', 'manifest'],
            ['spec_json', 'spec'],
            ['contents_json', 'contents'],
            ['summary_json', 'summary'],
            ['payload_json', 'observation'],
          ])
            if (typeof item[column!] === 'string') {
              item[key!] = JSON.parse(item[column!] as string);
              delete item[column!];
            }
          if (q.path === '/bucket/git/query' || q.kind === 'bucket')
            Object.assign(item, repositoryCloneUrls(item as unknown as CloneMetadata));
          if (q.path === '/workloads/query') {
            item.observed_state_known = item.observed_at !== null;
            item.observation_age_seconds =
              typeof item.observed_at === 'number'
                ? Math.max(0, Math.floor(Date.now() / 1000) - item.observed_at)
                : null;
          }
          return item;
        });
      const bookmark = ctx.db.getBookmark();
      if (bookmark) c.header('X-D1-Bookmark', bookmark);
      return c.json({
        items,
        next_cursor: rows.length > limit ? btoa(String(items.at(-1)!.id)) : null,
        observed_at: Math.floor(Date.now() / 1000),
      });
    });
  // No catch-all: parent control-plane routes and v1 compatibility remain reachable.
  return router;
}
export const productsRouter = createProductsRouter();
