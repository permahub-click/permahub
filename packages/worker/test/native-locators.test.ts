import { env, fetchMock } from 'cloudflare:test';
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { encoder, gitSha, sha256, type ObjectMapping } from '@permahub/shared';
import { verifyObject, storedContent, type Env } from '../src/core';

const bindings = env as unknown as Env;
const nativeGateway = 'https://approved-devnet-gateway.example';
beforeEach(() => { fetchMock.activate(); fetchMock.disableNetConnect(); });
afterEach(() => { fetchMock.assertNoPendingInterceptors(); fetchMock.deactivate(); });
describe('explicit native object locators', () => {
  it('does not infer a network from a transaction ID or fall back to legacy reads', async () => {
    const data = encoder.encode('native object'), id = 'n'.repeat(43);
    const mapping: ObjectMapping = { git_sha1: await gitSha('blob', data), tx_id: id, object_type: 'blob', size: data.length, chunked: false, backend: 'irys', network: 'irys-devnet' };
    await expect(verifyObject(mapping, bindings)).rejects.toMatchObject({ status: 503 });
    fetchMock.get(nativeGateway).intercept({ path: `/${id}` }).reply(200, Buffer.from(data));
    expect(await verifyObject(mapping, { ...bindings, IRYS_DEVNET_GATEWAY: nativeGateway })).toEqual(data);
    await expect(storedContent(id, false, bindings, { network: 'irys-devnet' })).rejects.toMatchObject({ status: 422 });
    await expect(storedContent(id, false, bindings, { backend: 'irys', network: 'arweave' })).rejects.toMatchObject({ status: 422 });
  });
  it('keeps every chunk on the selected native network and verifies reconstructed hashes', async () => {
    const chunk = new Uint8Array(90_000).fill(7), tail = new Uint8Array(5_001).fill(9);
    const data = new Uint8Array(95_001); data.set(chunk); data.set(tail, chunk.length);
    const id = 'm'.repeat(43), first = 'a'.repeat(43), second = 'b'.repeat(43);
    const manifest = { version: 1, total_size: data.length, content_sha256: await sha256(data), chunks: [{ tx_id: first, size: chunk.length, sha256: await sha256(chunk) }, { tx_id: second, size: tail.length, sha256: await sha256(tail) }] };
    fetchMock.get(nativeGateway).intercept({ path: `/${id}` }).reply(200, JSON.stringify(manifest));
    fetchMock.get(nativeGateway).intercept({ path: `/${first}` }).reply(200, Buffer.from(chunk));
    fetchMock.get(nativeGateway).intercept({ path: `/${second}` }).reply(200, Buffer.from(tail));
    expect(await verifyObject({ git_sha1: await gitSha('blob', data), tx_id: id, object_type: 'blob', size: data.length, chunked: true, backend: 'irys', network: 'irys-devnet' }, { ...bindings, IRYS_DEVNET_GATEWAY: nativeGateway })).toEqual(data);
  });
  it('rejects native redirects and preserves historical unmarked reads', async () => {
    const id = 'x'.repeat(43);
    fetchMock.get(nativeGateway).intercept({ path: `/${id}` }).reply(302, '', { headers: { Location: `https://turbo-gateway.com/${id}` } });
    await expect(storedContent(id, false, { ...bindings, IRYS_DEVNET_GATEWAY: nativeGateway }, { backend: 'irys', network: 'irys-devnet' })).rejects.toMatchObject({ status: 502 });
    fetchMock.get('https://turbo-gateway.com').intercept({ path: `/${id}` }).reply(200, 'historical');
    expect(new TextDecoder().decode(await storedContent(id, false, bindings))).toBe('historical');
  });
});
