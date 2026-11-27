import { CHUNK_SIZE, DIRECT_LIMIT, UPLOAD_URL, bytes, dataItem, sha256, canonicalize, encoder, type KeyFile, type ChunkManifest } from '@permahub/shared';
let active = 0;
const waiting: (() => void)[] = [];
async function acquire(): Promise<void> { if (active < 4) { active++; return; } await new Promise<void>(resolve => waiting.push(resolve)); }
function release(): void { const next = waiting.shift(); if (next) next(); else active--; }
export async function uploadItem(data: Uint8Array, key: KeyFile, tags: Record<string, string>): Promise<string> {
  if (data.length > DIRECT_LIMIT) throw new Error('Direct upload exceeds 95,000 content bytes');
  await acquire();
  try {
    const item = await dataItem(data, key, { 'App-Name': 'Permahub', ...tags });
    for (let retry = 0; ; retry++) {
      const response = await fetch(UPLOAD_URL, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes(item.raw), signal: AbortSignal.timeout(120_000) });
      if (response.status === 429 && retry < 5) { await response.body?.cancel(); await Bun.sleep(Math.min(30_000, 500 * 2 ** retry) + Math.random() * 500); continue; }
      if (!response.ok) throw new Error(`Turbo upload failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
      const receipt = await response.json() as { id?: string };
      if (receipt.id !== item.id) throw new Error('Turbo receipt does not match signed data item');
      return item.id;
    }
  } finally { release(); }
}
export async function uploadContent(data: Uint8Array, key: KeyFile, tags: Record<string, string>): Promise<{ id: string; chunked: boolean }> {
  if (data.length <= DIRECT_LIMIT) return { id: await uploadItem(data, key, { ...tags, 'Permahub-Kind': 'object' }), chunked: false };
  const count = Math.ceil(data.length / CHUNK_SIZE);
  const estimate = encoder.encode(canonicalize({ version: 1, total_size: data.length, content_sha256: '0'.repeat(64), chunks: Array.from({ length: count }, () => ({ tx_id: '0'.repeat(43), size: CHUNK_SIZE, sha256: '0'.repeat(64) })) })).length + 80;
  if (estimate > DIRECT_LIMIT) throw new Error('Content requires a chunk manifest larger than 95,000 bytes');
  const chunks: ChunkManifest['chunks'] = new Array(count);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, count) }, async () => {
    while (cursor < count) {
      const i = cursor++, chunk = data.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
      chunks[i] = { tx_id: await uploadItem(chunk, key, { ...tags, 'Permahub-Kind': 'chunk' }), size: chunk.length, sha256: await sha256(chunk) };
    }
  }));
  const manifest: ChunkManifest = { version: 1, ...(tags['Git-SHA1'] ? { git_sha1: tags['Git-SHA1'] } : {}), total_size: data.length, content_sha256: await sha256(data), chunks };
  return { id: await uploadItem(encoder.encode(canonicalize(manifest)), key, { ...tags, 'Permahub-Kind': 'manifest', 'Content-Type': 'application/json' }), chunked: true };
}
