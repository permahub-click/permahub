// Invoked by git-push-e2e.mjs in a disposable HOME, with an allowlisted environment.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { promisify } from 'node:util';

const home = await realpath(process.cwd());
assert.equal(home, process.env.HOME);
assert.equal(dirname(home), await realpath('/tmp/opencode'));
assert.match(basename(home), /^permahub-git-push-[a-zA-Z0-9]+$/);
const count = Number(process.env.FIXTURE_OBJECT_COUNT);
assert([17, 1600].includes(count));
const worker = resolve(import.meta.dirname, '../../packages/worker');
const requireWorker = createRequire(join(worker, 'package.json'));
const requireWrangler = createRequire(requireWorker.resolve('wrangler'));
const requirePool = createRequire(requireWorker.resolve('@cloudflare/vitest-pool-workers/config'));
const { Miniflare, Response } = requirePool('miniflare');
const { readD1Migrations } = requireWorker('@cloudflare/vitest-pool-workers/config');
const config = JSON.parse(await readFile(join(worker, 'wrangler.local.jsonc'), 'utf8'));
assert.equal(config.vars.CONTROL_ENVIRONMENT, 'local');
const { outputFiles } = await requireWrangler('esbuild').build({
  entryPoints: [join(worker, config.main)],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  conditions: ['workerd', 'worker'],
  external: ['cloudflare:*', 'node:*'],
  write: false,
});
const gateway = 'https://git-fixture.invalid';
const storage = new Map();
const readbacks = new Set();
const effects = [];
const blocked = [];
const mf = new Miniflare({
  host: '127.0.0.1',
  cf: false,
  port: 0,
  modules: true,
  script: outputFiles[0].text,
  compatibilityDate: config.compatibility_date,
  compatibilityFlags: ['nodejs_compat'],
  bindings: { ...config.vars, ENABLE_V2_IRYS_WRITE: 'true', IRYS_DEVNET_GATEWAY: gateway },
  kvNamespaces: config.kv_namespaces.map(({ binding }) => binding),
  d1Databases: config.d1_databases.map(({ binding }) => binding),
  durableObjects: Object.fromEntries(config.durable_objects.bindings.map(({ name, class_name }) => [name, { className: class_name, useSQLite: true }])),
  outboundService(request) {
    const url = new URL(request.url);
    const id = url.pathname.slice(1);
    if (request.method !== 'GET' || request.url !== `${gateway}/${id}` || !storage.has(id)) {
      blocked.push(url.origin);
      return new Response('Outbound request blocked', { status: 403 });
    }
    if (failRegistration && storage.size === count) {
      failRegistration = false;
      return new Response('Gateway unavailable', { status: 503 });
    }
    readbacks.add(id);
    return new Response(storage.get(id));
  },
});
const run = promisify(execFile);
const hash = (data) => createHash('sha256').update(data).digest();
const repo = join(home, 'repo');
const bridge = join(home, 'bridge.sh');
const journal = join(repo, '.git/permahub-push.json');
const phases = [];
let failRegistration = true;
let server;
let failure;
try {
  const db = await mf.getD1Database('CONTROL_DB');
  const migrations = await readD1Migrations(join(worker, config.d1_databases[0].migrations_dir));
  for (const { queries } of migrations) await db.batch(queries.map((query) => db.prepare(query)));
  const first = (query) => db.prepare(query).first();
  const usage = () => first("SELECT used,reserved FROM usage_counters WHERE meter='storage_bytes'");
  const totals = () => first(`SELECT (SELECT count(*) FROM git_pushes) pushes, (SELECT count(*) FROM git_object_claims) claims,
    (SELECT count(*) FROM commands WHERE type='bucket.git.push.admit') commands, (SELECT count(*) FROM reservations WHERE meter='storage_bytes') reservations`);
  const upload = async (payload) => {
    const sha = payload.tags['Git-SHA1'];
    effects.push(sha);
    const bytes = Buffer.from(payload.content_base64, 'base64');
    assert.equal(payload.version, 1);
    assert.equal(payload.tags['Permahub-Kind'], 'object');
    assert.equal(hash(bytes).toString('hex'), payload.content_sha256);
    assert.equal(createHash('sha1').update(`${payload.tags['Object-Type']} ${bytes.length}\0`).update(bytes).digest('hex'), sha);
    const claim = await db.prepare('SELECT state,size FROM git_object_claims WHERE sha=?').bind(sha).first();
    assert.deepEqual(claim, { state: 'attempted', size: bytes.length }, 'No matching D1 upload permit');
    const id = hash(sha).toString('base64url');
    assert(!storage.has(id), 'Duplicate provider effect');
    storage.set(id, bytes);
    return { version: 1, id, backend: 'irys', network: 'irys-devnet', verified: true, content_sha256: payload.content_sha256 };
  };
  // Forward the original signed body into the actual Worker. Fail one readback only after
  // a complete batch has been registered, leaving the last batch's receipts in the helper journal.
  server = createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST');
      const body = await text(req);
      if (req.url === '/fixture/upload') return res.end(JSON.stringify(await upload(JSON.parse(body))));
      assert(req.url.startsWith('/api/v2/'));
      const response = await mf.dispatchFetch(`http://127.0.0.1${req.url}`, {
        method: req.method,
        headers: { 'Content-Type': req.headers['content-type'] },
        body,
      });
      const result = await response.text();
      if (req.url.includes('/git/push/')) phases.push([basename(req.url), response.status]);
      if (response.status >= 400) console.error(req.url, response.status, JSON.parse(result).error?.code);
      res.writeHead(response.status, { 'Content-Type': 'application/json' });
      res.end(result);
    } catch (error) {
      failure ??= error;
      res.writeHead(500).end();
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const api = `http://127.0.0.1:${server.address().port}`;
  const env = { ...process.env, PERMAHUB_API_URL: api, PERMAHUB_CLI_BIN: bridge };
  await copyFile(join(import.meta.dirname, 'bridge.sh'), bridge);
  await chmod(bridge, 0o700);
  const { stdout } = await run(join(home, 'permahub'), ['init'], { env });
  const owner = stdout.trim();
  assert.match(owner, /^ed25519:[0-9a-f]{64}$/);
  const key = owner.slice('ed25519:'.length);
  const account = `acct_${key}`;
  const suffix = hash(`${api}\nlocal\n${key}`).toString('hex').slice(0, 32);
  // Only the initial account, binding and resource graph are seeded. All pushes use signed HTTP.
  await writeFile(join(home, '.permahub', `account-${suffix}.json`), JSON.stringify({
    api, environment: 'local', public_key: key, account_id: account, key_id: `key_${key}`,
  }), { mode: 0o600, flag: 'wx' });
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES(?,'active',1,1)").bind(account),
    db.prepare("INSERT INTO account_keys VALUES(?,?,?,'owner','active',1,NULL)").bind(`key_${key}`, account, key),
    db.prepare('INSERT INTO legacy_owners VALUES(?,?,2)').bind(owner, account),
    db.prepare("INSERT INTO workspaces VALUES('workspace',?,'Workspace','active',1,1)").bind(account),
    db.prepare("INSERT INTO projects VALUES('project',?,'workspace','project','bucket','active',1,1)").bind(account),
    db.prepare("INSERT INTO product_resources VALUES('bucket',?,'project','bucket','bucket',1,1)").bind(account),
    db.prepare("INSERT INTO bucket_repositories VALUES('repo',?,'bucket','repo','private','main','legacy-do',1,1)").bind(account),
    db.prepare("INSERT INTO meter_policies VALUES(?,'storage_bytes','irys-devnet','STORAGE_CREDIT',1,1,'fixture',1)").bind(account),
  ]);
  await mkdir(repo);
  async function git(...args) {
    const { stdout } = await run('git', args, { cwd: repo, env, timeout: count === 1600 ? 600_000 : 60_000 });
    if (failure) throw failure;
    return stdout.trim();
  }
  await git('init', '-b', 'main');
  await git('remote', 'add', 'origin', `permahub://${owner}/repo`);
  assert.equal(await git('ls-remote', 'origin'), '');
  for (let i = 0; i < count - 2; i++) await writeFile(join(repo, `file-${i}`), `fixture ${i}\n`);
  await git('add', '.');
  await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Fixture');
  const head = await git('rev-parse', 'HEAD');
  const push = () => git('push', 'origin', 'main');
  const denied = async () => {
    await assert.rejects(push, (error) => Number.isInteger(error.code) && error.code > 0);
    if (failure) throw failure;
  };
  await denied();
  assert.deepEqual(phases, [['admit', 429]]);
  assert.deepEqual(effects, []);
  assert.deepEqual(await totals(), { pushes: 0, commands: 0, claims: 0, reservations: 0 });
  console.log('PASS quota denial, 429 at admission, 0 uploads, 0 commands, 0 reservations');
  await db.prepare('UPDATE meter_policies SET limit_amount=1000000').run();
  await denied();
  assert.deepEqual(phases.at(-1), ['register', 502]);
  assert.equal(failRegistration, false);
  const pending = JSON.parse(await readFile(journal, 'utf8'));
  const lastBatchSize = count % 16 || 16;
  assert.equal(Object.keys(pending.mappings).length, lastBatchSize);
  assert.equal((await first("SELECT count(*) n FROM git_push_batches WHERE state='registered'")).n, Math.ceil(count / 16) - 1);
  assert.equal((await first("SELECT count(*) n FROM git_push_batches WHERE state='registering'")).n, 1);
  assert.equal(await git('ls-remote', 'origin'), '');
  assert.equal(effects.length, count);
  const bytes = [...storage.values()].reduce((sum, data) => sum + data.length, 0);
  assert.deepEqual(await usage(), { used: 0, reserved: bytes });
  console.log(`PASS interrupted final batch, ${count} uploads, ${bytes} bytes reserved, no refs`);
  await push();
  assert.deepEqual(phases.at(-1), ['commit', 200]);
  assert.equal((await first("SELECT id FROM git_pushes WHERE state='committed'")).id, pending.operation_id);
  assert.deepEqual(await totals(), { pushes: 1, commands: 1, claims: count, reservations: 1 });
  assert.deepEqual(await usage(), { used: bytes, reserved: 0 });
  assert.deepEqual(await first("SELECT count(*) n,sum(bytes) bytes FROM storage_byte_attribution WHERE source_kind='git-object'"), { n: count, bytes });
  assert.equal(effects.length, count);
  assert.equal(new Set(effects).size, count);
  assert.equal(readbacks.size, count);
  await assert.rejects(readFile(journal), { code: 'ENOENT' });
  assert.equal(await git('ls-remote', 'origin', 'refs/heads/main'), `${head}\trefs/heads/main`);
  assert.deepEqual(blocked, []);
  console.log(`PASS replay committed exactly once, ${count} unique uploads and readbacks, 1 command, ${migrations.length} migrations`);
  if (count === 17) {
    // A clean fast-forward should upload only the edited blob, replacement tree and new commit.
    await writeFile(join(repo, 'file-0'), 'second revision\n');
    await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-am', 'Edit fixture');
    const next = await git('rev-parse', 'HEAD');
    const changed = (await git('rev-list', '--objects', `${head}..${next}`)).split('\n').map((line) => line.split(' ')[0]);
    assert.equal(changed.length, 3);
    const offset = phases.length;
    await push();
    assert.deepEqual(phases.slice(offset), ['admit', 'permit', 'register', 'commit'].map((name) => [name, 200]));
    assert.deepEqual(effects.slice(count).sort(), changed.sort());
    assert.deepEqual(await totals(), { pushes: 2, commands: 2, claims: count + 3, reservations: 2 });
    const totalBytes = [...storage.values()].reduce((sum, data) => sum + data.length, 0);
    assert.deepEqual(await usage(), { used: totalBytes, reserved: 0 });
    assert.equal(await git('ls-remote', 'origin', 'refs/heads/main'), `${next}\trefs/heads/main`);
    assert.deepEqual(blocked, []);
    console.log(`PASS clean fast-forward, 3 new uploads, ${count} objects reused, ${totalBytes} bytes charged`);
    await git('switch', '-c', 'feature');
    await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', 'Feature');
    const feature = await git('rev-parse', 'HEAD');
    await git('push', 'origin', 'feature');
    await git('tag', 'v1');
    await git('push', 'origin', 'refs/tags/v1');
    const clone = async (branch, revision) => {
      const destination = join(home, 'clone-' + branch);
      await git('clone', `permahub://${owner}/repo`, destination);
      assert.equal(await git('-C', destination, 'symbolic-ref', '--short', 'HEAD'), branch);
      assert.equal(await git('-C', destination, 'rev-parse', 'HEAD'), revision);
    };
    await clone('main', next);
    await db.prepare("UPDATE bucket_repositories SET default_branch='feature',version=version+1 WHERE id='repo'").run();
    await clone('feature', feature);
    assert.deepEqual(blocked, []);
    console.log('PASS empty refs, feature and tag push, clone main and changed remote default');

  }
} finally {
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  await mf.dispose();
}
