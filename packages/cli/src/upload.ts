import { freeStorageOptions } from './free-storage';
import { CHUNK_SIZE, DIRECT_LIMIT, sha256, canonicalize, encoder, type KeyFile, type ChunkManifest } from '@permahub/shared';
import { publishBytesFromEnvironment, publishFromEnvironment } from '../../providers/src/uploader';
import { encodeLocator, decodeLocator } from '../../providers/src/storage';
import { record, ProviderError, sha256 as providerSha256 } from '../../providers/src/validation';
let active = 0;
const waiting: (() => void)[] = [];
async function acquire(): Promise<void> { if (active < 2) { active++; return; } await new Promise<void>(resolve => waiting.push(resolve)); }
function release(): void { const next = waiting.shift(); if (next) next(); else active--; }
export async function uploadItem(data: Uint8Array, key: KeyFile, tags: Record<string, string>): Promise<string> {
  if (data.length > DIRECT_LIMIT) throw new Error('Direct upload exceeds 95,000 content bytes');
  assertNativeActivation(tags);
  await acquire();
  try {
    // The retained v1 argument is never passed to a remote uploader. A separately configured local storage signer is required.
    void key;
    return encodeLocator((await publishBytesFromEnvironment(data, tags, freeStorageOptions())).locator);
  } finally { release(); }
}
/** Upload each unique chunk once while retaining one locator for every original
 * position in the manifest. The job-local promise also coalesces concurrent copies. */
export async function uploadChunksDeduplicated<T>(
  chunks: readonly Uint8Array[],
  upload: (chunk: Uint8Array) => Promise<T>,
): Promise<T[]> {
  const pending = new Map<string, Promise<T>>();
  return Promise.all(chunks.map(async (chunk) => {
    const key = chunk.length + ':' + await sha256(chunk);
    let result = pending.get(key);
    if (!result) {
      result = upload(chunk);
      pending.set(key, result);
    }
    return result;
  }));
}
export async function uploadContent(data: Uint8Array, key: KeyFile, tags: Record<string, string>): Promise<{ id: string; chunked: boolean }> {
  assertNativeActivation(tags);
  if (data.length <= DIRECT_LIMIT) return { id: await uploadItem(data, key, { ...tags, 'Permahub-Kind': 'object' }), chunked: false };
  const count = Math.ceil(data.length / CHUNK_SIZE);
  const estimate = encoder.encode(canonicalize({ version: 1, total_size: data.length, content_sha256: '0'.repeat(64), chunks: Array.from({ length: count }, () => ({ tx_id: 'irys:devnet:' + '0'.repeat(43), size: CHUNK_SIZE, sha256: '0'.repeat(64) })) })).length + 80;
  if (estimate > DIRECT_LIMIT) throw new Error('Content requires a chunk manifest larger than 95,000 bytes');
  const chunks: ChunkManifest['chunks'] = [];
  const pieces = Array.from({ length: count }, (_, i) => data.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE));
  const locators = await uploadChunksDeduplicated(pieces, async (chunk) => {
    return decodeLocator(await uploadItem(chunk, key, { ...tags, 'Permahub-Kind': 'chunk' }));
  });
  for (let i = 0; i < pieces.length; i++) {
    const chunk = pieces[i]!, locator = locators[i]!;
    if (locator.backend !== 'irys' || locator.network !== 'irys-devnet') throw new Error('Chunk uploader returned a different storage network');
    chunks.push({ tx_id: locator.tx_id, size: chunk.length, sha256: await sha256(chunk) });
  }
  const manifest: ChunkManifest = { version: 1, ...(tags['Git-SHA1'] ? { git_sha1: tags['Git-SHA1'] } : {}), total_size: data.length, content_sha256: await sha256(data), chunks };
  return { id: await uploadItem(encoder.encode(canonicalize(manifest)), key, { ...tags, 'Permahub-Kind': 'manifest', 'Content-Type': 'application/json' }), chunked: true };
}
function assertNativeActivation(tags: Record<string, string>): void {
  if (tags.Module === 'Deploy') throw new Error('NATIVE_ACTIVATION_UNAVAILABLE: CLI deploy requires an explicit native locator reader and verified-generation activation path; legacy v1 activation is disabled for new uploads');
}
/** Fixed local SDK bridge for the Rust helper. No identity seed, wallet, RPC or endpoint accepted. */
export async function storageUpload(value: unknown, reconcileOnly = false): Promise<{ version: 1; backend: 'irys'; network: 'irys-devnet'; id: string; content_sha256: string; verified: true }> {
  const request = record(value, ['version', 'content_base64', 'content_sha256', 'tags']);
  if (request.version !== 1 || typeof request.content_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(request.content_sha256) || typeof request.content_base64 !== 'string' || !request.tags || typeof request.tags !== 'object' || Array.isArray(request.tags)) throw new ProviderError('INVALID_ARGUMENT', 'Invalid storage-upload protocol v1 request');
  const tags = Object.fromEntries(Object.entries(request.tags).sort(([a], [b]) => a.localeCompare(b)));
  const operation_id = 'rust-' + (await providerSha256(Buffer.from(JSON.stringify({ digest: request.content_sha256, tags })))).slice(7);
  const result = await publishFromEnvironment({ schema_version: 1, operation_id, network: 'irys-devnet', content_base64: request.content_base64, content_sha256: `sha256:${request.content_sha256}`, tags }, { ...freeStorageOptions(), reconcileOnly });
  return { version: 1, backend: 'irys', network: 'irys-devnet', id: result.locator.tx_id, content_sha256: result.content_sha256.slice(7), verified: true };
}
