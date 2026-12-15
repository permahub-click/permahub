import {
  decoder,
  sha256,
  SHA1_RE,
  treeEntries,
  parseTree,
  TX_RE,
  CHUNK_SIZE,
  DIRECT_LIMIT,
  type ObjectMapping,
} from '@permahub/shared';
import { ControlError } from '../control-plane/commands';
import { MAX_SITE_CHUNKED_BYTES, MAX_SITE_CHUNKS } from '../products/site-assets';

const parts = (path: string) => path.split('/');
const safePart = (part: string) => /^[A-Za-z0-9_~][A-Za-z0-9._+~@-]{0,127}$/.test(part) && part !== 'node_modules';
const missing = (message: string) => new ControlError('ARTIFACT_INVALID', 422, message);
type GitBytes = { mapping: ObjectMapping; data: Uint8Array };
export function validateStaticOutputDirectory(directory: string): void {
  if (directory.length > 256 || parts(directory).length > 6 || parts(directory).some((part) => !safePart(part))) {
    throw missing(
      'Choose an explicit, normalized build output directory such as dist. The repository root is not publishable.',
    );
  }
}

/** Never build, recurse into the project root, or read arbitrary object IDs.
 * Walk only the pinned commit tree and only list regular files in the explicit output directory. */
export async function staticBucketAssets(commit: string, directory: string, read: (id: string) => Promise<GitBytes>) {
  validateStaticOutputDirectory(directory);
  const cache = new Map<string, GitBytes>();
  let total = 0,
    chunkReads = 0;
  const load = async (id: string, type: 'commit' | 'tree' | 'blob') => {
    if (!SHA1_RE.test(id)) throw missing('Invalid Git object in pinned commit.');
    let value = cache.get(id);
    if (!value) {
      // Stay below the public Worker subrequest budget; larger sites use an external trusted publisher.
      if (cache.size >= 14)
        throw new ControlError(
          'QUOTA_EXCEEDED',
          429,
          'Direct Bucket import exceeds the small-site Git read budget. Use pre-uploaded Devnet assets.',
        );
      value = await read(id);
      cache.set(id, value);
    }
    if (
      value.mapping.git_sha1 !== id ||
      value.mapping.object_type !== type ||
      value.data.byteLength !== value.mapping.size
    )
      throw missing('Unexpected object type or size in pinned Git tree.');
    return value;
  };
  const head = await load(commit, 'commit');
  const headers = decoder.decode(head.data).split('\n\n', 1)[0] ?? '';
  const rootTree = /^tree ([a-f0-9]{40})$/m.exec(headers)?.[1];
  if (!rootTree) throw missing('Pinned commit has no valid root tree.');
  let tree: string = rootTree;
  for (const name of parts(directory)) {
    const item = parseTree((await load(tree, 'tree')).data).find((e) => e.name === name && e.mode === '40000');
    if (!item)
      throw missing(
        'Build output directory not found in the selected commit. Build locally and use uploaded asset references.',
      );
    tree = item.sha;
  }
  const files: { path: string; locator: string; sha256: string; size: number }[] = [];
  const seen = new Set<string>();
  async function walk(id: string, prefix: string, depth: number) {
    if (depth > 6) throw missing('Build output path is too deep.');
    for (const item of treeEntries((await load(id, 'tree')).data)) {
      const path = prefix + item.name;
      if (path.length > 512 || !safePart(item.name) || seen.has(path.toLowerCase()))
        throw missing('Build output includes an unsafe, hidden, or ambiguous path.');
      seen.add(path.toLowerCase());
      if (seen.size > 32) throw new ControlError('QUOTA_EXCEEDED', 429, 'Too many files in direct Bucket import.');
      if (item.mode === '40000') {
        await walk(item.sha, path + '/', depth + 1);
        continue;
      }
      if (item.mode !== '100644' && item.mode !== '100755')
        throw missing('Build output cannot include symbolic links, submodules, or special files.');
      const file = await load(item.sha, 'blob');
      const { mapping, data } = file;
      if (
        mapping.backend !== 'irys' ||
        mapping.network !== 'irys-devnet' ||
        !TX_RE.test(mapping.tx_id) ||
        (mapping.chunked && data.length <= DIRECT_LIMIT)
      ) {
        throw missing('Direct import needs native Devnet data. Use supported uploaded assets for legacy files.');
      }
      if (decoder.decode(data.subarray(0, 55)).startsWith('version https://git-lfs.github.com/spec/v1'))
        throw missing('A Git LFS pointer is not a website file.');
      total += data.byteLength;
      if (mapping.chunked) chunkReads += Math.ceil(data.length / CHUNK_SIZE);
      if (total > MAX_SITE_CHUNKED_BYTES || chunkReads > MAX_SITE_CHUNKS)
        throw new ControlError('QUOTA_EXCEEDED', 429, 'Direct Bucket import exceeds the content budget.');
      files.push({
        path,
        locator: mapping.chunked ? 'chunks_' + mapping.tx_id : mapping.tx_id,
        sha256: await sha256(data),
        size: data.length,
      });
    }
  }
  await walk(tree, '', 0);
  if (!files.some((item) => item.path === 'index.html'))
    throw missing('Build output must contain index.html at its root.');
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
