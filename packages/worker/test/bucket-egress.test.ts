import { env, SELF, fetchMock } from 'cloudflare:test';
import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  base64url,
  digest,
  encoder,
  fromBase64,
  gitSha,
  hex,
  privateKey,
  signEnvelope,
  type KeyFile,
  type ObjectMapping,
} from '@permahub/shared';
import { accountForLegacyOwner } from '../src/core';

const db = env.CONTROL_DB;
const registerPath = '/api/v1/bucket/objects/register';
const accountLimit = 10_737_418_240;
const globalLimit = 107_374_182_400;
const accountId = (key: KeyFile) => `acct_${key.public_key}`;
const owner = (key: KeyFile) => `ed25519:${key.public_key}`;
const month = () => new Date().toISOString().slice(0, 7);
const objectUrl = (mapping: ObjectMapping) => `https://api.permahub.click/api/v1/bucket/objects/${mapping.git_sha1}`;

async function key(seed: string): Promise<KeyFile> {
  const private_key = seed.repeat(32);
  const jwk = await crypto.subtle.exportKey('jwk', await privateKey(private_key));
  return {
    version: 1,
    algorithm: 'ed25519',
    private_key,
    public_key: hex(fromBase64(jwk.x!)),
  };
}

async function claim(signer: KeyFile): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES(?,'active',1,?)").bind(accountId(signer), now),
    db
      .prepare(
        "INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','active',?)",
      )
      .bind(`key_${signer.public_key}`, accountId(signer), signer.public_key, now),
    db.prepare('INSERT INTO legacy_owners VALUES(?,?,2)').bind(owner(signer), accountId(signer)),
  ]);
}

function gateway(mapping: ObjectMapping, data: Uint8Array, times = 1): void {
  fetchMock
    .get('https://turbo-gateway.com')
    .intercept({ path: `/${mapping.tx_id}`, method: 'GET' })
    .reply(200, Buffer.from(data))
    .times(times);
}

async function register(
  signer: KeyFile,
  data: Uint8Array,
  type: ObjectMapping['object_type'] = 'blob',
): Promise<ObjectMapping> {
  const mapping: ObjectMapping = {
    git_sha1: await gitSha(type, data),
    tx_id: base64url(await digest('SHA-256', data)),
    object_type: type,
    size: data.byteLength,
    chunked: false,
  };
  gateway(mapping, data);
  const envelope = await signEnvelope(signer, 'objects.register', registerPath, { objects: [mapping] });
  const response = await SELF.fetch(`https://api.permahub.click${registerPath}`, {
    method: 'POST',
    body: JSON.stringify(envelope),
  });
  expect(response.status, await response.text()).toBe(200);
  return mapping;
}

async function usage(signer: KeyFile): Promise<{ account: number; global: number }> {
  const [account, global] = await Promise.all([
    db
      .prepare('SELECT used_bytes FROM quota_usage_account WHERE account_id=? AND window=?')
      .bind(accountId(signer), month())
      .first<{ used_bytes: number }>(),
    db
      .prepare('SELECT used_bytes FROM quota_usage_global WHERE window=?')
      .bind(month())
      .first<{ used_bytes: number }>(),
  ]);
  return { account: account?.used_bytes ?? 0, global: global?.used_bytes ?? 0 };
}

beforeEach(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
});

afterEach(() => {
  fetchMock.assertNoPendingInterceptors();
  fetchMock.deactivate();
});

