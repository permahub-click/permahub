import { test, expect } from 'bun:test';
import { mkdtemp, mkdir, symlink, lstat, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupTestFixture } from '../../../scripts/test-isolation';

test('PH-04 refuses a symlink escaping the temporary root and preserves its target', async () => {
  const base = await mkdtemp(join(tmpdir(), 'permahub-isolation-'));
  const alias = join(base, 'permahub-test-home-escape');
  try {
    await symlink('/home', alias);
    await expect(cleanupTestFixture(alias, base)).rejects.toThrow('[PH-04] Unsafe cleanup blocked');
    expect((await lstat('/home')).isDirectory()).toBe(true);
  } finally {
    await unlink(alias);
    await rmdir(base);
  }
});

test('PH-04 removes only a generated temporary fixture and rejects its parent', async () => {
  const base = await mkdtemp(join(tmpdir(), 'permahub-isolation-'));
  const fixture = join(base, 'permahub-test-home-owned');
  try {
    await mkdir(fixture);
    await expect(cleanupTestFixture(base, base)).rejects.toThrow('[PH-04] Unsafe cleanup blocked');
    await cleanupTestFixture(fixture, base);
    await expect(lstat(fixture)).rejects.toThrow();
  } finally {
    await rmdir(base);
  }
});
