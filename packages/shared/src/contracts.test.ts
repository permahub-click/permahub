import { describe, test, expect, spyOn } from 'bun:test';
import { canonicalize, dataItem, digest, hex, base64url, privateKey, publicKey, signingMessage, signEnvelope, verifyEnvelope, reconstruct, sha256, encoder, validRef, previewName, normalizeDomain, flashNamespace, availableFlashNamespace, systemDomainOwner, cloudAlias, type KeyFile, type ChunkManifest } from './index';
const seed = '07'.repeat(32);
async function testKey(): Promise<KeyFile> {
  const jwk = await crypto.subtle.exportKey('jwk', await privateKey(seed));
  const pub = Uint8Array.from(atob(jwk.x!.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  return { version: 1, algorithm: 'ed25519', private_key: seed, public_key: hex(pub) };
}
describe('Cross-package contracts', () => {
  test('FlashNS normalizes bare labels and arbitrary ASCII domains consistently', () => {
    expect(normalizeDomain('Preview')).toBe('preview.permahub.click');
    for (const name of ['myapp.bernie', 'portal.hackon', 'demo.web3', 'preview.permahub.click']) expect(normalizeDomain(name.toUpperCase() + '.')).toBe(name);
    for (const name of ['', '.bernie', 'a..bernie', '-a.bernie', 'a-.bernie', 'https://myapp.bernie', 'a/b.bernie', 'a_b.bernie', 'münchen.bernie', `${'a'.repeat(64)}.bernie`, `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}`]) expect(() => normalizeDomain(name)).toThrow();
    expect(normalizeDomain(`${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`).length).toBe(253);
  });
  test('namespace authorization rejects public/unknown suffixes and requires independent authenticated root denial', async () => {
    for (const name of ['example.com', 'nonexistent.co.uk', 'unknown.random', 'permahub.click.evil', 'a..bernie']) expect(flashNamespace(name)).toBe(false);
    for (const name of ['myapp.bernie', 'preview.permahub', 'portal.hackon', 'demo.web3', 'preview']) expect(flashNamespace(name)).toBe(true);
    const fetch = spyOn(globalThis, 'fetch');
    try {
      for (const result of [{ Status: 0, Answer: [{ type: 2 }] }, { Status: 2 }, { Status: 3 }, { Status: 3, AD: true, Authority: [{ name: 'bernie.', type: 6 }] }]) {
        fetch.mockResolvedValue(Response.json(result));
        expect(await availableFlashNamespace('myapp.bernie')).toBe(false);
      }
      fetch.mockRejectedValue(new Error('offline'));
      expect(await availableFlashNamespace('myapp.bernie')).toBe(false);
      fetch.mockResolvedValue(Response.json({ Status: 3, AD: true, Authority: [{ name: '.', type: 6 }] }));
      expect(await availableFlashNamespace('myapp.bernie')).toBe(true);
      expect(String(fetch.mock.calls.at(-1)![0])).toBe('https://1.1.1.1/dns-query?name=bernie.&type=NS');
      fetch.mockClear();
      expect(await availableFlashNamespace('example.com')).toBe(false);
      expect(await availableFlashNamespace('preview.permahub.click')).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });
  test('system domains require the exact configured public owner', () => {
    const owner = `ed25519:${'a'.repeat(64)}`;
    expect(systemDomainOwner('permahub.click', owner)).toBe(false);
    expect(systemDomainOwner('www.permahub.click', owner, 'invalid')).toBe(false);
    expect(systemDomainOwner('permahub.click', owner, `ed25519:${'b'.repeat(64)}`)).toBe(false);
    expect(systemDomainOwner('permahub.click', owner, owner)).toBe(true);
    expect(systemDomainOwner('dashboard.permahub.click', owner, owner)).toBe(false);
  });
  test('Cloud aliases preserve Permahub subdomains and map custom TLDs', () => {
    expect(cloudAlias('weare.permahub')).toBe('weare.permahub.click');
    expect(cloudAlias('MyApp.Bernie.')).toBe('myapp--bernie.permahub.click');
    expect(cloudAlias('preview-custom.permahub.click')).toBe('preview-custom.permahub.click');
    expect(() => cloudAlias(`${'a'.repeat(63)}.${'b'.repeat(63)}.bernie`)).toThrow();
  });
  test('JCS uses UTF-16 sorting, ECMAScript numbers, and rejects invalid I-JSON', () => {
    expect(canonicalize({ z: 1, a: 'hello' })).toBe('{"a":"hello","z":1}');
    expect(canonicalize([1e30, 4.5, 0.002, 1e-27, -0])).toBe('[1e+30,4.5,0.002,1e-27,0]');
    expect(canonicalize({ '': 2, '😀': 1 })).toBe('{"😀":1,"":2}');
    expect(() => canonicalize(NaN)).toThrow(); expect(() => canonicalize('\ud800')).toThrow(); expect(() => canonicalize(undefined)).toThrow();
  });
  test('JCS omits undefined object properties recursively while preserving JSON values and sorting', () => {
    expect(canonicalize({ z: undefined, c: null, b: false, a: 0, d: '' })).toBe('{"a":0,"b":false,"c":null,"d":""}');
    expect(canonicalize({ z: undefined, nested: { z: 1, a: undefined }, items: [{ z: undefined, a: 2 }, {}] })).toBe('{"items":[{"a":2},{}],"nested":{"z":1}}');
    expect(canonicalize({ omitted: undefined })).toBe('{}');
    expect(() => canonicalize([undefined])).toThrow('Unsupported JSON value');
    expect(() => canonicalize({ invalid: () => {} })).toThrow('Unsupported JSON value');
  });
  test('JCS accepts null-prototype path maps without losing special filenames', () => {
    const paths = Object.create(null);
    paths['__proto__'] = { id: 'asset', chunked: false, optional: undefined };
    expect(canonicalize({ paths })).toBe('{"paths":{"__proto__":{"chunked":false,"id":"asset"}}}');
    expect(canonicalize(Object.assign(Object.create(null), { optional: undefined }))).toBe('{}');
    expect(() => canonicalize(new Array(2))).toThrow('typeof=undefined');
  });
  test('JCS logs unsupported types and constructors without logging values or invoking constructor getters', () => {
    class Custom {}
    const log = spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const [value, type, constructor] of [[undefined, 'undefined', 'none'], [1n, 'bigint', 'BigInt'], [Symbol('secret'), 'symbol', 'Symbol'], [new Date(), 'object', 'Date'], [new Map(), 'object', 'Map'], [new Set(), 'object', 'Set'], [new Uint8Array(1), 'object', 'Uint8Array'], [new Custom(), 'object', 'Custom']] as const) {
        const message = `Unsupported JSON value (typeof=${type}, constructor=${constructor})`;
        expect(() => canonicalize(value)).toThrow(message);
        expect(log).toHaveBeenLastCalledWith(message);
      }
      const value = new Custom();
      Object.defineProperty(value, 'constructor', { get() { throw new Error('constructor getter invoked'); } });
      expect(() => canonicalize(value)).toThrow('constructor=Custom');
    } finally { log.mockRestore(); }
  });
  test('Signed payloads snapshot JSON-safe dictionaries before hashing and serialization', async () => {
    const payload = Object.assign(Object.create(null), { project: 'test', optional: undefined, nested: Object.assign(Object.create(null), { branch: 'main', optional: undefined }) });
    const envelope = await signEnvelope(await testKey(), 'deploy', '/api/v1/deploy', payload);
    payload.project = 'changed after signing';
    expect(envelope.payload).toEqual({ project: 'test', nested: { branch: 'main' } });
    expect(Object.getPrototypeOf(envelope.payload)).toBe(Object.prototype);
    expect(Object.hasOwn(envelope.payload, 'optional')).toBe(false);
    await verifyEnvelope(JSON.parse(JSON.stringify(envelope)), 'deploy', '/api/v1/deploy');
    await expect(signEnvelope(await testKey(), 'deploy', '/api/v1/deploy', { unsupported: new Date() })).rejects.toThrow('constructor=Date');
  });
  test('Signed envelopes with undefined properties verify after JSON serialization', async () => {
    const payload = { project: 'test', optional: undefined, nested: { branch: 'main', optional: undefined } };
    const envelope = await signEnvelope(await testKey(), 'deploy', '/api/v1/deploy', payload);
    const serialized = JSON.parse(JSON.stringify(envelope));
    expect(serialized.payload).toEqual({ project: 'test', nested: { branch: 'main' } });
    expect(envelope.payload_sha256).toBe(await sha256(encoder.encode(canonicalize(serialized.payload))));
    await verifyEnvelope(serialized, 'deploy', '/api/v1/deploy');
  });
  test('Signed envelopes enforce owner, action, target, freshness, UUID and payload', async () => {
    const e = await signEnvelope(await testKey(), 'deploy', '/api/v1/deploy', { project: 'test', branch: 'main' });
    await verifyEnvelope(e, 'deploy', '/api/v1/deploy');
    for (const changed of [{ ...e, payload: { project: 'other' } }, { ...e, nonce: 'invalid' }, { ...e, owner: e.owner.toUpperCase() }, { ...e, signature: '00'.repeat(64) }]) expect(verifyEnvelope(changed, 'deploy', '/api/v1/deploy')).rejects.toThrow();
    expect(verifyEnvelope(e, 'flashns', '/api/v1/deploy')).rejects.toThrow();
    expect(verifyEnvelope(e, 'deploy', '/api/v1/deploy', e.timestamp + 301)).rejects.toThrow();
    expect(verifyEnvelope(e, 'deploy', '/api/v1/deploy', e.timestamp - 31)).rejects.toThrow();
    await verifyEnvelope(e, 'deploy', '/api/v1/deploy', e.timestamp + 300);
    expect(new TextDecoder().decode(signingMessage(e)).endsWith('\n')).toBe(true);
  });
  test('ANS-104 type 2 binary layout and deterministic ID', async () => {
    const key = await testKey(), data = encoder.encode('hello');
    const item = await dataItem(data, key, { 'App-Name': 'Permahub' });
    expect(item.raw.slice(0, 2)).toEqual(Uint8Array.of(2, 0));
    expect(item.raw.slice(98, 100)).toEqual(Uint8Array.of(0, 0));
    expect(item.id).toBe(base64url(await digest('SHA-256', item.raw.slice(2, 66))));
    expect(item.raw.slice(-5)).toEqual(data);
    expect(await dataItem(data, key, { 'App-Name': 'Permahub' })).toEqual(item);
    expect(item.id).toBe('XjLUVHjdLE7adZedkcj0s17u8tDEd0FovjShqXGWSnc');
  });
  test('Chunk reconstruction is exact and rejects corruption, reordering and bad metadata', async () => {
    const content = Uint8Array.from({ length: 180_001 }, (_, i) => i % 251), store = new Map<string, Uint8Array>();
    const manifest: ChunkManifest = { version: 1, total_size: content.length, content_sha256: await sha256(content), chunks: [] };
    for (let offset = 0; offset < content.length; offset += 90_000) { const chunk = content.slice(offset, offset + 90_000), id = base64url(await digest('SHA-256', chunk)); store.set(id, chunk); manifest.chunks.push({ tx_id: id, size: chunk.length, sha256: await sha256(chunk) }); }
    expect(await reconstruct(manifest, async id => store.get(id)!)).toEqual(content);
    await expect(reconstruct({ ...manifest, chunks: [...manifest.chunks].reverse() }, async id => store.get(id)!)).rejects.toThrow();
    await expect(reconstruct(manifest, async () => new Uint8Array())).rejects.toThrow();
    await expect(reconstruct({ ...manifest, content_sha256: '0'.repeat(64) }, async id => store.get(id)!)).rejects.toThrow();
  });
  test('Git refs and preview labels reject ambiguous or unsafe names', () => {
    expect(validRef('refs/heads/feature/test')).toBe(true); expect(validRef('refs/tags/v1')).toBe(true);
    for (const name of ['HEAD', 'refs/heads/a..b', 'refs/heads/.hidden', 'refs/heads/x.lock', 'refs/heads/a b', 'refs/heads/a@{b', 'refs/heads/a//b']) expect(validRef(name)).toBe(false);
    expect(previewName('feature/auth', 'web')).toBe('feature-auth-web');
  });
});
