import { env, fetchMock } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import { canonicalize, sha256 } from '@permahub/shared';
import { scheduleRenewals } from '../src/modules/control-plane/consumers';
import { createRuntimeStorageRenewalPort } from '../src/modules/products/renewal-port';
const RECEIPT = `irys-receipt:sha256:${'e'.repeat(64)}`;
import { resolveActiveGeneration } from '../src/modules/products/serving';
import type { Env } from '../src/core';

const db = env.CONTROL_DB.withSession('first-primary');
const GATEWAY = 'https://devnet-gateway.fixture';
const PUBLISHER = 'https://renewal-publisher.fixture';
const TOKEN = 'test-publisher-token';
const transportContents = [{ path: 'index.html', locator: 'b'.repeat(43), sha256: 'c'.repeat(64), size: 1 }];
const transportManifest = await sha256(new TextEncoder().encode(canonicalize(transportContents)));
const transportWireManifest = `sha256:${await sha256(new TextEncoder().encode(canonicalize(transportContents.map((c) => ({ ...c, sha256: `sha256:${c.sha256}` })))) )}`;

describe('Runtime StorageRenewalPort (N8: Day 52 -> Day 56)', () => {
  beforeEach(async () => {
    await db.batch([
      db.prepare('DELETE FROM audit_events'),
      db.prepare('DELETE FROM storage_renewal_jobs'),
      db.prepare('DELETE FROM reservations'),
      db.prepare('DELETE FROM site_release_active_generations'),
      db.prepare('DELETE FROM site_channels'),
      db.prepare('DELETE FROM site_releases'),
      db.prepare('DELETE FROM product_generation_contents'),
      db.prepare('DELETE FROM product_generations'),
      db.prepare('DELETE FROM commands'),
      db.prepare('DELETE FROM meter_policies'),
      db.prepare('DELETE FROM product_resources'),
      db.prepare('DELETE FROM projects'),
      db.prepare('DELETE FROM workspaces'),
      db.prepare('DELETE FROM account_keys'),
      db.prepare('DELETE FROM accounts'),
    ]);
  });

  it('renews active site generation via HTTP publisher + real gateway readback', async () => {
    const html = '<h1>Permahub v1</h1>';
    const htmlBytes = new TextEncoder().encode(html);
    const htmlHash = await sha256(htmlBytes);
    const oldLocator = 'A'.repeat(43);
    const newLocator = 'B'.repeat(43);

    const oldContents = [{ path: 'index.html', locator: oldLocator, sha256: htmlHash, size: htmlBytes.byteLength }];
    const oldManifest = await sha256(new TextEncoder().encode(canonicalize(oldContents)));
    const day0 = 1_700_000_000;
    const day52 = day0 + 52 * 86400;
    const day56 = day0 + 56 * 86400;

    await db.batch([
      db.prepare("INSERT INTO accounts VALUES('acct_n8','active',1,?)").bind(day0),
      db
        .prepare("INSERT INTO account_keys VALUES('key_n8','acct_n8',?,'owner','active',?,NULL)")
        .bind('a'.repeat(64), day0),
      db.prepare("INSERT INTO workspaces VALUES('ws_n8','acct_n8','N8','active',1,?)").bind(day0),
      db.prepare("INSERT INTO projects VALUES('proj_n8','acct_n8','ws_n8','n8','sites','active',1,?)").bind(day0),
      db.prepare("INSERT INTO product_resources VALUES('site_n8','acct_n8','proj_n8','site','N8 Site',1,?)").bind(day0),
      db.prepare(
        "INSERT INTO meter_policies VALUES('acct_n8','storage_bytes','irys-devnet','STORAGE_CREDIT',1,100000,'founder',?)",
      ).bind(day0),
      db
        .prepare(
          "INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at) VALUES('cmd_n8','acct_n8','key_n8',1,'sites.generations.create','idem_n8','hash','gen_old',1,'succeeded','{}',?)",
        )
        .bind(day0),
      db
        .prepare(
          "INSERT INTO product_generations VALUES('gen_old','acct_n8','site_n8',NULL,'preparing','site-assets','irys-devnet',?,1,?,NULL,NULL,NULL,NULL)",
        )
        .bind(oldManifest, day0),
      db
        .prepare("INSERT INTO product_generation_contents VALUES('gen_old','index.html',?,?,?)")
        .bind(oldLocator, htmlHash, htmlBytes.byteLength),
      db
        .prepare(
          "UPDATE product_generations SET state='verified',version=2,verified_at=?,evidence_ref='ev_old',prepare_due_at=?,cycle_due_at=? WHERE id='gen_old'",
        )
        .bind(day0, day52, day56),
      db
        .prepare("INSERT INTO site_releases VALUES('rel_n8','acct_n8','site_n8','gen_old','v1',?,'key_n8')")
        .bind(day0),
      db.prepare(
        "INSERT INTO site_channels(site_id,account_id,branch,active_release_id,version,route_state) VALUES('site_n8','acct_n8','main','rel_n8',1,'active')",
      ),
    ]);

    fetchMock.activate();
    fetchMock.disableNetConnect();

    fetchMock
      .get(PUBLISHER)
      .intercept({ path: '/prepare', method: 'POST' })
      .reply(200, JSON.stringify({
        contents: [{ path: 'index.html', locator: newLocator, sha256: `sha256:${htmlHash}`, size: htmlBytes.byteLength }],
      }), { headers: { 'Content-Type': 'application/json' } });

    fetchMock
      .get(PUBLISHER)
      .intercept({ path: '/publish', method: 'POST' })
      .reply(200, JSON.stringify({ receiptRef: RECEIPT }), { headers: { 'Content-Type': 'application/json' } });

    fetchMock
      .get(GATEWAY)
      .intercept({ path: `/${newLocator}`, method: 'GET' })
      .reply(200, html, { headers: { 'Content-Length': String(htmlBytes.byteLength) } });

    const port = createRuntimeStorageRenewalPort(db, {
      IRYS_DEVNET_GATEWAY: GATEWAY,
      RENEWAL_PUBLISHER_URL: PUBLISHER,
      RENEWAL_PUBLISHER_TOKEN: TOKEN,
    });
    expect(port).toBeDefined();

    // Trigger at Day 52
    const outcome = await scheduleRenewals(
      db,
      { ...env, STORAGE_RENEWAL: port } as Env & { STORAGE_RENEWAL: typeof port },
      { limit: 10, now: day52, owner: 'test-scheduler' },
    );
    expect(outcome).toEqual({ claimed: 1, activated: 1, failed: 0 });

    // Verify active pointer switched to new generation & next cycle is Day 52 + 52 / + 56
    const active = await resolveActiveGeneration(env, 'site_n8', 'acct_n8', 'rel_n8');
    expect(active?.assets[0]?.locator).toBe(newLocator);

    const newGen = await db
      .prepare('SELECT prepare_due_at, cycle_due_at FROM product_generations WHERE id=?')
      .bind(active!.id)
      .first<{ prepare_due_at: number; cycle_due_at: number }>();
    expect(newGen).toEqual({
      prepare_due_at: day52 + 52 * 86400,
      cycle_due_at: day52 + 56 * 86400,
    });
  });
});

