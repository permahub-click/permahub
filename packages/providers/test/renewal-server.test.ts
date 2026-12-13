import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { join, sep } from 'node:path';
import fc from 'fast-check';
import { canonicalize, sha256 as bareHash } from '../../shared/src/index';
import { createRenewalPublisherServer } from '../src/renewal-server';
import { RenewalJournal } from '../src/renewal-journal';
import { nativeFixture } from './fixture';
import { sha256 } from '../src/validation';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function fixture(timeoutMs = 1000, failReads: number[] = []) {
  const directory = await mkdtemp('/tmp/permahub-renewal-contract-');
  const path = join(directory, 'journal.sqlite');
  let journal = await RenewalJournal.open(path);
  const data = Uint8Array.of(7, 8),
    native = nativeFixture(data);
  native.sdk.transaction = { fromRaw: () => native.transaction };
  let reads = 0;
  const fetcher = Object.assign(
    async () =>
      failReads.includes(++reads)
        ? new Response('unavailable', { status: 503 })
        : native.fetcher('https://fixture.invalid'),
    { preconnect: fetch.preconnect },
  ) as typeof fetch;
  const makeServer = () =>
    createRenewalPublisherServer({ ...native, journal, authToken: 'fixture-token', timeoutMs, fetcher });
  let server = makeServer();
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing loopback port');
  let url = `http://127.0.0.1:${address.port}`;
  cleanups.push(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) =>
        error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING' ? reject(error) : resolve(),
      );
      server.closeAllConnections();
    });
    journal.close();
    const absolute = await realpath(directory);
    if (absolute !== directory || !absolute.startsWith('/tmp/permahub-renewal-contract-') || dirnameUnsafe(absolute))
      throw new Error('Unsafe fixture cleanup');
    await rm(absolute, { recursive: true });
  });
  const content = { path: 'index.html', locator: 'x'.repeat(43), sha256: await sha256(data), size: data.length };
  const hash = (items: (typeof content)[]) => bareHash(new TextEncoder().encode(canonicalize(items)));
  const prepare = {
    source_generation_id: 'source',
    resource_id: 'resource',
    source_manifest_sha256: `sha256:${await hash([content])}`,
    gateway: native.policy.gateway,
    contents: [content],
  };
  const request = (endpoint: string, body: unknown, token = 'fixture-token') =>
    fetch(url + endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return {
    ...native,
    server,
    request,
    prepare,
    hash,
    content,
    async restart() {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      journal.close();
      journal = await RenewalJournal.open(path);
      server = makeServer();
      server.listen(0, '127.0.0.1');
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Missing restart port');
      url = `http://127.0.0.1:${addr.port}`;
    },
    async reopen() {
      journal.close();
      journal = await RenewalJournal.open(path);
      return journal;
    },
    get journal() {
      return journal;
    },
  };
}
function dirnameUnsafe(path: string) {
  return path.slice('/tmp/'.length).includes(sep);
}

test('authorized loopback prepare/publish binds prefixed wire digests and durable verified evidence, replay uploads once', async () => {
  const f = await fixture();
  const prepared = await f.request('/prepare', f.prepare);
  expect(prepared.status).toBe(200);
  const body = (await prepared.json()) as { contents: (typeof f.content)[] };
  expect(body.contents[0]).toEqual({ ...f.content, locator: f.transaction.id });
  expect((await f.request('/prepare', f.prepare)).status).toBe(200);
  expect(f.events.filter((e) => e === 'sign')).toHaveLength(1);
  const publish = {
    generation_id: 'successor',
    manifest_sha256: `sha256:${await f.hash(body.contents)}`,
    contents: body.contents,
  };
  const response = await f.request('/publish', publish);
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({ receiptRef: expect.stringMatching(/^irys-receipt:sha256:[a-f0-9]{64}$/) });
  expect(await (await f.request('/publish', publish)).json()).toEqual(result);
  expect(f.events.filter((e) => e === 'upload')).toHaveLength(1);
  expect(
    await (await f.request('/status', { generation_id: 'successor', manifest_sha256: publish.manifest_sha256 })).json(),
  ).toEqual({ status: 'verified', ...result });
  expect(f.journal.publication('successor')?.state).toBe('verified');
  expect(f.events).toContain('verify');
});

