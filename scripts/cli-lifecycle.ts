import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

await mkdir('/tmp/opencode', { recursive: true, mode: 0o700 });
const base = await realpath('/tmp/opencode');
const fixture = await mkdtemp(join(base, 'permahub-cli-lifecycle-'));
const repository = resolve(import.meta.dir, '..');
const workerDirectory = join(repository, 'packages/worker');
const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('port reservation') });
const port = probe.port!;
probe.stop(true);
const origin = `http://127.0.0.1:${port}`;
const runtimeEnvironment = {
  ...process.env,
  HOME: fixture,
  PERMAHUB_API_URL: origin,
  PERMAHUB_ENVIRONMENT: 'local',
  PERMAHUB_KEY_FILE: 'key.json',
  PERMAHUB_KEY_PASSPHRASE: 'ephemeral CLI lifecycle fixture only',
  WRANGLER_SEND_METRICS: 'false',
  CI: 'true',
};
delete runtimeEnvironment.PERMAHUB_IRYS_CONFIG;
let server: ReturnType<typeof Bun.spawn> | undefined;
async function run(command: string[], cwd = repository): Promise<string> {
  const child = Bun.spawn(command, { cwd, env: runtimeEnvironment, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (code)
    throw new Error(`Local lifecycle command failed (${command.slice(0, 3).join(' ')}): ${stderr.slice(0, 1000)}`);
  return stdout.trim();
}
async function cli(command: string[], input?: Record<string, unknown>): Promise<any> {
  const inputPath = join(fixture, `command-${crypto.randomUUID()}.json`);
  if (input) await writeFile(inputPath, JSON.stringify(input), { mode: 0o600 });
  const result = await run([
    process.execPath,
    join(repository, 'packages/cli/src/index.ts'),
    ...command,
    '--environment',
    'local',
    ...(input ? ['--input', inputPath] : []),
  ]);
  return JSON.parse(result);
}
const fields = (expected_version: number) => ({ expected_version, idempotency_key: crypto.randomUUID() });
try {
  await run(
    [
      process.execPath,
      'x',
      'wrangler',
      'd1',
      'migrations',
      'apply',
      'CONTROL_DB',
      '--config',
      'wrangler.local.jsonc',
      '--local',
      '--persist-to',
      join(fixture, 'runtime'),
      '--force',
    ],
    workerDirectory,
  );
  server = Bun.spawn(
    [
      process.execPath,
      'x',
      'wrangler',
      'dev',
      '--config',
      'wrangler.local.jsonc',
      '--ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--persist-to',
      join(fixture, 'runtime'),
    ],
    {
      cwd: workerDirectory,
      env: runtimeEnvironment,
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'inherit',
    },
  );
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error('Local Worker exited before readiness');
    try {
      const response = await fetch(origin, { signal: AbortSignal.timeout(500) });
      ready = response.ok;
      await response.body?.cancel();
    } catch {
      /* Bounded local startup wait. */
    }
    if (ready) break;
    await Bun.sleep(100);
  }
  assert(ready, 'Local Worker did not become ready');
  const owner = await run([process.execPath, join(repository, 'packages/cli/src/index.ts'), 'init']);
  assert.match(owner, /^ed25519:[a-f0-9]{64}$/);
  const claim = await cli(['account', 'claim'], {
    ...fields(0),
    legacy_owner: owner,
    workspace_name: 'CLI lifecycle fixture',
  });
  const replayInput = { ...fields(1), workspace_id: claim.resource_id, slug: 'bucket-fixture', kind: 'bucket' };
  const bucketProject = await cli(['project', 'create'], replayInput);
  assert.deepEqual(
    await cli(['project', 'create'], replayInput),
    bucketProject,
    'Retry must return its original result',
  );
  const bucket = await cli(['bucket', 'create'], {
    ...fields(1),
    project_id: bucketProject.resource_id,
    name: 'CLI Bucket',
  });
  await cli(['bucket', 'repo-create', bucket.resource_id], {
    ...fields(1),
    name: 'fixture-repo',
    visibility: 'public',
    default_branch: 'main',
  });
  assert.equal((await cli(['bucket', 'repos'], { resource_id: bucket.resource_id })).items.length, 1);
  const resources: Record<string, any> = { bucket };
  const projects: Record<string, string> = {};
  let workspaceVersion = 2;
  for (const [kind, command] of [
    ['sites', 'site'],
    ['fullstack', 'fullstack'],
    ['appforge', 'appforge'],
  ] as const) {
    const project = await cli(['project', 'create'], {
      ...fields(workspaceVersion++),
      workspace_id: claim.resource_id,
      slug: `${kind}-fixture`,
      kind,
    });
    resources[kind] = await cli([command, 'create'], {
      ...fields(1),
      project_id: project.resource_id,
      name: `CLI ${kind}`,
    });
    projects[kind] = project.resource_id;
    assert.equal((await cli([command, 'list'])).items.length, 1);
  }
  const source = await cli(['source', 'create'], {
    ...fields(2),
    project_id: projects.fullstack,
    archive_ref: 'fixture-owned-archive',
    content_sha256: `sha256:${'b'.repeat(64)}`,
    archive_bytes: 1024,
    expanded_bytes: 0,
    entries_sha256: `sha256:${'c'.repeat(64)}`,
    commit_sha: null,
  });
  assert.equal(
    (await cli(['source', 'list'], { resource_id: source.resource_id })).items[0].verification_state,
    'unverified',
  );
  const config = await cli(['build-config', 'create'], {
    ...fields(3),
    project_id: projects.fullstack,
    config: {
      context_path: '.',
      definition_path: 'Dockerfile',
      definition_sha256: `sha256:${'d'.repeat(64)}`,
      lockfile_path: 'bun.lock',
      lockfile_sha256: `sha256:${'e'.repeat(64)}`,
      platform: 'linux/amd64',
    },
    recipe_version: 'fixture-recipe',
    recipe_sha256: `sha256:${'f'.repeat(64)}`,
    builder_image_sha256: `sha256:${'a'.repeat(64)}`,
  });
  assert.equal((await cli(['build-config', 'list'], { resource_id: config.resource_id })).items.length, 1);
  const image = `registry.example/fixture/app@sha256:${'a'.repeat(64)}`;
  // Numeric values below are test declarations, never approved plan entitlements.
  const spec = {
    cpu_millis: 1,
    memory_mib: 1,
    ephemeral_disk_mib: 1,
    replicas: 1,
    port: 8080,
    platform: 'linux/amd64',
  };
  const service = resources.fullstack.resource_id;
  const release = await cli(['fullstack', 'release-create', service], {
    ...fields(1),
    label: 'fixture-1',
    image,
    spec,
  });
  const workload = await cli(['fullstack', 'workload-create', service], {
    ...fields(2),
    release_id: release.resource_id,
    network: 'akash-sandbox',
    expires_at: Math.floor(Date.now() / 1000) + 600,
  });
  const state = (await cli(['workload', 'list'], { resource_id: workload.resource_id })).items[0];
  assert.equal(state.desired_state, 'stopped');
  assert.equal(state.observed_state_known, false);
  const app = resources.appforge.resource_id;
  await cli(['appforge', 'draft-save', app], {
    ...fields(0),
    metadata: { name: 'CLI release fixture' },
    manifest: {
      schema_version: 1,
      artifacts: [{ kind: 'oci-image', path: 'runtime', image, sha256: 'a'.repeat(64), size: 1 }],
    },
  });
  await cli(['appforge', 'release-create', app], { ...fields(1), label: 'fixture-1', draft_version: 1 });
  assert.equal((await cli(['appforge', 'releases'], { resource_id: app })).items.length, 1);
  const usage = await cli(['usage', 'list']);
  assert.equal(usage.policy_status, 'POLICY_UNCONFIGURED');
  assert((await cli(['activity', 'list'])).items.length > 0);
  assert.equal((await cli(['project', 'list'])).items.length, 4);
  console.log(
    'CLI lifecycle passed against isolated local Worker/D1: claim, idempotent project creation, all four domains, repository, pinned workload metadata, immutable AppForge release, usage and audit. No provider effects.',
  );
} finally {
  server?.kill();
  if (server) await server.exited;
  await cleanupFixture().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
async function cleanupFixture(): Promise<void> {
  const resolved = await realpath(fixture);
  if (resolved !== fixture || !resolved.startsWith(join(base, 'permahub-cli-lifecycle-')))
    throw new Error('Refusing cleanup outside the generated CLI fixture');
  await rm(resolved, { recursive: true, force: true });
}
