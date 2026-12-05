import { test, expect } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { NativeIrysStorage, sha256, decodeLocator, encodeLocator, readStorage, parseLocator } from '../src/storage';
import { FileWriteJournal, parseUploadRequest } from '../src/uploader';
import { nativeFixture } from './fixture';

test('native write journals signed identity before upload, verifies receipt and reads exact bytes before completion', async () => {
  const data = Uint8Array.of(7, 8),
    f = nativeFixture(data);
  const result = await new NativeIrysStorage(f.sdk, f.policy, f.journal, f.fetcher).publish(
    'write-1',
    data,
    await sha256(data),
    {},
  );
  expect(result.content_sha256).toBe(await sha256(data));
  expect(result.size).toBe(2);
  expect(f.events).toEqual(['sign', 'quote', 'balance', 'claim', 'upload', 'verify', 'readback', 'complete']);
});
test('input mismatch, quota, price and funding failures have no upload effect', async () => {
  const data = Uint8Array.of(1, 2);
  for (const kind of ['hash', 'size', 'price', 'balance'] as const) {
    const f = nativeFixture(data);
    if (kind === 'size') f.policy.max_bytes = 1;
    if (kind === 'price') f.policy.max_price_atomic = '0';
    if (kind === 'balance') f.sdk.getBalance = async () => ({ toFixed: () => '0' });
    await expect(
      new NativeIrysStorage(f.sdk, f.policy, f.journal, f.fetcher).publish(
        kind,
        data,
        kind === 'hash' ? 'sha256:' + '0'.repeat(64) : await sha256(data),
        {},
      ),
    ).rejects.toThrow();
    expect(f.events).not.toContain('upload');
    expect(f.events).not.toContain('claim');
  }
});
test('Mainnet, legacy endpoints and missing trusted receipt keys reject before SDK operations', () => {
  const f = nativeFixture(Uint8Array.of(1));
  for (const url of [
    'https://uploader.irys.xyz',
    'https://node1.irys.xyz',
    'https://upload.ardrive.io',
    'https://devnet.irys.xyz/tx',
  ]) {
    expect(() => new NativeIrysStorage({ ...f.sdk, url: new URL(url) }, f.policy, f.journal)).toThrow();
  }
  expect(() => new NativeIrysStorage(f.sdk, { ...f.policy, network: 'mainnet' as never }, f.journal)).toThrow();
  expect(() => new NativeIrysStorage(f.sdk, { ...f.policy, receipt_public_keys: [] }, f.journal)).toThrow();
});
test('wrong receipt identity, key, signature and corrupted readback cannot complete a write', async () => {
  const data = Uint8Array.of(3);
  for (const kind of ['id', 'key', 'signature', 'readback', 'oversize'] as const) {
    const f = nativeFixture(data);
    if (kind === 'id') f.proof.id = 'b'.repeat(43);
    if (kind === 'key') f.proof.public = 'x'.repeat(683);
    if (kind === 'signature') f.sdk.verifyReceipt = async () => false;
    if (kind === 'readback' || kind === 'oversize')
      f.fetcher = Object.assign(async () => new Response(kind === 'oversize' ? 'too big' : 'x'), {
        preconnect: fetch.preconnect,
      }) as typeof fetch;
    await expect(
      new NativeIrysStorage(f.sdk, f.policy, f.journal, f.fetcher).publish(kind, data, await sha256(data), {}),
    ).rejects.toMatchObject({ outcome: 'unknown' });
    expect(f.events).not.toContain('complete');
  }
});
test('lost upload acknowledgement retains locator, never resubmits', async () => {
  const data = Uint8Array.of(1),
    f = nativeFixture(data);
  let attempts = 0;
  f.transaction.upload = async () => {
    attempts++;
    throw new Error('timeout');
  };
  await expect(
    new NativeIrysStorage(f.sdk, f.policy, f.journal, f.fetcher).publish('lost', data, await sha256(data), {}),
  ).rejects.toMatchObject({
    code: 'PROVIDER_UNAVAILABLE',
    outcome: 'unknown',
    locator: 'irys:devnet:' + 'a'.repeat(43),
  });
  expect(attempts).toBe(1);
});
test('native/legacy locators are explicit and read compatibility never falls back', async () => {
  const native = decodeLocator('irys:devnet:' + 'a'.repeat(43)),
    legacy = decodeLocator('a'.repeat(43));
  expect(native.backend).toBe('irys');
  expect(legacy.backend).toBe('legacy-arweave');
  expect(encodeLocator(native)).toBe('irys:devnet:' + 'a'.repeat(43));
  expect(() => parseLocator({ backend: 'irys', network: 'arweave', tx_id: 'a'.repeat(43) })).toThrow();
  const urls: string[] = [],
    data = Uint8Array.of(1);
  const fetcher = Object.assign(
    async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(Buffer.from(data));
    },
    { preconnect: fetch.preconnect },
  ) as typeof fetch;
  const gateways = { native: 'https://native.invalid', legacy: 'https://legacy.invalid' };
  for (const locator of [native, legacy]) await readStorage(locator, await sha256(data), 1, gateways, fetcher);
  expect(urls).toEqual(['https://native.invalid/' + 'a'.repeat(43), 'https://legacy.invalid/' + 'a'.repeat(43)]);
});
test('protocol rejects unknown fields, malformed base64, oversized input and Mainnet', () => {
  const request = {
    schema_version: 1,
    operation_id: 'fixture',
    network: 'irys-devnet',
    content_base64: 'AQ==',
    content_sha256: 'sha256:' + '0'.repeat(64),
    tags: {},
  };
  expect(parseUploadRequest(request, 1).network).toBe('irys-devnet');
  for (const r of [
    { ...request, seed: 'secret' },
    { ...request, network: 'mainnet' },
    { ...request, content_base64: 'AR==' },
    { ...request, content_base64: 'AQI=' },
  ])
    expect(() => parseUploadRequest(r, 1)).toThrow();
});
test('durable journal atomically blocks concurrent duplicate effects and preserves prepared signed bytes', async () => {
  const dir = await mkdtemp('/tmp/opencode/permahub-provider-journal-');
  try {
    const journal = new FileWriteJournal(dir);
    await journal.initialize();
    const prepared = {
      request_sha256: 'sha256:' + '0'.repeat(64),
      tx_id: 'a'.repeat(43),
      signed_transaction_base64: 'AQ==',
      content_sha256: 'sha256:' + '1'.repeat(64),
      size: 1,
    };
    const attempts = await Promise.allSettled([journal.claim('same', prepared), journal.claim('same', prepared)]);
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((a) => a.status === 'rejected')).toHaveLength(1);
    await expect(journal.claim('same', { ...prepared, request_sha256: 'other' })).rejects.toMatchObject({
      code: 'IDEMPOTENCY_CONFLICT',
    });
    const filename = (await import('node:crypto')).createHash('sha256').update('same').digest('hex') + '.prepared.json';
    expect(JSON.parse(await readFile(join(dir, filename), 'utf8')).signed_transaction_base64).toBe('AQ==');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('PH-20 repeated verified chunk returns journal evidence without another SDK effect', async () => {
  const dir = await mkdtemp('/tmp/permahub-provider-dedup-');
  try {
    const data = Uint8Array.of(7, 8),
      f = nativeFixture(data);
    const journal = new FileWriteJournal(dir);
    await journal.initialize();
    const storage = new NativeIrysStorage(f.sdk, f.policy, journal, f.fetcher);
    const first = await storage.publish('repeated-chunk', data, await sha256(data), {});
    const events = f.events.slice();
    expect(await storage.publish('repeated-chunk', data, await sha256(data), {})).toEqual(first);
    expect(f.events).toEqual(events);
    await expect(
      storage.publish('repeated-chunk', data, await sha256(data), { scope: 'different' }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
