import { buildConfigSchema, buildRequestSchema, type BuildRequest } from './protocol.ts';
import { sourceSnapshotSchema, validateTarArchive, type SourceLimits } from './source.ts';
import { requireValue } from './validation.ts';

/** Revalidate immutable object bytes before submission/fetch staging; returns no executable.
 * archive_ref is resolved by an owned storage port upstream, never an arbitrary source URL.
 */
export async function verifySourceInput(
  input: BuildRequest,
  archiveBytes: Uint8Array,
  limits: SourceLimits,
): Promise<void> {
  const request = buildRequestSchema.parse(input);
  const source = sourceSnapshotSchema.parse(request.source);
  const config = buildConfigSchema.parse(request.config);
  const archive = await validateTarArchive(archiveBytes, limits);
  requireValue(
    archive.archive_sha256 === source.content_sha256 &&
      archive.entries_sha256 === source.entries_sha256 &&
      archive.archive_bytes === source.archive_bytes &&
      archive.expanded_bytes === source.expanded_bytes,
    'Source archive content does not match snapshot',
    'INTEGRITY_MISMATCH',
  );
  for (const [path, expected] of [
    [config.definition_path, config.definition_sha256],
    [config.lockfile_path, config.lockfile_sha256],
  ] as const) {
    const entry = archive.entries.find((entry) => entry.path === path && entry.kind === 'file');
    requireValue(
      entry?.sha256 === expected && (config.context_path === '.' || path.startsWith(`${config.context_path}/`)),
      'Build definition/lockfile not in pinned context',
      'INTEGRITY_MISMATCH',
    );
  }
}