describe('Renewal publisher transport security and digest boundary', () => {
  const config = { IRYS_DEVNET_GATEWAY: GATEWAY, RENEWAL_PUBLISHER_URL: PUBLISHER, RENEWAL_PUBLISHER_TOKEN: TOKEN };
  const input = { generationId: 'renewal_fixture', manifestSha256: transportManifest, contents: transportContents };
  it.each(['http://publisher.fixture', 'https://user:password@publisher.fixture', 'https://publisher.fixture/path', 'https://publisher.fixture?token=x', 'not-a-url'])('rejects unsafe configured URL %s before fetch', (url) => {
    expect(() => createRuntimeStorageRenewalPort(db, { ...config, RENEWAL_PUBLISHER_URL: url })).toThrow('HTTPS origin');
  });
  it('converts bare digests only at the adapter and enforces a nonredirecting bounded request', async () => {
    let request: RequestInit | undefined;
    const fake = (async (_url: RequestInfo | URL, init?: RequestInit) => { request = init; return Response.json({ receiptRef: RECEIPT }); }) as typeof fetch;
    const port = createRuntimeStorageRenewalPort(db, config, fake)!;
    expect(await port.writeReceipt(input)).toEqual({ receiptRef: RECEIPT });
    expect(JSON.parse(String(request?.body))).toMatchObject({ generation_id: input.generationId, manifest_sha256: transportWireManifest, contents: [{ ...input.contents[0], sha256: `sha256:${input.contents[0]!.sha256}` }] });
    expect(request?.redirect).toBe('manual'); expect(request?.signal).toBeInstanceOf(AbortSignal);
    expect(request?.headers).toMatchObject({ Authorization: `Bearer ${TOKEN}` });
  });
  it.each(['redirect', '503', 'unauthorized', 'malformed', 'schema', 'oversized', 'wrong-content-type'])('rejects %s with sanitized error and no retry', async (kind) => {
    let calls = 0;
    const fake = (async () => {
      calls++;
      if (kind === 'redirect') return new Response(null, { status: 302, headers: { Location: 'https://other.fixture' } });
      if (kind === '503' || kind === 'unauthorized') return new Response(`token=${TOKEN}`, { status: kind === '503' ? 503 : 401 });
      if (kind === 'malformed') return new Response('{', { headers: { 'Content-Type': 'application/json' } });
      if (kind === 'schema') return Response.json({ receiptRef: RECEIPT, private_key: 'sensitive' });
      if (kind === 'oversized') return new Response('x'.repeat(65), { headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ receiptRef: RECEIPT }));
    }) as typeof fetch;
    const port = createRuntimeStorageRenewalPort(db, config, fake, { maxResponseBytes: 64 })!;
    await expect(port.writeReceipt(input)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE', retryable: false });
    expect(calls).toBe(1);
  });
  it('times out both a hung fetch and a stalled response stream without blind retry', async () => {
    for (const phase of ['fetch', 'stream']) {
      let calls = 0;
      const fake = (async () => { calls++; return phase === 'fetch' ? new Promise<Response>(() => {}) : new Response(new ReadableStream({ start() {} }), { headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
      const port = createRuntimeStorageRenewalPort(db, config, fake, { timeoutMs: 5 })!;
      await expect(port.writeReceipt(input)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' }); expect(calls).toBe(1);
    }
  });
  it('uses read-only status reconciliation and preserves unknown outcome', async () => {
    const seen: string[] = [];
    const fake = (async (url: RequestInfo | URL) => { seen.push(String(url)); return Response.json({ status: 'unknown' }); }) as typeof fetch;
    const port = createRuntimeStorageRenewalPort(db, config, fake)!;
    expect(await port.reconcile!({ ...input })).toEqual({ status: 'unknown' }); expect(seen).toEqual([`${PUBLISHER}/status`]);
  });
});
