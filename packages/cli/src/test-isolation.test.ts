import { test, expect } from 'bun:test';
import { mkdtemp, mkdir, symlink, lstat, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupTestFixture, fixtureEnvironment } from '../../../scripts/test-isolation';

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

test('PH-REL-002 child processes resolve XDG writes inside their own fixture', async () => {
  const base = await mkdtemp(join(tmpdir(), 'permahub-isolation-'));
  const home = await mkdtemp(join(base, 'permahub-test-home-'));
  try {
    const child = Bun.spawn(
      [
        process.execPath,
        '--no-env-file',
        '-e',
        `
      for (const key of ['HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME']) {
        await Bun.write(process.env[key] + '/' + key, 'fixture');
      }
    `,
      ],
      { env: fixtureEnvironment(home) },
    );
    expect(await child.exited).toBe(0);
    for (const file of [
      'HOME',
      '.config/XDG_CONFIG_HOME',
      '.cache/XDG_CACHE_HOME',
      '.local/share/XDG_DATA_HOME',
      '.local/state/XDG_STATE_HOME',
    ]) {
      expect(await Bun.file(join(home, file)).text()).toBe('fixture');
    }
  } finally {
    await cleanupTestFixture(home, base);
    await rmdir(base);
  }
});
