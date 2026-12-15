import { CHUNK_SIZE, DIRECT_LIMIT, fetchNativeGateway, reconstruct, sha256, TX_RE } from '@permahub/shared';
import { boundedBody } from '../../core';

export const MAX_SITE_CHUNKED_BYTES = 1_600_000;
export const MAX_SITE_RAW_BYTES = 8 * 1024 * 1024;
export const MAX_SITE_CHUNKS = 20;
export const siteChunkLocator = (value: string): string | undefined =>
  value.startsWith('chunks_') && TX_RE.test(value.slice(7)) ? value.slice(7) : undefined;

/** Reconstruct from the operator-configured Devnet origin only. The trusted
 * generation binds the exact final size and digest, not just the chunk list. */
export async function readPublishedSiteAsset(
  gateway: string,
  asset: { locator: string; size: number; sha256: string },
  fetcher = fetch,
  signal = AbortSignal.timeout(30_000),
): Promise<Uint8Array<ArrayBuffer>> {
  const chunk = siteChunkLocator(asset.locator);
  if (
    !Number.isSafeInteger(asset.size) ||
    asset.size < 0 ||
    asset.size > (chunk ? MAX_SITE_CHUNKED_BYTES : MAX_SITE_RAW_BYTES) ||
    !(chunk || TX_RE.test(asset.locator))
  )
    throw new Error('Unsupported Site asset locator or size');
  const fetchBytes = async (id: string, limit: number) => {
    if (signal.aborted) throw new Error('Static Site asset read timed out');
    const response = await fetchNativeGateway(gateway, id, fetcher, signal);
    return boundedBody(response, limit);
  };
  let raw: Uint8Array;
  if (chunk) {
    if (asset.size <= DIRECT_LIMIT || Math.ceil(asset.size / CHUNK_SIZE) > MAX_SITE_CHUNKS)
      throw new Error('Invalid chunked Site asset size');
    const manifest: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(await fetchBytes(chunk, DIRECT_LIMIT)),
    );
    if (!manifest || typeof manifest !== 'object' || !('total_size' in manifest) || manifest.total_size !== asset.size)
      throw new Error('Chunk manifest size does not match the Site asset');
    raw = await reconstruct(manifest, (id) => fetchBytes(id, CHUNK_SIZE), asset.size);
  } else raw = await fetchBytes(asset.locator, asset.size);
  if (raw.length !== asset.size || (await sha256(raw)) !== asset.sha256)
    throw new Error('Published Site asset failed digest or size verification');
  return new Uint8Array(raw);
}
