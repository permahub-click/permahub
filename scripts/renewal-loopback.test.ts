import { test, expect } from 'bun:test';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalize, sha256 } from '../packages/shared/src/index';
import { createRenewalPublisherServer } from '../packages/providers/src/renewal-server';
import { RenewalJournal } from '../packages/providers/src/renewal-journal';
import { nativeFixture } from '../packages/providers/test/fixture';
import { createRuntimeStorageRenewalPort } from '../packages/worker/src/modules/products/renewal-port';

test('real Worker adapter to durable publisher HTTP loopback uses one digest boundary and one upload', async () => {
  const dir = await mkdtemp('/tmp/permahub-renewal-loopback-');
  const journal = await RenewalJournal.open(join(dir, 'renewal.sqlite'));
  const data = Uint8Array.of(7, 8), native = nativeFixture(data);
  native.sdk.transaction = { fromRaw: () => native.transaction };
  const server = createRenewalPublisherServer({ ...native, authToken: 'fixture-loopback-token', journal });
  server.listen(0, '127.0.0.1'); await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('Loopback not listening');
  try {
    const contents = [{ path: 'index.html', locator: 'x'.repeat(43), sha256: await sha256(data), size: data.length }];
    const manifest = await sha256(new TextEncoder().encode(canonicalize(contents)));
    const db = { prepare: () => ({ bind: () => ({ all: async () => ({ results: contents }) }) }) } as unknown as D1DatabaseSession;
    // TLS production endpoint policy remains active in the adapter; only this
    // explicit transport fixture maps the trusted fake hostname to loopback.
    const requests: { path: string; body: Record<string, unknown> }[] = [];
    const transport = Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
      const parsed = new URL(String(url));
      expect(parsed.origin).toBe('https://publisher.fixture'); expect(init?.redirect).toBe('manual');
      requests.push({ path: parsed.pathname, body: JSON.parse(String(init?.body)) });
      return fetch(`http://127.0.0.1:${address.port}${parsed.pathname}`, init);
    }, { preconnect: fetch.preconnect }) as typeof fetch;
    const port = createRuntimeStorageRenewalPort(db, {
      IRYS_DEVNET_GATEWAY: native.policy.gateway, RENEWAL_PUBLISHER_URL: 'https://publisher.fixture', RENEWAL_PUBLISHER_TOKEN: 'fixture-loopback-token',
    }, transport)!;
    const prepared = await port.prepare({ id: 'source', resourceId: 'site', manifestSha256: manifest });
    expect(prepared.contents).toEqual([{ ...contents[0], locator: native.transaction.id }]);
    expect(prepared.contents[0]?.sha256).toMatch(/^[a-f0-9]{64}$/);
    const input = { generationId: 'successor', ...prepared };
    const receipt = await port.writeReceipt(input);
    expect(await port.writeReceipt(input)).toEqual(receipt);
    expect(await port.reconcile!(input)).toEqual({ status: 'verified', ...receipt });
    expect(native.events.filter((event) => event === 'upload')).toHaveLength(1);
    expect(requests.map((request) => request.path)).toEqual(['/prepare', '/publish', '/publish', '/status']);
    for (const request of requests) expect(request.body.manifest_sha256 ?? request.body.source_manifest_sha256).toMatch(/^sha256:[a-f0-9]{64}$/);
  } finally {
    await new Promise<void>((resolve, reject) => { server.close((error) => error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING' ? reject(error) : resolve()); server.closeAllConnections(); });
    journal.close();
    const target = await realpath(dir);
    if (target !== dir || !target.startsWith('/tmp/permahub-renewal-loopback-') || target.slice(5).includes('/')) throw new Error('Unsafe cleanup');
    await rm(target, { recursive: true });
  }
});
