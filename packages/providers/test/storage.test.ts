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
    if (kind === 'price') {
      f.policy.max_price_atomic = '1';
      f.sdk.createTransaction = () => {
        const tx = nativeFixture(data).sdk.createTransaction(Buffer.from(data), { tags: [] });
        tx.getPrice = async () => ({ toFixed: () => '2' });
        return tx;
      };
    }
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

test('zero-spend small uploads never query price or balance and reject oversized signed envelopes', async () => {
  const { admitNativeTransaction } = await import('../src/storage');
  const f = nativeFixture(Uint8Array.of(1));
  f.policy.max_price_atomic = '0';
  const tx = f.sdk.createTransaction(Buffer.from([1]), { tags: [] });
  await tx.sign();
  tx.getPrice = async () => {
    throw new Error('Price must not be queried');
  };
  f.sdk.getBalance = async () => {
    throw new Error('Balance must not be queried');
  };
  tx.getRaw = () => new Uint8Array(100_000);
  await admitNativeTransaction(f.sdk, f.policy, tx);
  tx.getRaw = () => new Uint8Array(100_001);
  await expect(admitNativeTransaction(f.sdk, f.policy, tx)).rejects.toMatchObject({ code: 'POLICY_REJECTED' });
});

test('Free plan rejects a paid operator configuration before reading a signer or contacting the SDK', async () => {
  const { publishFromEnvironment } = await import('../src/uploader');
  const f = nativeFixture(Uint8Array.of(1));
  await expect(
    publishFromEnvironment(
      {},
      {
        requireFree: true,
        configuration: {
          policy: f.policy,
          rpc_url: 'https://rpc.invalid',
          upload_key_file: '/nonexistent/key.json',
          journal_directory: '/nonexistent/journal',
        },
      },
    ),
  ).rejects.toMatchObject({ code: 'POLICY_REJECTED' });
});

test('lost upload acknowledgement reconciles the same receipt with no second upload', async () => {
  const data = Uint8Array.of(2),
    f = nativeFixture(data);
  const create = f.sdk.createTransaction.bind(f.sdk);
  let uploads = 0,
    lookups = 0;
  f.sdk.createTransaction = (bytes, options) => {
    const tx = create(bytes, options);
    tx.upload = async () => {
      uploads++;
      throw new Error('Lost acknowledgement');
    };
    return tx;
  };
  f.sdk.getReceipt = async (id) => {
    lookups++;
    expect(id).toBe(f.proof.id);
    return f.proof;
  };
  const result = await new NativeIrysStorage(f.sdk, f.policy, f.journal, f.fetcher).publish(
    'lost-ack-reconciled',
    data,
    await sha256(data),
    {},
  );
  expect(result.verification).toBe('receipt_signature_and_readback');
  expect(uploads).toBe(1);
  expect(lookups).toBe(1);
});

