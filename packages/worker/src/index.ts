import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { verifyEnvelope, OWNER_RE, NAME_RE, SHA1_RE, base64url, parseTree, decoder, normalizeDomain, type Envelope } from '@permahub/shared';
import { assertLegacyOwnerAuthorized } from './modules/control-plane/identity';
import { assertLegacyRepositoryWrite } from './modules/git-push/authority';
import { expireGitPushes } from './modules/git-push/admission';
import { gitPushRouter } from './modules/git-push/router';
import { catalog, repoStub, rpc, object, objectOwner, accountForLegacyOwner, pathManifest, storedContent, repoAsset, verifyObject, HttpError, QuotaExceededError, requireValue, type Env } from './core';
import { dnsQuery, domainLabel, resolveCloudDomain } from './dns';
import { v2Router } from './modules/control-plane/router';
import { accountAuthRouter } from './modules/account-auth';
import { accessRouter } from './modules/access/router';
import { bucketDataRouter, GitReadBudget, requirePublicGitObject } from './modules/access/legacy-read';
import { cleanupAccountAuth } from './modules/account-auth/service';
import { legacyBucketPolicy, liveResourcePredicate } from './modules/access/policy';
import { createProductsRouter } from './modules/products';
import { createRuntimeProductPorts } from './modules/products/runtime';
import { createRuntimeStorageRenewalPort } from './modules/products/renewal-port';
import { ContractError } from '@permahub/shared/contracts/v2';
import { ControlError } from './modules/control-plane/commands';
import { resolvePublicGitAlias } from './modules/control-plane/handles';
import { backlog, observePage, reportScheduled } from './modules/control-plane/scheduler';
import { resolveActiveGeneration, resolveSiteByHost } from './modules/products/serving';
import { readPublishedSiteAsset } from './modules/products/site-assets';
import { consumeEgress } from './modules/products/quota';
import { buildsRouter } from './modules/builds';
import { cleanupOrphanResources, dispatchOutboxEvents, dispatchPendingBuilds, pollExpiredWorkloads, scheduleRenewals, type ConsumerEnv } from './modules/control-plane/consumers';
export { RepoCoordinator, ObjectCoordinator } from './coordinators';
const app = new Hono<{ Bindings: Env }>();
export async function rewriteGatewayHtml(content: Uint8Array, fqdn: string): Promise<Uint8Array> {
  const prefix = `/api/v1/flashns/resolve/${fqdn}/`;
  const rewritten = new HTMLRewriter()
  .on('head', { element(head) { head.prepend(`<base href="${prefix}">`, { html: true }); } })
  .on('[href], [src]', { element(element) {
    for (const attribute of ['href', 'src']) {
      const value = element.getAttribute(attribute);
      if (value?.startsWith('/') && !value.startsWith('//')) element.setAttribute(attribute, prefix + value.slice(1));
    }
  } })
  .transform(new Response(content, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
  return new Uint8Array(await rewritten.arrayBuffer());
}
app.use('*', (c, next) => {
  const path = new URL(c.req.url).pathname;
  // Account auth owns its exact-origin, credentialed CORS, including preflight.
  if (path === '/api/auth' || path.startsWith('/api/auth/')) return next();
  return cors({
    origin: '*',
    allowMethods: ['GET', 'HEAD', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'X-D1-Bookmark'],
    exposeHeaders: ['X-D1-Bookmark'],
    maxAge: 86400,
  })(c, next);
});
app.use('*', bodyLimit({ maxSize: 1_000_000, onError: c => c.json({ error: 'Request body exceeds 1 MB' }, 413) }));
app.onError((e, c) => { if (!(e instanceof HttpError)) console.error(e); if (e instanceof QuotaExceededError) return c.json({ error: { code: e.code, message: e.message, scope: e.scope, limit: e.limit } }, 429); return c.json({ error: e instanceof HttpError || e instanceof SyntaxError ? e.message : 'Internal server error' }, (e instanceof HttpError ? e.status : e instanceof SyntaxError ? 400 : 500) as 400); });
app.route('/api/auth', accountAuthRouter);
async function chargeContentEgress(c: { req: { method: string }; env: Env }, owner: string | null, response: Response): Promise<void> {
  if (c.req.method !== 'GET' || response.status === 304) return;
  if (!c.env.CONTROL_DB) throw new HttpError(503, 'Egress quota accounting is not configured');
  const db = c.env.CONTROL_DB.withSession('first-primary');
  const accountId = owner ? await accountForLegacyOwner(db, owner) : null;
  const header = response.headers.get('Content-Length');
  const declared = header === null ? Number.NaN : Number(header);
  const bytes = Number.isSafeInteger(declared) && declared >= 0 ? declared : (await response.clone().arrayBuffer()).byteLength;
  const charge = await consumeEgress(db, accountId, bytes);
  if (!charge.allowed) throw new QuotaExceededError(charge.scope, charge.limit);
}
app.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  const forwardedHost = url.hostname === 'api.permahub.click' ? c.req.header('X-Permahub-Host') : undefined;
  const gateway = forwardedHost === undefined ? /^\/api\/v1\/flashns\/resolve\/([^/]+)(\/.*)?$/.exec(url.pathname) : null;
  let label: string | null;
  if (forwardedHost !== undefined) {
    try { label = normalizeDomain(forwardedHost.trim()); } catch { throw new HttpError(400, 'Invalid X-Permahub-Host domain'); }
  } else {
    label = domainLabel(gateway ? decodeURIComponent(gateway[1]!) : c.req.header('Host')?.split(':')[0] ?? url.hostname);
  }
  const rootHost = label === 'permahub.click' || label === 'www.permahub.click';
  if (!label || (forwardedHost === undefined && !gateway && label === 'api.permahub.click')) return next();
  const siteRoute = await resolveSiteByHost(c.env, label);
  if (siteRoute) {
    const generation = await resolveActiveGeneration(
      c.env,
      siteRoute.site_id,
      siteRoute.account_id,
      siteRoute.active_release_id,
    );
    if (generation) {
      requireValue(['GET', 'HEAD'].includes(c.req.method), 'Static hosting only accepts GET and HEAD', 405);
      if (gateway && !gateway[2]) return c.redirect(`${url.pathname}/${url.search}`, 302);
      let path: string;
      try {
        path = decodeURIComponent(gateway ? gateway[2]! : url.pathname).replace(/^\//, '');
      } catch {
        throw new HttpError(400, 'Invalid URL encoding');
      }
      requireValue(
        !/[\x00-\x1f\\]/.test(path) && !path.split('/').some((p) => p === '..' || p === '.'),
                   'Invalid asset path',
      );
      if (!path || path.endsWith('/')) path += 'index.html';
      let asset = generation.assets.find((item) => item.path === path);
      if (!asset) {
        path = 'index.html';
        asset = generation.assets.find((item) => item.path === path);
      }
      requireValue(asset, 'Site generation has no matching asset or index.html', 404);
      const etag = '"' + asset.locator + '"';
if (c.req.header('If-None-Match') === etag)
  return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'public, max-age=0, s-maxage=31536000' } });
      const chargeEgress = async () => {
        if (!c.env.CONTROL_DB) throw new HttpError(503, 'Egress quota accounting is not configured');
        const charge = await consumeEgress(c.env.CONTROL_DB.withSession('first-primary'), siteRoute.account_id, asset.size);
        if (!charge.allowed) throw new QuotaExceededError(charge.scope, charge.limit);
      };

        const cacheURL = new URL(c.req.url);
        cacheURL.pathname = `/__immutable/${gateway ? `gateway-v2/${label}/` : ''}site-v3/${asset.locator}/${asset.sha256}/${encodeURIComponent(path)}`;
        cacheURL.search = '';
        const cacheKey = new Request(cacheURL, { method: 'GET' });
        const cache = caches.default;
        const hit = await cache.match(cacheKey);
        if (hit) {
          if (c.req.method === 'GET') await chargeEgress();
          return c.req.method === 'HEAD' ? new Response(null, hit) : hit;
        }

        if (!c.env.IRYS_DEVNET_GATEWAY) throw new HttpError(503, 'Verified native Devnet gateway is not configured');
        const rawSiteContent = await readPublishedSiteAsset(c.env.IRYS_DEVNET_GATEWAY, asset).catch(() => {
          throw new HttpError(502, 'Site asset unavailable or failed integrity verification');
        });
        if (c.req.method === 'GET') await chargeEgress();
        const ext = path.split('.').pop()?.toLowerCase() ?? '';
        const content = gateway && ext === 'html' ? await rewriteGatewayHtml(rawSiteContent, label) : rawSiteContent;
      const types: Record<string, string> = {
        html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
        js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
        json: 'application/json', txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml',
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
        ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', wasm: 'application/wasm',
        pdf: 'application/pdf', xml: 'application/xml', avif: 'image/avif', mp4: 'video/mp4',
      };
      const response = new Response(content, {
        headers: {
          'Content-Type': types[ext] ?? 'application/octet-stream',
          'Content-Length': String(content.length),
                                    'Cache-Control': 'public, max-age=0, s-maxage=31536000',
                                    ETag: `"${asset.locator}"`,
                                    'X-Content-Type-Options': 'nosniff',
                                    'Referrer-Policy': 'strict-origin-when-cross-origin',
        },
      });
      if (gateway) response.headers.set('Content-Security-Policy', "sandbox allow-scripts; worker-src 'none'");
      c.executionCtx.waitUntil(cache.put(cacheKey, response.clone()));
      if (c.req.header('If-None-Match') === `"${asset.locator}"`)
        return new Response(null, { status: 304, headers: response.headers });
        return c.req.method === 'HEAD' ? new Response(null, response) : response;
    }
  }
  let domain = await resolveCloudDomain(c.env, label);
  if (!domain && label === 'www.permahub.click') {
    label = 'permahub.click';
    domain = await resolveCloudDomain(c.env, label);
  }
  if (!domain && forwardedHost === undefined && !gateway && (rootHost || !label.endsWith('.permahub.click'))) return next();
  if (domain && domain.expires_at !== null && domain.expires_at <= Math.floor(Date.now() / 1000)) {
    const headers = { 'Cache-Control': 'no-store' };
    if (c.req.header('Accept')?.includes('text/html')) return c.html('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>410 Gone</title></head><body><main><h1>410 Gone</h1><p>FlashNS Domain Expired</p></main></body></html>', 410, headers);
    return c.json({ error: '410 Gone - FlashNS Domain Expired' }, 410, headers);
  }
  requireValue(domain, 'Domain not found', 404);
  if (domain.repo) await requirePublicBucket(c.env, domain.owner, domain.repo);
  requireValue(['GET', 'HEAD'].includes(c.req.method), 'Static hosting only accepts GET and HEAD', 405);
  if (gateway && !gateway[2]) return c.redirect(`${url.pathname}/${url.search}`, 302);
  let path: string;
  try { path = decodeURIComponent(gateway ? gateway[2]! : url.pathname).replace(/^\//, ''); } catch { throw new HttpError(400, 'Invalid URL encoding'); }
  requireValue(!/[\x00-\x1f\\]/.test(path) && !path.split('/').some(p => p === '..' || p === '.'), 'Invalid asset path');
  if (!path || path.endsWith('/')) path += 'index.html';
  let id: string, chunked: boolean, data: Uint8Array | undefined;
  if (domain.manifest_tx_id) {
    const m = await pathManifest(domain.manifest_tx_id);
    const item = Object.hasOwn(m.paths, path) ? m.paths[path]! : m.paths[m.index.path]!;
    if (!Object.hasOwn(m.paths, path)) path = m.index.path;
    id = item.id; chunked = item.chunked;
  } else {
    const mapping = await repoAsset(c.env, domain.owner, domain.repo!, domain.branch!, path) ?? await repoAsset(c.env, domain.owner, domain.repo!, domain.branch!, 'index.html');
    requireValue(mapping, 'Repository preview has no index.html or matching asset', 404);
    id = mapping.tx_id; chunked = mapping.chunked; data = await verifyObject(mapping, c.env);
  }
  const cacheURL = new URL(c.req.url); cacheURL.pathname = `/__immutable/${gateway ? `gateway-html-v1/${label}/` : ''}${id}/${encodeURIComponent(path)}`; cacheURL.search = '';
  const cacheKey = new Request(cacheURL, { method: 'GET' });
  const cache = caches.default, hit = await cache.match(cacheKey);
  if (hit) { const response = c.req.method === 'HEAD' ? new Response(null, hit) : hit; await chargeContentEgress(c, domain.owner, response); return response; }
  const rawContent = data ?? await storedContent(id, chunked, c.env);
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const content = gateway && ext === 'html' ? await rewriteGatewayHtml(rawContent, label) : rawContent;
  const types: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json', txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', wasm: 'application/wasm', pdf: 'application/pdf', xml: 'application/xml', avif: 'image/avif', mp4: 'video/mp4' };
  const response = new Response(content, { headers: { 'Content-Type': types[ext] ?? 'application/octet-stream', 'Content-Length': String(content.length), 'Cache-Control': 'public, max-age=0, s-maxage=31536000', ETag: `"${id}"`, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' } });
  if (gateway) response.headers.set('Content-Security-Policy', "sandbox allow-scripts; worker-src 'none'");
  c.executionCtx.waitUntil(cache.put(cacheKey, response.clone()));
  if (c.req.header('If-None-Match') === `"${id}"`) return new Response(null, { status: 304, headers: response.headers });
  const served = c.req.method === 'HEAD' ? new Response(null, response) : response;
  await chargeContentEgress(c, domain.owner, served);
  return served;
});
app.route('/api/v2', gitPushRouter);
app.route('/api/v2', bucketDataRouter);
app.route('/api/v2', accessRouter);
app.route('/api/v2', createProductsRouter(createRuntimeProductPorts));
app.route('/api/v2', buildsRouter);
app.route('/api/v2', v2Router);
function owner(value: string): string { requireValue(OWNER_RE.test(value), 'Invalid owner identity'); return value; }
function repo(value: string): string { requireValue(NAME_RE.test(value), 'Invalid repository name'); return value; }
async function requirePublicBucket(env: Env, identity: string, repository?: string): Promise<void> {
  requireValue(!(await legacyBucketPolicy(env, identity, repository)).restricted, 'Repository requires authenticated bucket access', 404);
}
async function requirePublicObjects(env: Env, shas: string[], request: Request) {
  const budget = new GitReadBudget();
  const unique = [...new Set(shas)];
  if (env.GIT_READ_LIMITER) {
    const key = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    if (!(await env.GIT_READ_LIMITER.limit({ key })).success) throw new HttpError(429, 'Git read rate exceeded');
  }
  try {
    for (const sha of unique) await requirePublicGitObject(env, sha, budget);
  } catch (error) {
    if (error instanceof ControlError) throw new HttpError(error.status, error.message);
    throw error;
  }
  return unique;
}
app.get('/', c => c.json({ service: 'Permahub', version: 1 }));
app.get('/api/v1/git/resolve/*', async c => {
  c.header('Cache-Control', 'no-store');
  try {
    const url = new URL(c.req.url);
    if (url.search) throw new ContractError('url', 'Query strings are not allowed on repository aliases');
    const path = url.pathname.slice('/api/v1/git/resolve/'.length);
    return c.json(await resolvePublicGitAlias(c.env, `permahub://${path}`));
  } catch (error) {
    if (error instanceof ContractError) throw new HttpError(400, error.message);
    if (error instanceof ControlError) throw new HttpError(error.status, error.message);
    throw error;
  }
});
app.get('/api/v1/bucket/:owner/repos', async c => {
  const identity = owner(c.req.param('owner'));
  await requirePublicBucket(c.env, identity);
  return c.json(await rpc(catalog(c.env), '/repos', { owner: identity }));
});
app.get('/api/v1/bucket/:owner/:repo/refs', async c => {
  const o = owner(c.req.param('owner')), r = repo(c.req.param('repo')), key = `refs:${o}/${r}`;
  const policy = await legacyBucketPolicy(c.env, o, r);
  requireValue(!policy.restricted, 'Repository requires authenticated bucket access', 404);
  if (policy.defaultBranch) {
    const snapshot = await rpc(repoStub(c.env, o, r), '/refs');
    return c.json({ ...snapshot, head: 'refs/heads/' + policy.defaultBranch }, 200, { 'Cache-Control': 'no-store' });
  }
  let refs = await c.env.PERMAHUB_KV.get(key, 'json');
  if (!refs) { refs = await rpc(repoStub(c.env, o, r), '/refs'); c.executionCtx.waitUntil(c.env.PERMAHUB_KV.put(key, JSON.stringify(refs))); }
  return c.json(refs);
});
app.post('/api/v1/bucket/:owner/:repo/refs', async c => {
  const o = owner(c.req.param('owner')), r = repo(c.req.param('repo')), e = await c.req.json<Envelope>();
  requireValue(e.owner === o && e.target === `/api/v1/bucket/${o}/${r}/refs`, 'Envelope owner or target mismatch', 403);
  try { await verifyEnvelope(e,'refs',e.target); } catch { throw new HttpError(401,'Invalid or expired request signature'); }
  try { await assertLegacyOwnerAuthorized(c.env,o); await assertLegacyRepositoryWrite(c.env,o,r); } catch(error) { throw new HttpError((error as {status:number}).status ?? 503,(error as Error).message); }
  await requirePublicBucket(c.env, o, r);
  const operation_id=(e.payload as {operation_id?:string}).operation_id??e.nonce;
  requireValue(typeof operation_id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(operation_id),'Invalid operation ID');
  const refCommand={owner:o,repo:r,payload:e.payload,operation_id};
  const receipt=await rpc(repoStub(c.env,o,r),'/receipt',refCommand);
  if(receipt)return c.json(receipt);
  await rpc(catalog(c.env), '/authorize', e);
  return c.json(await rpc(repoStub(c.env, o, r), '/update', refCommand));
});
app.post('/api/v1/bucket/objects/lookup', async c => {
  const payload = await c.req.json<{ shas: string[] }>();
  requireValue(Array.isArray(payload.shas) && payload.shas.length <= 256 && payload.shas.every(sha => typeof sha === 'string' && SHA1_RE.test(sha)), 'Expected at most 256 Git hashes');
  const shas = await requirePublicObjects(c.env, payload.shas, c.req.raw);
  return c.json(await rpc(catalog(c.env), '/lookup', { shas }));
});
app.post('/api/v1/bucket/objects/register', async c => {
  const envelope = await c.req.json<Envelope>();
  try { await verifyEnvelope(envelope, 'objects.register', '/api/v1/bucket/objects/register'); } catch { throw new HttpError(401, 'Invalid or expired request signature'); }
  await requirePublicBucket(c.env, envelope.owner);
  return c.json(await rpc(catalog(c.env), '/register', envelope));
});
app.get('/api/v1/bucket/objects/:sha', async c => {
  const sha = c.req.param('sha'); requireValue(SHA1_RE.test(sha), 'Invalid Git object ID');
  await requirePublicObjects(c.env, [sha], c.req.raw);
  const result = await object(c.env, sha);
  const uploader = await objectOwner(c.env, sha);
  if (c.req.query('format') === 'json') {
    const type = result.mapping.object_type;
    const response = c.json({ git_sha1: sha, type, size: result.data.length, ...(type === 'tree' ? { entries: parseTree(result.data) } : type === 'commit' || type === 'tag' ? { text: decoder.decode(result.data) } : { base64: base64url(result.data) }) }, 200, { 'Cache-Control': 'public, max-age=31536000, immutable' });
    await chargeContentEgress(c, uploader, response); return response;
  }
  const response = new Response(result.data, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(result.data.length), 'X-Git-Object-Type': result.mapping.object_type, 'Cache-Control': 'public, max-age=31536000, immutable' } });
  await chargeContentEgress(c, uploader, response); return response;
});
app.get('/api/v1/deploy/:owner', async c => c.json(await rpc(catalog(c.env), '/deployments', { owner: owner(c.req.param('owner')) })));
app.get('/api/v1/deploy/:owner/:project', async c => c.json(await rpc(catalog(c.env), '/deployments', { owner: owner(c.req.param('owner')), project: repo(c.req.param('project')) })));
app.post('/api/v1/deploy', async c => c.json(await rpc(catalog(c.env), '/deploy', await c.req.json())));
app.get('/api/v1/flashns/:owner', async c => c.json(await rpc(catalog(c.env), '/domains', { owner: owner(c.req.param('owner')) })));
app.post('/api/v1/flashns', async c => c.json(await rpc(catalog(c.env), '/flashns', await c.req.json())));
app.on(['GET', 'POST'], '/dns-query', c => dnsQuery(c.req.raw, c.env));
app.notFound(c => c.json({ error: 'Not found' }, 404));
export default {
  fetch: app.fetch,
  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (!env.CONTROL_DB) {
      ctx.waitUntil(reportScheduled('control-db', async () => ({ skipped: true })));
      return;
    }
    const db = env.CONTROL_DB.withSession('first-primary');
    const consumers: ConsumerEnv = {
      ...env,
      STORAGE_RENEWAL: env.STORAGE_RENEWAL ?? createRuntimeStorageRenewalPort(db, env),
    };
    ctx.waitUntil(Promise.all([
      reportScheduled('backlog', () => backlog(db)),
      reportScheduled('git-push-expiry', () => expireGitPushes(db)),
      reportScheduled('account-auth-cleanup', () => cleanupAccountAuth(db)),
      reportScheduled('outbox', () => dispatchOutboxEvents(db, consumers, { limit: 25 })),
      reportScheduled('builds', () => dispatchPendingBuilds(db, consumers, { limit: 10 })),
      reportScheduled('expiry', () => pollExpiredWorkloads(db, consumers, { limit: 25 })),
      reportScheduled('renewals', () => scheduleRenewals(db, consumers, { limit: 10 })),
      reportScheduled('cleanup', () => cleanupOrphanResources(db, consumers, { limit: 25 })),
      reportScheduled('akash-observe', () => observePage(db, env.AKASH_OBSERVATION_ADAPTER)),
      reportScheduled('credential-cleanup', async () => {
        if (!env.WORKLOAD_CREDENTIALS) return { skipped: true };
        const result = { scanned: 0, completed: 0, failed: 0 };
        const stopped = await db.prepare("SELECT id,account_id,desired_generation FROM product_workloads w WHERE desired_state='stopped' AND network='akash-sandbox' AND NOT EXISTS(SELECT 1 FROM workload_credential_cleanup c WHERE c.workload_id=w.id AND c.generation=w.desired_generation) ORDER BY id LIMIT 25").all<{id:string;account_id:string;desired_generation:number}>();
        for (const w of stopped.results) {
          result.scanned++;
          try {
            await env.WORKLOAD_CREDENTIALS.revoke({accountId:w.account_id,workloadId:w.id,generation:w.desired_generation});
            await db.prepare('INSERT INTO workload_credential_cleanup VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(w.id,w.desired_generation,Math.floor(Date.now()/1000)).run();
            result.completed++;
          } catch {
            result.failed++;
            // No success marker: retry this scoped revocation on the next poll.
          }
        }
        return result;
      }),
    ]));
  },
};