test('unknown/missing/invalid/nested fields and unauthorized/oversize bodies have zero upload effects', async () => {
  const f = await fixture();
  for (const body of [
    { ...f.prepare, unexpected: true },
    { ...f.prepare, source_manifest_sha256: 'a'.repeat(64) },
    { ...f.prepare, contents: [{ ...f.content, private_key: 'forbidden' }] },
    { ...f.prepare, gateway: 'http://unsafe.invalid' },
  ]) {
    expect((await f.request('/prepare', body)).status).toBe(422);
  }
  for (const name of Object.keys(f.prepare)) {
    const missing = { ...f.prepare } as Record<string, unknown>;
    delete missing[name];
    expect((await f.request('/prepare', missing)).status).toBe(422);
  }
  expect((await f.request('/prepare', f.prepare, 'wrong')).status).toBe(401);
  expect((await f.request('/prepare', { padding: 'x'.repeat(1_048_577) })).status).toBe(413);
  expect(f.events).not.toContain('upload');
  expect(f.events).not.toContain('sign');
});

test('shrinking property: arbitrary unexpected keys rejected before any SDK operation', async () => {
  const f = await fixture();
  await fc.assert(
    fc.asyncProperty(
      fc.string({ minLength: 1, maxLength: 30 }).filter((key) => !Object.hasOwn(f.prepare, key)),
      async (key) => {
        const response = await f.request('/prepare', { ...f.prepare, [key]: true });
        expect(response.status).toBe(422);
        expect(f.events).toHaveLength(0);
      },
    ),
    { seed: 5146, numRuns: 64 },
  );
});

test('publication loss remains unknown through repeated HTTP attempts and never uploads twice', async () => {
  const f = await fixture();
  const body = (await (await f.request('/prepare', f.prepare)).json()) as { contents: (typeof f.content)[] };
  let attempts = 0;
  f.transaction.upload = async () => {
    attempts++;
    throw new Error('fixture lost acknowledgement with bearer-sensitive-detail');
  };
  const publish = {
    generation_id: 'unknown-successor',
    manifest_sha256: `sha256:${await f.hash(body.contents)}`,
    contents: body.contents,
  };
  const first = await f.request('/publish', publish);
  expect(first.status).toBe(503);
  expect(await first.text()).not.toContain('bearer-sensitive-detail');
  expect((await f.request('/publish', publish)).status).toBe(503);
  expect(
    await (
      await f.request('/status', { generation_id: publish.generation_id, manifest_sha256: publish.manifest_sha256 })
    ).json(),
  ).toEqual({ status: 'unknown' });
  expect(attempts).toBe(1);
});

test('durable journal restores prepared signed bytes and retains attempted unknown across restart', async () => {
  const f = await fixture();
  expect((await f.request('/prepare', f.prepare)).status).toBe(200);
  const restored = await f.reopen();
  const stage = restored.get('source')!;
  expect(stage.assets[0]?.signedTransaction).toBe(Buffer.from([1, 2]).toString('base64'));
  restored.claim(stage, 'restart-op', 'sha256:' + 'a'.repeat(64), Math.floor(Date.now() / 1000));
  const again = await f.reopen();
  expect(again.publication('restart-op')?.state).toBe('publishing');
  expect(() =>
    again.claim(again.get('source')!, 'restart-op', 'sha256:' + 'a'.repeat(64), Math.floor(Date.now() / 1000)),
  ).toThrow();
});

test('publisher bounds a hung SDK and retains unknown without duplicate mutation', async () => {
  const f = await fixture(50);
  const body = (await (await f.request('/prepare', f.prepare)).json()) as { contents: (typeof f.content)[] };
  let attempts = 0;
  f.transaction.upload = async () => {
    attempts++;
    return new Promise(() => {});
  };
  const publish = {
    generation_id: 'hung',
    manifest_sha256: `sha256:${await f.hash(body.contents)}`,
    contents: body.contents,
  };
  expect((await f.request('/publish', publish)).status).toBe(503);
  expect((await f.request('/publish', publish)).status).toBe(503);
  expect(attempts).toBe(1);
});

