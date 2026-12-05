import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { privateKey, fromBase64, hex, type KeyFile } from '@permahub/shared';
import { signV2Envelope } from '@permahub/shared/contracts/v2';
import { Hono } from 'hono';
import type { Env } from '../src/core';
import { v2Router } from '../src/modules/control-plane/router';
import { createProductsRouter } from '../src/modules/products/router';

const db = (env as unknown as Env & { CONTROL_DB: D1Database }).CONTROL_DB;
const runtime = { ...env, CONTROL_ENVIRONMENT: 'local' as const } as Env;
const app = new Hono<{ Bindings: Env }>().route('/api/v2', createProductsRouter({})).route('/api/v2', v2Router);
async function key(seed: string): Promise<KeyFile> {
  const private_key = seed.repeat(32), jwk = await crypto.subtle.exportKey('jwk', await privateKey(private_key));
  return { version: 1, algorithm: 'ed25519', private_key, public_key: hex(fromBase64(jwk.x!)) };
}
const acct = (k: KeyFile) => 'acct_' + k.public_key;
async function post(k: KeyFile, path: string, action: string, payload: Record<string, unknown>) {
  const e = await signV2Envelope(k, { path, action, environment: 'local', account_id: acct(k), key_id: 'key_' + k.public_key }, payload);
  return app.request('http://localhost' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(e) }, runtime);
}
async function claim(k: KeyFile) {
  const r = await post(k, '/api/v2/accounts/claim', 'accounts.claim', { idempotency_key: 'claim', expected_version: 0, legacy_owner: 'ed25519:' + k.public_key, workspace_name: 'Main' });
  expect(r.status, await r.clone().text()).toBe(201);
  return (await r.json() as { resource_id: string }).resource_id;
}
async function setupSite(k: KeyFile) {
  const workspace = await claim(k);
  const p = await post(k, '/api/v2/projects', 'projects.create', { idempotency_key: 'project', expected_version: 1, workspace_id: workspace, slug: 'site', kind: 'sites' });
  expect(p.status, await p.clone().text()).toBe(201);
  const project = await p.json() as { resource_id: string };
  const r = await post(k, '/api/v2/sites', 'sites.create', { idempotency_key: 'site', expected_version: 1, project_id: project.resource_id, name: 'Site' });
  expect(r.status, await r.clone().text()).toBe(201);
  return (await r.json() as { resource_id: string }).resource_id;
}

describe('free-v1 resource quotas', () => {
  it('rejects a generation before it exceeds the 500 MiB account storage limit', async () => {
    const k = await key('41'), site = await setupSite(k), base = '/api/v2/sites/' + site + '/generations';
    const first = await post(k, base, 'sites.generations.create', {
      idempotency_key: 'storage-at-cap', expected_version: 1, network: 'irys-devnet',
      contents: [{ path: 'index.html', locator: 'large-fixture', sha256: 'a'.repeat(64), size: 536870912 }],
    });
    expect(first.status, await first.clone().text()).toBe(201);
    const over = await post(k, base, 'sites.generations.create', {
      idempotency_key: 'storage-over-cap', expected_version: 2, network: 'irys-devnet',
      contents: [{ path: 'index.html', locator: 'one-byte-over', sha256: 'b'.repeat(64), size: 1 }],
    });
    expect(over.status).toBe(429);
    expect(await over.json()).toMatchObject({ error: { code: 'QUOTA_EXCEEDED', message: 'Free-v1 account storage quota exceeded (limit 536870912 bytes).' } });
    expect(await db.prepare("SELECT count(*) AS n FROM product_generations WHERE resource_id=?").bind(site).first()).toMatchObject({ n: 1 });
  });

  it('limits writes per account by UTC day and rolls back the rejected command', async () => {
    const k = await key('42'); await claim(k);
    const now = Math.floor(Date.now() / 1000);
    await db.prepare("WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<99) INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at) SELECT 'quota-fixture-'||n,?, ?,1,'fixture.write','fixture-'||n,'fixture-hash',?,1,'succeeded','{}',? FROM seq")
      .bind(acct(k), 'key_' + k.public_key, acct(k), now).run();
    const response = await post(k, '/api/v2/workspaces', 'workspaces.create', { idempotency_key: 'over-daily-limit', expected_version: 0, name: 'Overflow' });
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: { code: 'QUOTA_EXCEEDED', message: 'Free-v1 daily writes quota exceeded (limit 100 writes per UTC day).' } });
    expect(await db.prepare("SELECT count(*) AS n FROM commands WHERE account_id=? AND date(created_at,'unixepoch')=date('now')").bind(acct(k)).first()).toMatchObject({ n: 100 });
  });
});
