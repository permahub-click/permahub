import {
  digest,
  hashJSON,
  id,
  immutable,
  integer,
  record,
  requireValue,
  schema,
  sha256,
  text,
  timestamp,
  type Digest,
} from './validation.ts';

export interface SourceLimits {
  maxArchiveBytes: number;
  maxExpandedBytes: number;
  maxFileBytes: number;
  maxEntries: number;
  maxPathBytes: number;
  maxExpansionRatio: number;
}
export function validateSourceLimits(value: unknown): SourceLimits {
  const item = record(value, [
    'maxArchiveBytes',
    'maxExpandedBytes',
    'maxFileBytes',
    'maxEntries',
    'maxPathBytes',
    'maxExpansionRatio',
  ]);
  requireValue(Object.keys(item).length === 6, 'Source limits not configured', 'POLICY_UNCONFIGURED');
  return Object.fromEntries(
    Object.entries(item).map(([key, value]) => [key, integer(value, 1)]),
  ) as unknown as SourceLimits;
}
export function sourcePath(value: unknown, maxBytes: number): string {
  const path = text(value);
  requireValue(
    new TextEncoder().encode(path).length <= maxBytes &&
      path.normalize('NFC') === path &&
      !/[\\:%]/u.test(path) &&
      !path.startsWith('/') &&
      path.split('/').every((part) => part !== '' && part !== '.' && part !== '..') &&
      !path.split('/').some((part) => ['.git', '.gitmodules'].includes(part.toLowerCase())),
    'Unsafe source path',
    'SOURCE_INVALID',
  );
  return path;
}
export interface ArchiveEntry {
  path: string;
  kind: 'file' | 'directory';
  size: number;
  mode: number;
  sha256?: Digest;
}
export interface ValidatedArchive {
  archive_sha256: Digest;
  archive_bytes: number;
  expanded_bytes: number;
  entries_sha256: Digest;
  entries: readonly ArchiveEntry[];
}
/** A trusted streaming archive decoder supplies every header (including extension headers).
 * Never extract first. Reject symlinks, hardlinks, devices, sparse files and unsupported headers.
 * The decoder must count ACTUAL decoded bytes, not trust archive header sizes.
 */