describe('Bucket object read egress', () => {
  it('charges verified raw body bytes to the uploader account and the global counter', async () => {
    const signer = await key('61');
    await claim(signer);
    const data = new Uint8Array([...encoder.encode('Bucket café 🪣\n'), 0, 255]);
    const mapping = await register(signer, data);
    expect(await usage(signer)).toEqual({ account: 0, global: 0 });

    fetchMock
      .get('https://turbo-gateway.com')
      .intercept({ path: `/${mapping.tx_id}`, method: 'GET' })
      .reply(200, Buffer.from(data), { headers: { 'Content-Length': '1' } });
    const response = await SELF.fetch(objectUrl(mapping));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Length')).toBe(String(data.byteLength));
    expect(response.headers.get('X-Git-Object-Type')).toBe('blob');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(data);
    expect(await usage(signer)).toEqual({ account: data.byteLength, global: data.byteLength });
  });

  const treeData = new Uint8Array([...encoder.encode('100644 café.txt\0'), ...new Uint8Array(20).fill(0xab)]);
  const representations: {
    type: ObjectMapping['object_type'];
    data: Uint8Array;
    payload: Record<string, unknown>;
  }[] = [
    { type: 'blob', data: Uint8Array.of(0, 128, 255), payload: { base64: 'AID_' } },
    {
      type: 'tree',
      data: treeData,
      payload: { entries: [{ mode: '100644', name: 'café.txt', sha: 'ab'.repeat(20) }] },
    },
    {
      type: 'commit',
      data: encoder.encode(`tree ${'a'.repeat(40)}\n\nCafé 🪣\n`),
      payload: { text: `tree ${'a'.repeat(40)}\n\nCafé 🪣\n` },
    },
    {
      type: 'tag',
      data: encoder.encode(`object ${'a'.repeat(40)}\ntype blob\ntag café\n\n🪣\n`),
      payload: { text: `object ${'a'.repeat(40)}\ntype blob\ntag café\n\n🪣\n` },
    },
  ];

  it.each(representations)('charges the serialized JSON body for a $type read', async ({ type, data, payload }) => {
    const signer = await key('62');
    await claim(signer);
    const mapping = await register(signer, data, type);
    gateway(mapping, data);
    const response = await SELF.fetch(`${objectUrl(mapping)}?format=json`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('application/json');
    const body = new Uint8Array(await response.arrayBuffer());
    expect(JSON.parse(new TextDecoder().decode(body))).toEqual({
      git_sha1: mapping.git_sha1,
      type,
      size: data.byteLength,
      ...payload,
    });
    expect(body.byteLength).toBeGreaterThan(data.byteLength);
    expect(await usage(signer)).toEqual({ account: body.byteLength, global: body.byteLength });
  });

  it('keeps HEAD responses bodyless without charging raw or JSON reads', async () => {
    const signer = await key('63');
    await claim(signer);
    const data = encoder.encode('head-only bucket object');
    const mapping = await register(signer, data);
    gateway(mapping, data, 2);
    for (const suffix of ['', '?format=json']) {
      const response = await SELF.fetch(objectUrl(mapping) + suffix, { method: 'HEAD' });
      expect(response.status).toBe(200);
      expect((await response.arrayBuffer()).byteLength).toBe(0);
    }
    expect(await usage(signer)).toEqual({ account: 0, global: 0 });
    expect(await db.prepare('SELECT COUNT(*) AS count FROM quota_usage_account').first()).toEqual({ count: 0 });
    expect(await db.prepare('SELECT COUNT(*) AS count FROM quota_usage_global').first()).toEqual({ count: 0 });
  });

  it('does not charge invalid, missing, corrupt, or failed object reads', async () => {
    const signer = await key('64');
    await claim(signer);
    const invalid = await SELF.fetch('https://api.permahub.click/api/v1/bucket/objects/not-a-sha');
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: 'Invalid Git object ID' });
    const missing = await SELF.fetch(`https://api.permahub.click/api/v1/bucket/objects/${'a'.repeat(40)}`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'Git object not found' });

    const data = encoder.encode('integrity-checked read');
    const mapping = await register(signer, data);
    gateway(mapping, new Uint8Array(data.byteLength).fill(1));
    const corrupt = await SELF.fetch(objectUrl(mapping));
    expect(corrupt.status).toBe(422);
    expect(await corrupt.json()).toEqual({ error: 'Git object integrity check failed' });

    fetchMock
      .get('https://turbo-gateway.com')
      .intercept({ path: `/${mapping.tx_id}`, method: 'GET' })
      .reply(503, 'unavailable');
    const unavailable = await SELF.fetch(`${objectUrl(mapping)}?format=json`);
    expect(unavailable.status).toBe(502);
    expect(await unavailable.json()).toEqual({ error: 'Gateway returned 503' });
    expect(await usage(signer)).toEqual({ account: 0, global: 0 });
  });

  it('uses the first registered owner despite duplicate registrations and reader-supplied identities', async () => {
    const uploader = await key('65');
    const reader = await key('66');
    await claim(uploader);
    await claim(reader);
    const data = encoder.encode('shared bucket object');
    const mapping = await register(uploader, data);
    expect(await register(reader, data)).toEqual(mapping);
    gateway(mapping, data);
    const url = new URL(objectUrl(mapping));
    url.searchParams.set('owner', owner(reader));
    url.searchParams.set('account_id', accountId(reader));
    const response = await SELF.fetch(url, {
      headers: { 'X-Permahub-Owner': owner(reader), 'X-Permahub-Account-Id': accountId(reader) },
    });
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(data);
    expect(await usage(uploader)).toEqual({ account: data.byteLength, global: data.byteLength });
    expect(await usage(reader)).toEqual({ account: 0, global: data.byteLength });
  });

  it('keeps attribution on the legacy owner account after its signing key is rotated', async () => {
    const original = await key('67');
    const replacement = await key('68');
    await claim(original);
    const data = encoder.encode('bucket object surviving key rotation');
    const mapping = await register(original, data);
    const now = Math.floor(Date.now() / 1000);
    await db.batch([
      db.prepare('UPDATE accounts SET auth_version=2 WHERE id=?').bind(accountId(original)),
      db
        .prepare("UPDATE account_keys SET status='revoked',revoked_at=? WHERE id=?")
        .bind(now, `key_${original.public_key}`),
      db
        .prepare(
          "INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','active',?)",
        )
        .bind(`key_${replacement.public_key}`, accountId(original), replacement.public_key, now),
    ]);
    gateway(mapping, data);
    const response = await SELF.fetch(objectUrl(mapping));
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(data);
    expect(await usage(original)).toEqual({ account: data.byteLength, global: data.byteLength });
  });

  it('attributes additional-key uploads to their registered account before and after revocation', async () => {
    const canonical = await key('6b');
    const additional = await key('6c');
    await claim(canonical);
    const now = Math.floor(Date.now() / 1000);
    await db
      .prepare(
        "INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','active',?)",
      )
      .bind(`key_${additional.public_key}`, accountId(canonical), additional.public_key, now)
      .run();
    const data = encoder.encode('uploaded by an additional registered account key');
    const mapping = await register(additional, data);
    gateway(mapping, data, 2);
    const active = await SELF.fetch(objectUrl(mapping));
    expect(active.status).toBe(200);
    expect(new Uint8Array(await active.arrayBuffer())).toEqual(data);
    expect(await usage(canonical)).toEqual({ account: data.byteLength, global: data.byteLength });

    await db.batch([
      db
        .prepare("UPDATE account_keys SET status='revoked',revoked_at=? WHERE id=?")
        .bind(now, `key_${additional.public_key}`),
      db.prepare("UPDATE accounts SET status='suspended' WHERE id=?").bind(accountId(canonical)),
    ]);
    const historical = await SELF.fetch(objectUrl(mapping));
    expect(historical.status).toBe(200);
    expect(new Uint8Array(await historical.arrayBuffer())).toEqual(data);
    expect(await usage(canonical)).toEqual({ account: data.byteLength * 2, global: data.byteLength * 2 });
    const envelope = await signEnvelope(additional, 'objects.register', registerPath, { objects: [mapping] });
    const deniedWrite = await SELF.fetch(`https://api.permahub.click${registerPath}`, {
      method: 'POST',
      body: JSON.stringify(envelope),
    });
    expect(deniedWrite.status).toBe(403);
    expect(await deniedWrite.json()).toEqual({
      error: 'Legacy owner key is no longer authorized; use a current v2 key',
    });
  });

  it('preserves canonical owner precedence and refuses malformed owner strings', async () => {
    const canonical = await key('6d');
    const other = await key('6e');
    const registered = await key('6f');
    await claim(canonical);
    await claim(other);
    await db
      .prepare(
        "INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','active',?)",
      )
      .bind(`key_${registered.public_key}`, accountId(other), registered.public_key, Math.floor(Date.now() / 1000))
      .run();
    await db
      .prepare('UPDATE legacy_owners SET owner=? WHERE account_id=?')
      .bind(owner(registered), accountId(canonical))
      .run();
    const session = db.withSession('first-primary');
    expect(await accountForLegacyOwner(session, owner(registered))).toBe(accountId(canonical));
    for (const invalid of [
      registered.public_key,
      `ed25519X${registered.public_key}`,
      `ed25519:${registered.public_key.toUpperCase()}`,
    ]) {
      expect(await accountForLegacyOwner(session, invalid)).toBeNull();
    }
    expect(await accountForLegacyOwner(session, `ed25519:${'f'.repeat(64)}`)).toBeNull();
  });

  it('charges unclaimed objects globally and adds account attribution once their owner is claimed', async () => {
    const signer = await key('69');
    const data = encoder.encode('legacy unclaimed bucket object');
    const mapping = await register(signer, data);
    gateway(mapping, data, 2);
    const unclaimed = await SELF.fetch(objectUrl(mapping));
    expect(unclaimed.status).toBe(200);
    expect(new Uint8Array(await unclaimed.arrayBuffer())).toEqual(data);
    expect(await usage(signer)).toEqual({ account: 0, global: data.byteLength });
    await claim(signer);
    const claimed = await SELF.fetch(objectUrl(mapping));
    expect(claimed.status).toBe(200);
    expect(new Uint8Array(await claimed.arrayBuffer())).toEqual(data);
    expect(await usage(signer)).toEqual({ account: data.byteLength, global: data.byteLength * 2 });
  });

  it.each(['account', 'global'] as const)(
    'rejects over-limit %s reads without incrementing either counter',
    async (scope) => {
      const signer = await key('6a');
      await claim(signer);
      const data = encoder.encode('quota-limited bucket read');
      const mapping = await register(signer, data);
      const accountBefore = scope === 'account' ? accountLimit - data.byteLength + 1 : 17;
      const globalBefore = scope === 'global' ? globalLimit - data.byteLength + 1 : 29;
      const now = Math.floor(Date.now() / 1000);
      await db.batch([
        db
          .prepare('INSERT INTO quota_usage_account VALUES(?,?,?,?)')
          .bind(accountId(signer), month(), accountBefore, now),
        db.prepare('INSERT INTO quota_usage_global VALUES(?,?,?)').bind(month(), globalBefore, now),
      ]);
      gateway(mapping, data);
      const response = await SELF.fetch(objectUrl(mapping));
      expect(response.status).toBe(429);
      expect(await response.json()).toMatchObject({
        error: { code: 'QUOTA_EXCEEDED', scope, limit: scope === 'account' ? accountLimit : globalLimit },
      });
      expect(await usage(signer)).toEqual({ account: accountBefore, global: globalBefore });
      expect(await db.prepare('SELECT COUNT(*) AS count FROM quota_usage_guards').first()).toEqual({ count: 0 });
    },
  );
});
