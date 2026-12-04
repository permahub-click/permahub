import { describe, expect, test } from 'bun:test';
import {
  buildPolicySchema,
  buildRequestSchema,
  digest,
  encode,
  hashJSON,
  sourceSnapshotSchema,
  validateArchiveEntries,
  validateTarArchive,
  verifyBuildRequest,
  verifySourceInput,
} from '../src/index.ts';
import { created, d, now, policy, requestFixture, sourceLimits, tar } from './fixtures.ts';

describe('owned immutable source and bounded archive validation', () => {
  test('parses real ustar bytes, hashes actual file bytes and freezes owned source', async () => {
    const { request, archive } = await requestFixture();
    await verifySourceInput(request, archive, sourceLimits);
    expect(Object.isFrozen(request.source)).toBe(true);
    expect(await verifyBuildRequest(request, policy, now)).toEqual(request);
  });
  for (const path of [
    '../escape',
    '/absolute',
    'C:/file',
    'a\\b',
    'a/../b',
    'a//b',
    '%2e%2e/file',
    '.git/config',
    '.gitmodules',
    'a/./b',
  ]) {
    test(`rejects unsafe path ${path}`, async () => {
      await expect(validateTarArchive(tar([{ path, content: 'x' }]), sourceLimits)).rejects.toThrow();
    });
  }
  for (const type of [49, 50, 51, 52, 54, 55, 76, 120, 103]) {
    test(`rejects archive link/device/extension type ${type}`, async () => {
      await expect(validateTarArchive(tar([{ path: 'file', type }]), sourceLimits)).rejects.toThrow();
    });
  }
  test('rejects setuid bits, duplicate paths, case ambiguity and parent files', async () => {
    for (const files of [
      [{ path: 'file', mode: 0o4755 }],
      [{ path: 'file' }, { path: 'file' }],
      [{ path: 'File' }, { path: 'file' }],
      [{ path: 'a' }, { path: 'a/b' }],
      [{ path: 'A' }, { path: 'a/b' }],
    ]) {
      await expect(validateTarArchive(tar(files), sourceLimits)).rejects.toThrow();
    }
  });
  test('enforces archive, actual file bytes, entries, total expansion and ratio bounds', async () => {
    const bytes = tar([{ path: 'file', content: 'x'.repeat(50) }]);
    for (const limits of [
      { ...sourceLimits, maxArchiveBytes: 100 },
      { ...sourceLimits, maxFileBytes: 20 },
      { ...sourceLimits, maxExpandedBytes: 20 },
      { ...sourceLimits, maxEntries: 1 },
    ]) {
      const input = limits.maxEntries === 1 ? tar([{ path: 'one' }, { path: 'two' }]) : bytes;
      await expect(validateTarArchive(input, limits)).rejects.toThrow();
    }
    await expect(
      validateArchiveEntries([{ path: 'file', kind: 'file', size: 50, mode: 0o644, sha256: d() }], encode('x'), {
        ...sourceLimits,
        maxExpansionRatio: 2,
      }),
    ).rejects.toThrow();
  });
  test('rejects tar checksum corruption, truncation and trailing payload', async () => {
    const bytes = tar([{ path: 'file', content: 'x' }]);
    const corrupted = bytes.slice();
    corrupted[0] = 1;
    await expect(validateTarArchive(corrupted, sourceLimits)).rejects.toThrow();
    await expect(validateTarArchive(bytes.slice(0, 1024), sourceLimits)).rejects.toThrow();
    const trailing = bytes.slice();
    trailing[trailing.length - 1] = 1;
    await expect(validateTarArchive(trailing, sourceLimits)).rejects.toThrow();
  });
  test('rejects cross-owner source, mutable branch, unknown fields and invalid hashes', async () => {
    const { request } = await requestFixture();
    expect(() => buildRequestSchema.parse({ ...request, account_id: 'other' })).toThrow();
    expect(() => sourceSnapshotSchema.parse({ ...request.source, commit_sha: 'main' })).toThrow();
    expect(() => sourceSnapshotSchema.parse({ ...request.source, url: 'https://metadata.internal' })).toThrow();
    for (const value of ['sha256:short', `sha256:${'A'.repeat(64)}`, `sha1:${'a'.repeat(40)}`])
      expect(() => digest(value)).toThrow();
  });
  test('rejects replaced archive, missing definition, lock mismatch and config tampering', async () => {
    const { request, archive } = await requestFixture();
    await expect(
      verifySourceInput(request, tar([{ path: 'different', content: 'evil' }]), sourceLimits),
    ).rejects.toThrow();
    for (const config of [
      { ...request.config, definition_path: 'missing' },
      { ...request.config, lockfile_sha256: d() },
    ]) {
      await expect(
        verifySourceInput({ ...request, config, config_sha256: await hashJSON(config) }, archive, sourceLimits),
      ).rejects.toThrow();
    }
    await expect(verifyBuildRequest({ ...request, config_sha256: d() }, policy, now)).rejects.toThrow();
  });
  test('requires every finite approved policy field and live bounded deadline', async () => {
    const { request } = await requestFixture();
    expect(() => buildPolicySchema.parse({ ...policy, maxPids: Infinity })).toThrow();
    expect(() => buildPolicySchema.parse({ ...policy, maxMemoryBytes: undefined })).toThrow();
    await expect(verifyBuildRequest(request, { ...policy, maxWallTimeMs: 1 }, now)).rejects.toThrow();
    await expect(verifyBuildRequest(request, policy, now + 60_000)).rejects.toThrow();
    await expect(
      verifyBuildRequest({ ...request, created_at: '2026-12-04T12:00:40.000Z' }, policy, now),
    ).rejects.toThrow();
    expect(created).toBe(request.created_at);
  });
});