export async function validateArchiveEntries(
  input: unknown,
  archiveBytes: Uint8Array,
  limitsInput: SourceLimits,
): Promise<ValidatedArchive> {
  const limits = validateSourceLimits(limitsInput);
  requireValue(Object.keys(limits).length === 6, 'Source limits not configured', 'POLICY_UNCONFIGURED');
  requireValue(
    archiveBytes.byteLength > 0 && archiveBytes.byteLength <= limits.maxArchiveBytes,
    'Archive size exceeded',
    'SOURCE_INVALID',
  );
  requireValue(
    Array.isArray(input) && input.length > 0 && input.length <= limits.maxEntries,
    'Archive entry count exceeded',
    'SOURCE_INVALID',
  );
  const paths = new Map<string, ArchiveEntry>();
  const portablePaths = new Set<string>();
  let total = 0;
  for (const value of input) {
    const entry = record(value, ['path', 'kind', 'size', 'mode', 'sha256']);
    const path = sourcePath(entry.path, limits.maxPathBytes);
    requireValue(
      entry.kind === 'file' || entry.kind === 'directory',
      'Archive links or special entries are forbidden',
      'SOURCE_INVALID',
    );
    const size = integer(entry.size);
    const mode = integer(entry.mode);
    requireValue(
      mode <= 0o777 &&
        (mode & 0o7000) === 0 &&
        size <= limits.maxFileBytes &&
        (entry.kind !== 'directory' || size === 0),
      'Unsafe entry mode or size',
      'SOURCE_INVALID',
    );
    const normalized: ArchiveEntry = { path, kind: entry.kind, size, mode };
    if (entry.kind === 'file') normalized.sha256 = digest(entry.sha256);
    else requireValue(entry.sha256 === undefined, 'Directory cannot carry file hash', 'SOURCE_INVALID');
    requireValue(!portablePaths.has(path.toLowerCase()), 'Duplicate or ambiguous archive path', 'SOURCE_INVALID');
    portablePaths.add(path.toLowerCase());
    paths.set(path.toLowerCase(), normalized);
    total += size;
    requireValue(
      Number.isSafeInteger(total) &&
        total <= limits.maxExpandedBytes &&
        total / archiveBytes.byteLength <= limits.maxExpansionRatio,
      'Archive expansion exceeded',
      'SOURCE_INVALID',
    );
  }
  for (const entry of paths.values()) {
    const parts = entry.path.split('/');
    parts.pop();
    while (parts.length) {
      const parent = paths.get(parts.join('/').toLowerCase());
      requireValue(!parent || parent.kind === 'directory', 'File used as parent directory', 'SOURCE_INVALID');
      parts.pop();
    }
  }
  const entries = [...paths.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return immutable({
    archive_sha256: await sha256(archiveBytes),
    archive_bytes: archiveBytes.byteLength,
    expanded_bytes: total,
    entries_sha256: await hashJSON(entries),
    entries,
  });
}

export interface SourceSnapshot {
  schema_version: 1;
  id: string;
  account_id: string;
  project_id: string;
  archive_ref: string;
  content_sha256: Digest;
  archive_bytes: number;
  expanded_bytes: number;
  entries_sha256: Digest;
  commit_sha: string | null;
  created_at: string;
}
export const sourceSnapshotSchema = schema<SourceSnapshot>((value) => {
  const item = record(value, [
    'schema_version',
    'id',
    'account_id',
    'project_id',
    'archive_ref',
    'content_sha256',
    'archive_bytes',
    'expanded_bytes',
    'entries_sha256',
    'commit_sha',
    'created_at',
  ]);
  requireValue(item.schema_version === 1, 'Unsupported source version');
  requireValue(
    item.commit_sha === null ||
      (typeof item.commit_sha === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(item.commit_sha)),
    'Source must pin a commit, never a branch',
  );
  return immutable({
    schema_version: 1,
    id: id(item.id),
    account_id: id(item.account_id),
    project_id: id(item.project_id),
    archive_ref: id(item.archive_ref),
    content_sha256: digest(item.content_sha256),
    archive_bytes: integer(item.archive_bytes, 1),
    expanded_bytes: integer(item.expanded_bytes),
    entries_sha256: digest(item.entries_sha256),
    commit_sha: item.commit_sha as string | null,
    created_at: timestamp(item.created_at),
  });
});
export function assertOwnedSource(source: SourceSnapshot, accountId: string, projectId: string): void {
  requireValue(
    source.account_id === accountId && source.project_id === projectId,
    'Source ownership mismatch',
    'SOURCE_INVALID',
  );
}

/** Strict uncompressed POSIX ustar reader. No filesystem, decompressor or source execution.
 * PAX/GNU extensions and compressed archives require a separately reviewed decoder.
 */
export async function validateTarArchive(bytes: Uint8Array, limitsInput: SourceLimits): Promise<ValidatedArchive> {
  const limits = validateSourceLimits(limitsInput);
  requireValue(
    bytes.length > 0 && bytes.length <= limits.maxArchiveBytes && bytes.length % 512 === 0,
    'Invalid tar length',
    'SOURCE_INVALID',
  );
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
  const field = (header: Uint8Array, start: number, length: number): string => {
    const raw = header.slice(start, start + length);
    const end = raw.indexOf(0);
    if (end >= 0)
      requireValue(
        raw.slice(end).every((byte) => byte === 0),
        'Ambiguous tar field',
        'SOURCE_INVALID',
      );
    try {
      return decoder.decode(end >= 0 ? raw.slice(0, end) : raw);
    } catch {
      throw new Error('Invalid UTF-8 tar field');
    }
  };
  const octal = (header: Uint8Array, start: number, length: number): number => {
    const raw = decoder
      .decode(header.slice(start, start + length))
      .replace(/[\u0000 ]+$/u, '')
      .trim();
    requireValue(/^[0-7]+$/.test(raw), 'Invalid tar integer', 'SOURCE_INVALID');
    return integer(Number.parseInt(raw, 8));
  };
  const entries: ArchiveEntry[] = [];
  let offset = 0;
  let terminated = false;
  while (offset + 512 <= bytes.length) {
    const header = bytes.slice(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      requireValue(
        offset + 1024 <= bytes.length && bytes.slice(offset).every((byte) => byte === 0),
        'Invalid tar termination',
        'SOURCE_INVALID',
      );
      terminated = true;
      break;
    }
    requireValue(entries.length < limits.maxEntries, 'Archive entry count exceeded', 'SOURCE_INVALID');
    const expected = octal(header, 148, 8);
    let checksum = 0;
    for (let index = 0; index < header.length; index++) checksum += index >= 148 && index < 156 ? 32 : header[index]!;
    requireValue(
      checksum === expected && field(header, 257, 6) === 'ustar' && field(header, 263, 2) === '00',
      'Invalid ustar header',
      'SOURCE_INVALID',
    );
    const type = header[156];
    requireValue(type === 0 || type === 48 || type === 53, 'Unsupported tar entry type', 'SOURCE_INVALID');
    requireValue(field(header, 157, 100) === '', 'Tar links forbidden', 'SOURCE_INVALID');
    const prefix = field(header, 345, 155);
    const name = field(header, 0, 100);
    let path = prefix ? `${prefix}/${name}` : name;
    if (type === 53 && path.endsWith('/')) path = path.slice(0, -1);
    const size = octal(header, 124, 12);
    const mode = octal(header, 100, 8);
    requireValue(
      size <= limits.maxFileBytes && size <= limits.maxExpandedBytes && offset + 512 + size <= bytes.length,
      'Tar entry size exceeded',
      'SOURCE_INVALID',
    );
    const kind = type === 53 ? 'directory' : 'file';
    const entry: ArchiveEntry = { path, kind, size, mode };
    if (kind === 'file') entry.sha256 = await sha256(bytes.subarray(offset + 512, offset + 512 + size));
    entries.push(entry);
    const next = offset + 512 + Math.ceil(size / 512) * 512;
    requireValue(
      bytes.subarray(offset + 512 + size, next).every((byte) => byte === 0),
      'Invalid tar padding',
      'SOURCE_INVALID',
    );
    offset = next;
  }
  requireValue(terminated, 'Missing tar terminator', 'SOURCE_INVALID');
  return validateArchiveEntries(entries, bytes, limits);
}

/** Call only after authoritative ownership and immutable object insertion/CAS succeeds. */
export function createSourceSnapshot(
  identity: {
    id: string;
    account_id: string;
    project_id: string;
    archive_ref: string;
    commit_sha: string | null;
    created_at: string;
  },
  archive: ValidatedArchive,
): SourceSnapshot {
  return sourceSnapshotSchema.parse({
    schema_version: 1,
    ...identity,
    content_sha256: archive.archive_sha256,
    archive_bytes: archive.archive_bytes,
    expanded_bytes: archive.expanded_bytes,
    entries_sha256: archive.entries_sha256,
  });
}
