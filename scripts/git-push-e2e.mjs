// Run with Node 24: node scripts/git-push-e2e.mjs [--large]
// Requires Bun, Git, curl, rustup and the locked Cargo packages in the offline cache.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const large = process.argv[2] === '--large';
assert.equal(process.argv.length, large ? 3 : 2, 'Only --large is supported');
const cache = join(process.env.CARGO_HOME || join(homedir(), '.cargo'), 'registry');
const rustup = process.env.RUSTUP_HOME || join(homedir(), '.rustup');
await mkdir('/tmp/opencode', { recursive: true, mode: 0o700 });
const parent = await realpath('/tmp/opencode');
const fixture = await mkdtemp(join(parent, 'permahub-git-push-'));
const env = {
  PATH: process.env.PATH,
  HOME: fixture,
  TMPDIR: fixture,
  XDG_CONFIG_HOME: join(fixture, 'config'),
  XDG_CACHE_HOME: join(fixture, 'cache'),
  XDG_DATA_HOME: join(fixture, 'data'),
  XDG_STATE_HOME: join(fixture, 'state'),
  CI: 'true',
  WRANGLER_SEND_METRICS: 'false',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
  GIT_ALLOW_PROTOCOL: 'permahub',
  LANG: 'C',
};
const run = promisify(execFile);
try {
  // Only copy the package cache and index. No host config, credentials or writable shared Cargo state.
  const cargoHome = join(fixture, 'cargo');
  for (const subdir of ['cache', 'index']) {
    await cp(join(cache, subdir), join(cargoHome, 'registry', subdir), { recursive: true });
  }
  const toolchain = async (tool) => {
    const { stdout } = await run('rustup', ['which', tool], {
      cwd: root,
      env: { ...env, RUSTUP_HOME: rustup, RUSTUP_AUTO_INSTALL: '0' },
    });
    return stdout.trim();
  };
  const cargo = await toolchain('cargo');
  const target = join(fixture, 'target');
  await run(cargo, ['build', '--locked', '--offline', '-p', 'git-remote-permahub'], {
    cwd: root,
    env: {
      ...env,
      PATH: `${dirname(cargo)}:${env.PATH}`,
      CARGO_HOME: cargoHome,
      CARGO_TARGET_DIR: target,
      CARGO_NET_OFFLINE: 'true',
      CARGO_PROFILE_DEV_DEBUG: '0',
      RUSTC: await toolchain('rustc'),
    },
    timeout: 600_000,
  });
  const cli = join(fixture, 'permahub');
  await run('bun', ['--no-env-file', 'build', '--compile', join(root, 'packages/cli/src/index.ts'), '--outfile', cli], {
    cwd: fixture,
    env,
    timeout: 120_000,
  });
  console.log('Built Rust helper offline and compiled the CLI in an isolated home');
  const { stdout, stderr } = await run(process.execPath, [join(import.meta.dirname, 'git-push-e2e/worker.mjs')], {
    cwd: fixture,
    env: {
      ...env,
      PATH: `${join(target, 'debug')}:${env.PATH}`,
      PERMAHUB_ENVIRONMENT: 'local',
      PERMAHUB_KEY_FILE: 'key.json',
      PERMAHUB_KEY_PASSPHRASE: randomBytes(32).toString('hex'),
      FIXTURE_OBJECT_COUNT: large ? '1600' : '17',
    },
    timeout: large ? 900_000 : 120_000,
  });
  process.stdout.write(stdout);
  process.stderr.write(stderr);
} finally {
  const absolute = await realpath(fixture);
  assert(absolute === fixture && dirname(absolute) === parent && absolute.startsWith(join(parent, 'permahub-git-push-')));
  await rm(absolute, { recursive: true });
}
