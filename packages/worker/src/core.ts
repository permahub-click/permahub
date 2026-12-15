import { fetchNativeGateway, GATEWAY, TX_RE, DIRECT_LIMIT, reconstruct, encoder, hex, type ObjectMapping, type PathManifest, SHA1_RE, OWNER_RE, parseTree } from '@permahub/shared';
import type { StorageRenewalPort, TrustedObservationPort } from './modules/products/reconciliation';
import type { OutboxEvent } from './modules/control-plane/delivery';
export interface Env { GIT_READ_LIMITER?: RateLimit; WORKOS_CLIENT_ID?: string; WORKOS_API_KEY?: string; WORKOS_REDIRECT_URI?: string; AUTH_WEB_ORIGIN?: string; STORAGE_RENEWAL?: StorageRenewalPort; AKASH_OBSERVATION_ADAPTER?: TrustedObservationPort; RENEWAL_PUBLISHER_URL?: string; RENEWAL_PUBLISHER_TOKEN?: string; OUTBOX_EVENTS?: { send(event: OutboxEvent): Promise<void> }; WORKLOAD_CREDENTIALS?: { revoke(input: { accountId: string; workloadId: string; generation: number }): Promise<void> }; GIT_STORAGE_MODE?: 'free'; ENABLE_V2_IRYS_WRITE?: string; PERMAHUB_ENV?: string; ALLOW_LEGACY_FALLBACK?: string; IRYS_DEVNET_GATEWAY?: string; IRYS_DEVNET_URL?: string; IRYS_DEVNET_API_KEY?: string; RECOVERY_ADMIN_PUBLIC_KEY?: string; CONTROL_DB?: D1Database; CONTROL_ENVIRONMENT?: 'local' | 'sandbox' | 'production'; PERMAHUB_SYSTEM_OWNER?: string; PERMAHUB_KV: KVNamespace; REPOS: DurableObjectNamespace; OBJECTS: DurableObjectNamespace }
export class DurableKV {
  private queues = new Map<string, Promise<void>>();
  constructor(private ctx: DurableObjectState, private env: Env) { ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS kv_writes (key TEXT PRIMARY KEY, written INTEGER NOT NULL)'); }
  async put(key: string, value: string, options?: KVNamespacePutOptions): Promise<void> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    const task = previous.catch(() => {}).then(async () => {
      const last = this.ctx.storage.sql.exec<{ written: number }>('SELECT written FROM kv_writes WHERE key=?', key).toArray()[0]?.written ?? 0;
      // KV limits each key to one write per second, including across object restarts.
      const delay = 1100 - (Date.now() - last);
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
      await this.env.PERMAHUB_KV.put(key, value, options);
      this.ctx.storage.sql.exec('INSERT INTO kv_writes VALUES(?,?) ON CONFLICT(key) DO UPDATE SET written=excluded.written', key, Date.now());
    });
    this.queues.set(key, task);
    try { await task; } finally { if (this.queues.get(key) === task) this.queues.delete(key); }
  }
}
export class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
export class QuotaExceededError extends HttpError {
  readonly code = 'QUOTA_EXCEEDED';
  constructor(public scope: 'account' | 'global', public limit: number) {
    super(429, `Free-v1 ${scope} monthly egress quota exceeded (limit ${limit} bytes).`);
  }
}
export function requireValue(condition: unknown, message: string, status = 400): asserts condition { if (!condition) throw new HttpError(status, message); }
export function catalog(env: Env): DurableObjectStub { return env.OBJECTS.get(env.OBJECTS.idFromName('catalog-v1')); }
export function repoStub(env: Env, owner: string, repo: string): DurableObjectStub { return env.REPOS.get(env.REPOS.idFromName(`${owner}/${repo}`)); }
export async function rpc(stub: DurableObjectStub, path: string, body?: unknown): Promise<any> {
  const response = await stub.fetch(`https://coordinator${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const value: any = await response.json(); if (!response.ok) throw new HttpError(response.status, value.error ?? 'Coordinator request failed'); return value;
}
export async function boundedBody(response: Response, limit: number): Promise<Uint8Array> {
  requireValue(response.ok, `Gateway returned ${response.status}`, 502);
  const reader = response.body?.getReader(); requireValue(reader, 'Gateway returned an empty response', 502);
  const chunks: Uint8Array[] = []; let size = 0;
  try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; requireValue(size <= limit, 'Gateway content exceeds size limit', 502); chunks.push(value); } } finally { await reader.cancel(); }
  const result = new Uint8Array(size); let offset = 0; for (const c of chunks) { result.set(c, offset); offset += c.length; } return result;
}
export async function gateway(id: string, nativeGateway?: string): Promise<Uint8Array> {
  requireValue(TX_RE.test(id), 'Invalid transaction ID');
  let origin = GATEWAY;
  if (nativeGateway) {
    let configured: URL;
    try { configured = new URL(nativeGateway); } catch { throw new HttpError(503, 'Native Devnet gateway configuration is invalid'); }
    requireValue(configured.protocol === 'https:' && !configured.username && !configured.password && !configured.search && !configured.hash && configured.pathname === '/', 'Native Devnet gateway must be a trusted HTTPS origin', 503);
    origin = configured.origin;
  }
  let url = new URL(`${origin}/${id}`);
  const signal = AbortSignal.timeout(30_000);
  if (nativeGateway) {
    try { return await boundedBody(await fetchNativeGateway(origin, id, fetch, signal), DIRECT_LIMIT); }
    catch { throw new HttpError(502, 'Native Devnet gateway read failed'); }
  }
  for (let redirects = 0; ; redirects++) {
    const response = await fetch(url.href, { redirect: 'manual', signal });
    if (![301, 302, 303, 307, 308].includes(response.status)) return boundedBody(response, DIRECT_LIMIT);
    await response.body?.cancel();
    requireValue(!nativeGateway, 'Native Devnet gateway redirects are not permitted', 502);
    requireValue(redirects < 3, 'Gateway exceeded redirect limit', 502);
    const location = response.headers.get('Location');
    requireValue(location, 'Gateway redirect missing Location', 502);
    let target: URL;
    try { target = new URL(location, url); } catch { throw new HttpError(502, 'Invalid gateway redirect URL'); }
    requireValue(target.protocol === 'https:' && ['turbo-gateway.com', 'arweave.net'].some(host => target.hostname === host || target.hostname.endsWith(`.${host}`)), 'Gateway redirect target is not allowed', 502);
    url = target;
  }
}
export async function storedContent(id: string, chunked: boolean, env: Env, location?: Pick<ObjectMapping, 'backend' | 'network'>, maxReconstructedBytes?: number): Promise<Uint8Array> {
  const native = location?.backend === 'irys';
  requireValue(!location?.backend || native && location.network === 'irys-devnet' || location.backend === 'legacy-arweave' && location.network === 'arweave', 'Unsupported explicit storage network', 422);
  requireValue(!!location?.backend || !location?.network, 'Storage network requires an explicit backend', 422);
  if (native) requireValue(env.IRYS_DEVNET_GATEWAY, 'Verified native Devnet gateway is not configured', 503);
  const data = await gateway(id, native ? env.IRYS_DEVNET_GATEWAY : undefined);
  if (!chunked) return data;
  let manifest: unknown; try { manifest = JSON.parse(new TextDecoder().decode(data)); } catch { throw new HttpError(502, 'Invalid chunk manifest JSON'); }
  try {
    return await reconstruct(manifest, async tx => {
      if (native) return gateway(tx, env.IRYS_DEVNET_GATEWAY);
      const relay = env.REPOS.get(env.REPOS.idFromName(`chunk-v1:${tx}`));
      return boundedBody(await relay.fetch(`https://chunk/chunk/${tx}`), 90_000);
    }, maxReconstructedBytes);
  } catch (e) { throw new HttpError(502, (e as Error).message); }
}
export async function verifyObject(mapping: ObjectMapping, env: Env, maxReconstructedBytes?: number): Promise<Uint8Array> {
  const data = await storedContent(mapping.tx_id, mapping.chunked, env, mapping, maxReconstructedBytes);
  const stream = new crypto.DigestStream('SHA-1'), writer = stream.getWriter();
  await writer.write(encoder.encode(`${mapping.object_type} ${data.length}\0`));
  await writer.write(data); await writer.close();
  requireValue(data.length === mapping.size && hex(new Uint8Array(await stream.digest)) === mapping.git_sha1, 'Git object integrity check failed', 422);
  return data;
}
export async function object(env: Env, sha: string): Promise<{ mapping: ObjectMapping; data: Uint8Array }> {
  requireValue(SHA1_RE.test(sha), 'Invalid Git object ID');
  const mapping = await rpc(catalog(env), '/object', { sha });
  requireValue(mapping, 'Git object not found', 404);
  return { mapping, data: await verifyObject(mapping, env) };
}
export async function objectOwner(env: Env, sha: string): Promise<string | null> {
  return rpc(catalog(env), '/object-owner', { sha });
}
export async function accountForLegacyOwner(db: D1DatabaseSession, owner: string): Promise<string | null> {
  if (!OWNER_RE.test(owner)) return null;
  // Canonical legacy bindings take precedence. Revoked keys still own historical
  // content for billing; this lookup does not authorize new writes.
  const row = await db.prepare(
    'SELECT COALESCE((SELECT account_id FROM legacy_owners WHERE owner=?),(SELECT account_id FROM account_keys WHERE public_key=?)) AS account_id',
  ).bind(owner, owner.slice(8)).first<{ account_id: string | null }>();
  return row?.account_id ?? null;
}
export function validatePathManifest(value: unknown): PathManifest {
  const m = value as PathManifest;
  requireValue(m?.manifest === 'irys/paths' && m.version === '0.1.0' && m.index?.path === 'index.html' && m.paths && typeof m.paths === 'object' && !Array.isArray(m.paths), 'Invalid path manifest', 422);
  requireValue(Object.hasOwn(m.paths, 'index.html'), 'Path manifest requires index.html', 422);
  for (const [path, item] of Object.entries(m.paths)) {
    requireValue(path.length > 0 && !path.startsWith('/') && !/[\x00-\x1f\\]/.test(path) && !path.split('/').some(p => !p || p === '.' || p === '..') && item && TX_RE.test(item.id) && typeof item.chunked === 'boolean', 'Invalid manifest asset', 422);
  }
  return m;
}
export async function pathManifest(id: string): Promise<PathManifest> {
  const data = await gateway(id); let value: unknown;
  try { value = JSON.parse(new TextDecoder().decode(data)); } catch { throw new HttpError(422, 'Invalid path manifest JSON'); }
  return validatePathManifest(value);
}
export async function repoAsset(env: Env, owner: string, repo: string, branch: string, path: string): Promise<ObjectMapping | null> {
  const snapshot = await rpc(repoStub(env, owner, repo), '/refs');
  let sha = snapshot.refs[`refs/heads/${branch}`]; if (!sha) return null;
  const commit = await object(env, sha); if (commit.mapping.object_type !== 'commit') return null;
  sha = /^tree ([0-9a-f]{40})$/m.exec(new TextDecoder().decode(commit.data))?.[1]; if (!sha) return null;
  const parts = path.split('/');
  for (let i = 0; i < parts.length; i++) {
    const tree = await object(env, sha); if (tree.mapping.object_type !== 'tree') return null;
    const entry = parseTree(tree.data).find(e => e.name === parts[i]); if (!entry) return null;
    if (i === parts.length - 1) { if (!['100644', '100755'].includes(entry.mode)) return null; return rpc(catalog(env), '/object', { sha: entry.sha }); }
    if (entry.mode !== '40000') return null; sha = entry.sha;
  }
  return null;
}
