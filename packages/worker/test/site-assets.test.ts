import { canonicalize, CHUNK_SIZE, encoder, sha256 } from '@permahub/shared';
import { describe, expect, it, vi } from 'vitest';
import { readPublishedSiteAsset } from '../src/modules/products/site-assets';
import { createNativeDevnetReadbackPort } from '../src/modules/products/readback';
const origin = 'https://gateway.example.test';
const locator = (name: string) => name.repeat(43);
const byteStream = (data: Uint8Array) => new Response(new Uint8Array(data));
async function fixture() {
  const content = encoder.encode('a'.repeat(CHUNK_SIZE) + 'b'.repeat(9000));
  const chunks = [content.slice(0, CHUNK_SIZE), content.slice(CHUNK_SIZE)];
  const manifest = {
    version: 1, total_size: content.length, content_sha256: await sha256(content),
    chunks: await Promise.all(chunks.map(async (data, i) => ({
      tx_id: locator(i ? 'C' : 'B'), size:data.length, sha256:await sha256(data),
    }))),
  };
  const contentMap = new Map<string, Uint8Array>([
    [locator('A'), encoder.encode(JSON.stringify(manifest))], [locator('B'), chunks[0]!], [locator('C'), chunks[1]!],
  ]);
  const fetcher = vi.fn(async (url: string) => {
    const address = new URL(url);
    if (address.origin !== origin) throw new Error('Unapproved fixture origin');
    const value = contentMap.get(address.pathname.slice(1));
    return value ? byteStream(value) : new Response(null,{status:404});
  });
  return { contentMap, content, fetcher, asset:{path:'index.html',locator:'chunks_' + locator('A'),size:content.length,sha256:manifest.content_sha256} };
}
describe('native Site asset reads', () => {
  it('reconstructs bounded native chunked assets and verifies the complete bytes', async () => {
    const { content, fetcher, asset } = await fixture();
    const providerFetch = fetcher as unknown as typeof fetch;
    await expect(readPublishedSiteAsset(origin,asset,providerFetch)).resolves.toEqual(content);
    expect(fetcher).toHaveBeenCalledTimes(3);
    const verify = createNativeDevnetReadbackPort({network:'irys-devnet',gateway:origin,fetcher:providerFetch});
    const manifestSha256 = await sha256(encoder.encode(canonicalize([asset])));
    const result = await verify.verifyGeneration!({accountId:'acct_demo',generationId:'generation_demo',
      manifestSha256,scope:'site-assets',contents:[asset]});
    expect(result.readbackSummary?.total_bytes).toBe(content.length);
    await expect(verify.verifyGeneration!({accountId:'acct_demo',generationId:'generation_demo',
      manifestSha256,scope:'objects',contents:[asset]})).rejects.toMatchObject({code:'ARTIFACT_INVALID'});
  });
  it('does not use data from a chunk with a mismatched digest', async () => {
    const { contentMap, fetcher, asset } = await fixture();
    contentMap.set(locator('C'), encoder.encode('z'.repeat(9000)));
    await expect(readPublishedSiteAsset(origin,asset,fetcher as unknown as typeof fetch)).rejects.toThrow('integrity');
  });
  it('reads raw objects larger than the Git upload limit under the separate Site serving budget', async () => {
    const { contentMap, content, fetcher, asset } = await fixture();
    contentMap.set(locator('D'),content);
    await expect(readPublishedSiteAsset(origin,{...asset,locator:locator('D')},fetcher as unknown as typeof fetch)).resolves.toEqual(content);
  });
});
