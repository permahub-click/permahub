// No static imports: discard inherited capabilities before loading any module.
const requestedFixtureHome = process.env.TEST_FIXTURE_HOME;
for (const name of Object.keys(process.env)) {
  if (!/^(?:HOME|PATH|USER|LOGNAME|NODE_ENV)$/.test(name) && !name.startsWith('PERMAHUB_')) delete process.env[name];
}
process.env.HOME = requestedFixtureHome || '/tmp';
const { tmpdir } = await import('node:os');
process.env.HOME = requestedFixtureHome || tmpdir();
const { mkdir, mkdtemp, realpath, readdir } = await import('node:fs/promises');
const { join } = await import('node:path');
const { cleanupTestFixture, fixtureEnvironment } = await import('./test-isolation');

// Start Bun with an isolated HOME before any module can cache node:os.homedir().
// Individual tests may use their own fixtures, but cannot inherit the operator's
// key directory or Cloudflare authentication as their initial home.
await mkdir(join(process.env.HOME, 'opencode'), { recursive: true, mode: 0o700 });
const fixtureBase = await realpath(join(process.env.HOME, 'opencode'));
const fixtureHome = await mkdtemp(join(fixtureBase, 'permahub-test-home-'));
let exitCode = 1;
async function cleanupFixture(): Promise<void> {
  await cleanupTestFixture(fixtureHome, fixtureBase);
}
try {
  const child = Bun.spawn(
    [
      process.execPath,
      'test',
      '--timeout',
      '30000',
      './packages/shared',
      './packages/cli',
      './packages/providers',
      './packages/builds',
      './apps/web/src/scripts',
      './scripts/history.test.ts',
      './scripts/renewal-loopback.test.ts',
    ],
    {
      env: { ...fixtureEnvironment(fixtureHome), PERMAHUB_KEY_PASSPHRASE: 'isolated test fixture passphrase' },
      stdin: 'ignore',
      stdout: 'inherit',
      stderr: 'inherit',
    },
  );
  exitCode = await child.exited;
  if (exitCode === 0) {
    const files = (await readdir('packages/akash-adapter/test'))
      .filter((name) => name.endsWith('.test.mjs'))
      .sort()
      .map((name) => join('packages/akash-adapter/test', name));
    if (!files.length) throw new Error('Akash adapter runtime tests are missing');
    const adapter = Bun.spawn(['node', '--test', ...files], {
      env: fixtureEnvironment(fixtureHome),
      stdin: 'ignore',
      stdout: 'inherit',
      stderr: 'inherit',
    });
    exitCode = await adapter.exited;
  }
  if (exitCode === 0) {
    const worker = Bun.spawn([process.execPath, 'run', '--cwd', 'packages/worker', 'test'], {
      env: fixtureEnvironment(fixtureHome),
      stdin: 'ignore',
      stdout: 'inherit',
      stderr: 'inherit',
    });
    exitCode = await worker.exited;
  }
} finally {
  await cleanupFixture().catch((error) => {
    console.error(error);
    exitCode = 1;
  });
}
process.exitCode = exitCode;