test('restart after receipt and readback outage reconciles using reads only', async () => {
  const f = await fixture(2000, [2, 3]);
  const prepared = (await (await f.request('/prepare', f.prepare)).json()) as { contents: (typeof f.content)[] };
  const key = { generation_id: 'interrupted', manifest_sha256: `sha256:${await f.hash(prepared.contents)}` };
  expect((await f.request('/publish', { ...key, ...prepared })).status).toBe(503);
  await f.restart();
  const stage = f.journal.publication(key.generation_id)!;
  expect(stage.state).toBe('publishing');
  expect(stage.assets[0]?.receipt).toEqual(f.proof);
  expect(stage.assets[0]?.readbackVerified).toBe(false);
  f.journal.expirePrepared(stage.expiresAt + 1);
  expect(await (await f.request('/status', key)).json()).toEqual({ status: 'unknown' });
  const result = await (await f.request('/status', key)).json();
  expect(result).toMatchObject({
    status: 'verified',
    receiptRef: expect.stringMatching(/^irys-receipt:sha256:[a-f0-9]{64}$/),
  });
  await f.restart();
  expect(await (await f.request('/status', key)).json()).toEqual(result);
  expect(f.events.filter((e) => e === 'upload')).toHaveLength(1);
});

test('expired unattempted stages release capacity and stale claims cannot consume a replacement', async () => {
  const f = await fixture();
  expect((await f.request('/prepare', f.prepare)).status).toBe(200);
  const stage = f.journal.get('source')!;
  f.journal.expirePrepared(stage.expiresAt);
  expect(f.journal.get('source')).toBeUndefined();
  const replacement = {
    ...stage,
    assets: stage.assets.map((asset) => ({ ...asset, locator: 'y'.repeat(43) })),
    expiresAt: stage.expiresAt + 60,
  };
  f.journal.prepared(replacement);
  expect(() => f.journal.claim(stage, 'stale', 'sha256:' + 'a'.repeat(64), stage.expiresAt)).toThrow();
  expect(f.journal.get('source')).toEqual(replacement);
  expect(f.events).not.toContain('upload');
});

test('publisher releases each occupied slot on denial and success', async () => {
  const f = await fixture();
  for (let i = 0; i < 12; i++) expect((await f.request('/prepare', f.prepare, 'invalid')).status).toBe(401);
  for (let i = 0; i < 12; i++) expect((await f.request('/prepare', f.prepare)).status).toBe(200);
  expect(f.events.filter((e) => e === 'sign')).toHaveLength(1);
});

test('evidence survives restart independently for each asset and never regresses or changes identity', async () => {
  const f = await fixture();
  expect((await f.request('/prepare', f.prepare)).status).toBe(200);
  const template = f.journal.get('source')!;
  const second = { ...template.assets[0]!, locator: 'z'.repeat(43), path: 'two' };
  const stage = f.journal.prepared({ ...template, sourceId: 'multi', assets: [...template.assets, second] });
  const attempted = f.journal.claim(stage, 'multi-op', 'sha256:' + 'c'.repeat(64), 1);
  f.journal.recordAsset(attempted, f.proof.id, f.proof, true);
  f.journal.recordAsset(attempted, f.proof.id, f.proof, false);
  expect(() => f.journal.recordAsset(attempted, f.proof.id, { ...f.proof, timestamp: 2 })).toThrow();
  expect(() => f.journal.recordAsset(attempted, second.locator, f.proof)).toThrow();
  expect(() => f.journal.complete(attempted, 'missing')).toThrow();
  const reopened = await f.reopen();
  expect(reopened.publication('multi-op')?.assets[0]).toMatchObject({ receipt: f.proof, readbackVerified: true });
  expect(reopened.publication('multi-op')?.assets[1]?.receipt).toBeUndefined();
  reopened.recordAsset(attempted, second.locator, { ...f.proof, id: second.locator }, true);
  reopened.complete(attempted, 'complete');
  expect(() => reopened.recordAsset(attempted, f.proof.id, f.proof)).toThrow();
  expect((await f.reopen()).publication('multi-op')?.state).toBe('verified');
});

test('concurrent publish requests for the same generation perform one effect', async () => {
  const f = await fixture();
  const prepared = (await (await f.request('/prepare', f.prepare)).json()) as { contents: (typeof f.content)[] };
  const body = { ...prepared, generation_id: 'parallel', manifest_sha256: `sha256:${await f.hash(prepared.contents)}` };
  const responses = await Promise.all(Array.from({ length: 6 }, () => f.request('/publish', body)));
  expect(responses.some((r) => r.status === 200)).toBe(true);
  for (const response of responses) expect([200, 503]).toContain(response.status);
  expect(f.events.filter((event) => event === 'upload')).toHaveLength(1);
  expect(f.journal.publication('parallel')?.state).toBe('verified');
});