test('every free signed size round-trips through a restarted file journal without a second upload', async () => {
  const dir = await mkdtemp('/tmp/permahub-roundtrip-');
  try {
    const data = Uint8Array.of(42),
      hash = await sha256(data);
    for (const size of [
      1,
      48_000,
      49_152,
      65_536,
      90_000,
      95_000,
      100_000,
      ...Array.from({ length: 16 }, (_, i) => 2 + ((i * 7919) % 100000)),
    ]) {
      const f = nativeFixture(data);
      f.policy.max_price_atomic = '0';
      f.transaction.getRaw = () => new Uint8Array(size);
      const publish = () =>
        new NativeIrysStorage(f.sdk, f.policy, new FileWriteJournal(dir), f.fetcher).publish(
          'size-' + size,
          data,
          hash,
          {},
        );
      const first = await publish();
      expect(await publish()).toEqual(first);
      expect(f.events.filter((e) => e === 'upload')).toHaveLength(1);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('restart after lost response only queries the original receipt and verifies readback', async () => {
  const dir = await mkdtemp('/tmp/permahub-recovery-');
  try {
    const data = new Uint8Array(90_000),
      hash = await sha256(data),
      f = nativeFixture(data);
    f.policy.max_price_atomic = '0';
    f.transaction.getRaw = () => new Uint8Array(90_400);
    f.transaction.upload = async () => {
      f.events.push('upload');
      throw Error('lost');
    };
    const publish = () =>
      new NativeIrysStorage(f.sdk, f.policy, new FileWriteJournal(dir), f.fetcher).publish('restart', data, hash, {});
    await expect(publish()).rejects.toMatchObject({ outcome: 'unknown' });
    f.sdk.getReceipt = async () => {
      throw Error('404');
    };
    await expect(publish()).rejects.toMatchObject({ outcome: 'unknown' });
    f.sdk.getReceipt = async (id) => {
      expect(id).toBe(f.proof.id);
      return f.proof;
    };
    const result = await publish();
    expect(await publish()).toEqual(result);
    expect(f.events).toEqual(['sign', 'upload', 'verify', 'readback']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('reconcile without durable evidence cannot even construct an SDK', async () => {
  const data = Uint8Array.of(42),
    f = nativeFixture(data);
  const storage = new NativeIrysStorage(
    async () => {
      throw Error('unexpected SDK access');
    },
    f.policy,
    f.journal,
    f.fetcher,
  );
  await expect(storage.publish('missing', data, await sha256(data), {}, true)).rejects.toMatchObject({
    code: 'OUTCOME_UNKNOWN',
  });
  expect(f.events).toEqual([]);
});

test('free policy rejects excess normalized UTF-8 tags before signing', async () => {
  const data = Uint8Array.of(42),
    f = nativeFixture(data);
  for (const tags of [
    { note: 'ệ'.repeat(1350) },
    Object.fromEntries(Array.from({ length: 126 }, (_, i) => [String(i), 'a'])),
  ]) {
    await expect(
      new NativeIrysStorage(f.sdk, f.policy, f.journal, f.fetcher).publish('tags', data, await sha256(data), tags),
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  }
  expect(f.events).toEqual([]);
});

test('402 and 429 never fall back to paid submission or a second upload', async () => {
  for (const [message, code] of [
    ['402 error: funds', 'FUNDING_REQUIRED'],
    ['whilst uploading Irys transaction: 429 busy', 'RATE_LIMITED'],
  ] as const) {
    const data = Uint8Array.of(42),
      f = nativeFixture(data);
    f.policy.max_price_atomic = '0';
    f.transaction.upload = async () => {
      f.events.push('upload');
      throw Error(message);
    };
    await expect(
      new NativeIrysStorage(f.sdk, f.policy, f.journal, f.fetcher).publish('limit', data, await sha256(data), {}),
    ).rejects.toMatchObject({ code, outcome: 'unknown' });
    expect(f.events).toEqual(['sign', 'claim', 'upload']);
  }
});

test('shared pacing serializes independent connections', async () => {
  const { waitForUploadSlot } = await import('../src/free-upload');
  const dir = await mkdtemp('/tmp/permahub-pacing-');
  try {
    const start = Date.now();
    await Promise.all(Array.from({ length: 3 }, () => waitForUploadSlot(join(dir, 'rate.sqlite'))));
    expect(Date.now() - start).toBeGreaterThanOrEqual(500);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('prepared JSON limits are symmetric and never weaken private file checks', async () => {
  const { readPrivateJson } = await import('../src/uploader');
  const { writeFile, chmod, symlink } = await import('node:fs/promises');
  const dir = await mkdtemp('/tmp/permahub-private-'),
    path = join(dir, 'data');
  try {
    for (const size of [65535, 65536, 65537, 120798, 262144, 262145]) {
      const data = 'a'.repeat(size - 2);
      await writeFile(path, JSON.stringify(data), { mode: 0o600 });
      for (const kind of ['private', 'verified', 'prepared'] as const) {
        if (size <= (kind === 'prepared' ? 262144 : 65536)) expect(await readPrivateJson(path, kind)).toBe(data);
        else await expect(readPrivateJson(path, kind)).rejects.toThrow('too large');
      }
    }
    await writeFile(path, '{}');
    await chmod(path, 0o644);
    await expect(readPrivateJson(path, 'prepared')).rejects.toThrow('permissions');
    await chmod(path, 0o600);
    await symlink(path, join(dir, 'alias'));
    await expect(readPrivateJson(join(dir, 'alias'), 'prepared')).rejects.toThrow();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('all free envelope lengths fit the reader and one byte past the write bound publishes nothing', async () => {
  const dir = await mkdtemp('/tmp/permahub-write-bound-');
  try {
    const journal = new FileWriteJournal(dir);
    const prepared = {
      tx_id: 'z'.repeat(44),
      signed_transaction_base64: '',
      size: 95000,
      request_sha256: 'sha256:' + 'f'.repeat(64),
      content_sha256: 'sha256:' + 'f'.repeat(64),
    };
    const fixed = Buffer.byteLength(JSON.stringify(prepared));
    for (let raw = 0; raw <= 100_000; raw++) {
      const encoded = fixed + 4 * Math.ceil(raw / 3);
      if (encoded > 262144) throw Error('Counterexample: ' + raw);
    }
    const oversized = { ...prepared, signed_transaction_base64: 'a'.repeat(262145 - fixed) };
    await expect(journal.claim('bound', oversized)).rejects.toMatchObject({ code: 'JOURNAL_TOO_LARGE' });
    expect(await journal.lookup('bound', prepared.request_sha256)).toBeUndefined();
    const valid = { ...prepared, signed_transaction_base64: Buffer.alloc(100_000).toString('base64') };
    await journal.claim('bound', valid);
    expect(await journal.lookup('bound', prepared.request_sha256)).toEqual(valid);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('permuting tags preserves the request identity and a verified hit never loads the SDK', async () => {
  const dir = await mkdtemp('/tmp/permahub-identity-');
  try {
    const data = Uint8Array.of(5),
      f = nativeFixture(data),
      hash = await sha256(data);
    const journal = new FileWriteJournal(dir);
    const tags = { Alpha: 'x', Beta: 'y', Module: 'Bucket' };
    const first = await new NativeIrysStorage(f.sdk, f.policy, journal, f.fetcher).publish('fixture', data, hash, tags);
    const cached = new NativeIrysStorage(
      async () => {
        throw Error('cache must not load SDK');
      },
      f.policy,
      journal,
    );
    const entries = Object.entries(tags);
    for (let i = 0; i < entries.length; i++) {
      entries.push(entries.shift()!);
      for (const order of [entries, [...entries].reverse()]) {
        expect(await cached.publish('fixture', data, hash, Object.fromEntries(order), true)).toEqual(first);
      }
    }
    f.policy.receipt_public_keys = ['q'.repeat(683)];
    await expect(cached.publish('fixture', data, hash, tags, true)).rejects.toMatchObject({
      code: 'INTEGRITY_MISMATCH',
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
