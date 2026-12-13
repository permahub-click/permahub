import { env, SELF, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { fromBase64, hex, privateKey, type KeyFile } from '@permahub/shared';
import { signV2Envelope, type CommandResult, type V2Envelope } from '@permahub/shared/contracts/v2';

const db = env.CONTROL_DB;
const now = () => Math.floor(Date.now() / 1000);
const unique = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`;
const fields = (version = 1, key = unique('command')) => ({ expected_version: version, idempotency_key: key });

interface Identity {
  key: KeyFile;
  account: string;
  keyId: string;
  owner: string;
}
interface Repository {
  workspace: string;
  project: string;
  bucket: string;
  name: string;
  url: string;
}
interface Resolution {
  legacy_owner: string;
  repo: string;
  bucket_id: string;
  clone_url: string;
  legacy_clone_url: string;
  authenticated: boolean;
}

async function identity(): Promise<Identity> {
  const seed = hex(crypto.getRandomValues(new Uint8Array(32)));
  const jwk = await crypto.subtle.exportKey('jwk', await privateKey(seed));
  const key: KeyFile = { version: 1, algorithm: 'ed25519', private_key: seed, public_key: hex(fromBase64(jwk.x!)) };
  const actor = { key, account: `acct_${key.public_key}`, keyId: `key_${key.public_key}`, owner: `ed25519:${key.public_key}` };
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES(?,'active',1,?)").bind(actor.account, now()),
    db.prepare("INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','active',?)")
      .bind(actor.keyId, actor.account, key.public_key, now()),
    db.prepare('INSERT INTO legacy_owners VALUES(?,?,2)').bind(actor.owner, actor.account),
  ]);
  return actor;
}
async function signed(actor: Identity, path: string, action: string, payload: Record<string, unknown>) {
  return signV2Envelope(actor.key, {
    path: `/api/v2${path}`, action, environment: 'local', account_id: actor.account, key_id: actor.keyId,
  }, payload);
}
async function post(envelope: V2Envelope) {
  return SELF.fetch(`https://api.permahub.click${envelope.path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(envelope),
  });
}
async function request(actor: Identity, path: string, action: string, payload: Record<string, unknown>) {
  return post(await signed(actor, path, action, payload));
}
async function json<T>(response: Response, status = 200): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(status);
  return response.json() as Promise<T>;
}
async function command(actor: Identity, path: string, action: string, payload: Record<string, unknown>) {
  return json<CommandResult>(await request(actor, path, action, payload), 201);
}
async function accountHandle(actor: Identity, handle: string, version = 1) {
  return command(actor, '/accounts/handle', 'accounts.handle.set', { ...fields(version), handle });
}
async function workspace(actor: Identity, handle = 'team') {
  const id = unique('workspace');
  await db.prepare("INSERT INTO workspaces VALUES(?,?,'Same display name','active',1,?)").bind(id, actor.account, now()).run();
  await command(actor, `/workspaces/${id}/handle`, 'workspaces.handle.set', { ...fields(), handle });
  return id;
}
async function addRepo(actor: Identity, bucket: string, name: string, visibility = 'public') {
  await db.prepare("INSERT INTO bucket_git VALUES(?,?,?,?,?,'main','legacy-do',1,?)")
    .bind(unique('repository'), actor.account, bucket, name, visibility, now()).run();
}
async function repository(actor: Identity, options: {
  workspace?: string; handle?: string; projectSlug?: string; bucketName?: string; name?: string; visibility?: string;
} = {}): Promise<Repository> {
  const handle = options.handle ?? 'team', ws = options.workspace ?? await workspace(actor, handle);
  const project = unique('project'), bucket = unique('bucket');
  const projectSlug = options.projectSlug ?? 'code', bucketName = options.bucketName ?? 'source', name = options.name ?? 'repo';
  await db.batch([
    db.prepare("INSERT INTO projects VALUES(?,?,?,?,'bucket','active',1,?)").bind(project, actor.account, ws, projectSlug, now()),
    db.prepare("INSERT INTO product_resources VALUES(?,?,?,'bucket',?,1,?)").bind(bucket, actor.account, project, bucketName, now()),
  ]);
  await addRepo(actor, bucket, name, options.visibility);
  return { workspace: ws, project, bucket, name, url: `permahub://${handle}/${projectSlug}/${encodeURIComponent(bucketName)}` };
}
async function member(scope: 'workspace' | 'bucket', id: string, actor: Identity, role: string, days = 0) {
  await db.prepare('INSERT INTO access_members(scope,resource_id,account_id,role,role_since,version) VALUES(?,?,?,?,?,1)')
    .bind(scope, id, actor.account, role, now() - days * 86400).run();
}
function publicResolve(url: string) {
  return SELF.fetch(`https://api.permahub.click/api/v1/git/resolve/${url.slice('permahub://'.length)}`);
}
function resolve(actor: Identity, url: string) {
  return request(actor, '/git/resolve', 'git.resolve', { url });
}
async function repositories(actor: Identity, bucket?: string) {
  return json<{ items: Array<Record<string, unknown>> }>(await request(actor, '/bucket/git/query', 'bucket.git.query', bucket ? { resource_id: bucket } : {}));
}
async function expectHidden(response: Response) {
  expect(response.status, await response.clone().text()).toBe(404);
  const body = await response.text();
  expect(body).not.toContain('legacy_owner');
  expect(body).not.toContain('bucket_id');
  expect(body).not.toContain('clone_url');
}

describe('public handles and Git alias URLs through the Worker', () => {
  it('backfills existing SQLite rows and allocates distinct defaults for later inserts using the actual migration', async () => {
    const migration = env.TEST_MIGRATIONS.find((item: D1Migration) => item.name === '0019_public_handles.sql');
    expect(migration).toBeDefined();
    const stub = env.REPOS.get(env.REPOS.idFromName(unique('handle-migration')));
    await runInDurableObject(stub, async (_instance, state) => {
      const sql = state.storage.sql;
      sql.exec('CREATE TABLE accounts(id TEXT PRIMARY KEY,created_at INTEGER NOT NULL)');
      sql.exec('CREATE TABLE workspaces(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,created_at INTEGER NOT NULL)');
      sql.exec("INSERT INTO accounts VALUES('old-a',1),('old-b',2)");
      sql.exec("INSERT INTO workspaces VALUES('old-w-a','old-a',1),('old-w-b','old-b',2)");
      for (const query of migration!.queries) sql.exec(query);
      sql.exec("INSERT INTO accounts VALUES('new-a',3)");
      sql.exec("INSERT INTO workspaces VALUES('new-w','new-a',3)");
      const rows = sql.exec<{ handle: string; kind: string; version: number; account_id: string | null; workspace_id: string | null }>(
        "SELECT handle,kind,version,account_id,workspace_id FROM public_handles WHERE status='active'",
      ).toArray();
      expect(rows).toHaveLength(6);
      expect(new Set(rows.map((row) => row.handle)).size).toBe(6);
      for (const row of rows) {
        expect(row.handle).toMatch(row.kind === 'account' ? /^u-[0-9a-f]{32}$/ : /^w-[0-9a-f]{32}$/);
        expect(row.version).toBe(1);
      }
      expect(rows.map((row) => row.account_id ?? row.workspace_id).sort()).toEqual(['new-a', 'new-w', 'old-a', 'old-b', 'old-w-a', 'old-w-b']);
    });
  });

  it('exposes allocated account/workspace handles independently of duplicate display names', async () => {
    const a = await identity(), b = await identity();
    const first = unique('workspace'), second = unique('workspace');
    await db.batch([
      db.prepare("INSERT INTO workspaces VALUES(?,?,'Duplicate','active',1,?)").bind(first, a.account, now()),
      db.prepare("INSERT INTO workspaces VALUES(?,?,'Duplicate','active',1,?)").bind(second, a.account, now()),
    ]);
    const account = await json<{ account: { handle: string; handle_version: number } }>(await request(a, '/identity/query', 'identity.query', {}));
    const other = await json<{ account: { handle: string; handle_version: number } }>(await request(b, '/identity/query', 'identity.query', {}));
    expect(account.account).toMatchObject({ handle: expect.stringMatching(/^u-[0-9a-f]{32}$/), handle_version: 1 });
    expect(account.account.handle).not.toBe(other.account.handle);
    const result = await json<{ items: Array<{ id: string; handle: string; handle_version: number }> }>(await request(a, '/workspaces/query', 'workspaces.query', {}));
    expect(result.items).toHaveLength(2);
    expect(new Set(result.items.map((row) => row.handle)).size).toBe(2);
    for (const row of result.items) expect(row).toMatchObject({ handle: expect.stringMatching(/^w-[0-9a-f]{32}$/), handle_version: 1 });
  });

  it('enforces one namespace across accounts/workspaces and validates handle syntax', async () => {
    const a = await identity(), b = await identity(), ws = await workspace(a, 'team');
    await accountHandle(a, 'alice');
    for (const [actor, path, action, handle, version] of [
      [b, '/accounts/handle', 'accounts.handle.set', 'alice', 1],
      [b, '/accounts/handle', 'accounts.handle.set', 'team', 1],
      [a, `/workspaces/${ws}/handle`, 'workspaces.handle.set', 'alice', 2],
      [a, '/accounts/handle', 'accounts.handle.set', 'admin', 2],
      [a, `/workspaces/${ws}/handle`, 'workspaces.handle.set', 'api', 2],
    ] as const) {
      const result = await request(actor, path, action, { ...fields(version), handle });
      expect(await json<{ error: { code: string } }>(result, 409)).toMatchObject({ error: { code: 'CONFLICT' } });
    }
    for (const handle of ['UPPER', '-team', 'team-', 'two words', 'đội', 'a'.repeat(64)]) {
      expect((await request(a, '/accounts/handle', 'accounts.handle.set', { ...fields(2), handle })).status).toBe(400);
    }
    await accountHandle(b, '7');
    expect(await db.prepare("SELECT COUNT(*) AS n FROM public_handles WHERE status='active' AND handle IN ('alice','team','7')").first()).toEqual({ n: 3 });
  });

  it('admits exactly one concurrent rename at the same version without detaching the current handle', async () => {
    const a = await identity();
    const before = await db.prepare("SELECT handle FROM public_handles WHERE account_id=? AND status='active'").bind(a.account).first<{ handle: string }>();
    const responses = await Promise.all(['first-choice', 'second-choice'].map((handle) => request(a, '/accounts/handle', 'accounts.handle.set', { ...fields(), handle })));
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    const rows = (await db.prepare('SELECT handle,status,version FROM public_handles WHERE account_id=?').bind(a.account).all<{ handle: string; status: string; version: number }>()).results;
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.status === 'alias')).toMatchObject({ handle: before!.handle, version: 1 });
    expect(rows.filter((row) => row.status === 'active')).toHaveLength(1);
    expect(rows.find((row) => row.status === 'active')).toMatchObject({ version: 2 });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM public_handles WHERE handle IN ('first-choice','second-choice')").first()).toEqual({ n: 1 });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM commands WHERE account_id=? AND type='accounts.handle.set'").bind(a.account).first()).toEqual({ n: 1 });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM audit_events WHERE account_id=?').bind(a.account).first()).toEqual({ n: 1 });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM outbox WHERE account_id=?').bind(a.account).first()).toEqual({ n: 1 });
  });

  it('keeps fresh-nonce idempotent replay while rejecting reused nonces, stale versions, changed intents and revoked keys', async () => {
    const a = await identity(), payload = { ...fields(), handle: 'alice' };
    const envelope = await signed(a, '/accounts/handle', 'accounts.handle.set', payload);
    const first = await json<CommandResult>(await post(envelope), 201);
    expect(await json(await post(envelope), 409)).toMatchObject({ error: { code: 'NONCE_REPLAY' } });
    expect(await json(await request(a, '/accounts/handle', 'accounts.handle.set', payload), 201)).toEqual(first);
    expect(await json(await request(a, '/accounts/handle', 'accounts.handle.set', { ...fields(), handle: 'other' }), 409)).toMatchObject({ error: { code: 'VERSION_CONFLICT' } });
    expect(await json(await request(a, '/accounts/handle', 'accounts.handle.set', { ...payload, handle: 'different' }), 409)).toMatchObject({ error: { code: 'IDEMPOTENCY_CONFLICT' } });
    await db.prepare("UPDATE account_keys SET status='revoked',revoked_at=? WHERE id=?").bind(now(), a.keyId).run();
    expect(await json(await request(a, '/accounts/handle', 'accounts.handle.set', payload), 403)).toMatchObject({ error: { code: 'KEY_REVOKED' } });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM commands WHERE account_id=?').bind(a.account).first()).toEqual({ n: 1 });
  });

  it('limits workspace renames to the current owner and keeps historical aliases attached after ownership transfer', async () => {
    const a = await identity(), admin = await identity(), viewer = await identity(), stranger = await identity();
    const repo = await repository(a);
    await member('workspace', repo.workspace, admin, 'admin', 8);
    await member('workspace', repo.workspace, viewer, 'viewer');
    for (const actor of [admin, viewer, stranger]) {
      await expectHidden(await request(actor, `/workspaces/${repo.workspace}/handle`, 'workspaces.handle.set', { ...fields(2), handle: 'stolen-team' }));
    }
    const originalIntent = { ...fields(2), handle: 'renamed-team' };
    await command(a, `/workspaces/${repo.workspace}/handle`, 'workspaces.handle.set', originalIntent);
    await command(a, `/workspaces/${repo.workspace}/transfer`, 'workspaces.transfer', { ...fields(), account_id: admin.account });
    await expectHidden(await request(a, `/workspaces/${repo.workspace}/handle`, 'workspaces.handle.set', originalIntent));
    await command(admin, `/workspaces/${repo.workspace}/handle`, 'workspaces.handle.set', { ...fields(3), handle: 'new-owner-team' });
    const result = await json<Resolution>(await publicResolve(repo.url));
    expect(result).toMatchObject({ legacy_owner: a.owner, bucket_id: repo.bucket, clone_url: 'permahub://new-owner-team/code/source', authenticated: false });
    const historical = await db.prepare("SELECT kind,workspace_id,status FROM public_handles WHERE handle='team'").first();
    expect(historical).toEqual({ kind: 'workspace', workspace_id: repo.workspace, status: 'alias' });
    await expectHidden(await request(a, `/workspaces/${repo.workspace}/handle`, 'workspaces.handle.set', { ...fields(4), handle: 'former-owner' }));
  });

  it('lets only the reserving account activate a handle and never releases old aliases for takeover', async () => {
    const a = await identity(), b = await identity(), ws = await workspace(a);
    for (const handle of ['future-person', 'future-team']) {
      await command(a, '/accounts/handle/reserve', 'accounts.handle.reserve', { ...fields(0), handle });
      expect((await request(b, '/accounts/handle/reserve', 'accounts.handle.reserve', { ...fields(0), handle })).status).toBe(409);
      expect((await request(b, '/accounts/handle', 'accounts.handle.set', { ...fields(), handle })).status).toBe(409);
    }
    await accountHandle(a, 'future-person');
    await command(a, `/workspaces/${ws}/handle`, 'workspaces.handle.set', { ...fields(2), handle: 'future-team' });
    await accountHandle(a, 'current-person', 2);
    expect((await request(b, '/accounts/handle', 'accounts.handle.set', { ...fields(), handle: 'future-person' })).status).toBe(409);
    expect((await request(b, '/accounts/handle/reserve', 'accounts.handle.reserve', { ...fields(0), handle: 'future-person' })).status).toBe(409);
    const rows = (await db.prepare("SELECT handle,status,reserved_by_account_id FROM public_handles WHERE handle IN ('future-person','future-team') ORDER BY handle").all()).results;
    expect(rows).toEqual([
      { handle: 'future-person', status: 'alias', reserved_by_account_id: null },
      { handle: 'future-team', status: 'active', reserved_by_account_id: null },
    ]);
    await expect(db.prepare("DELETE FROM public_handles WHERE handle='future-person'").run()).rejects.toThrow('public handles cannot be recycled');
  });

  it('bounds pending reservations, allowing an existing reservation retry and capacity reuse after activation', async () => {
    const a = await identity();
    await db.batch(Array.from({ length: 20 }, (_, index) => db.prepare("INSERT INTO public_handles(handle,kind,status,reserved_by_account_id,created_at,updated_at) VALUES(?,'reservation','reserved',?,?,?)").bind(`reserved-${index}`, a.account, now(), now())));
    expect(await json(await request(a, '/accounts/handle/reserve', 'accounts.handle.reserve', { ...fields(0), handle: 'twenty-first' }), 429)).toMatchObject({ error: { code: 'QUOTA_EXCEEDED' } });
    await command(a, '/accounts/handle/reserve', 'accounts.handle.reserve', { ...fields(0), handle: 'reserved-0' });
    await accountHandle(a, 'reserved-0');
    await command(a, '/accounts/handle/reserve', 'accounts.handle.reserve', { ...fields(0), handle: 'twenty-first' });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM public_handles WHERE status='reserved' AND reserved_by_account_id=?").bind(a.account).first()).toEqual({ n: 20 });
  });

  it('resolves the exact project, Bucket and repository and publishes matching canonical/legacy clone URLs', async () => {
    const a = await identity(), first = await repository(a, { projectSlug: 'first', name: 'repo-one' });
    const second = await repository(a, { workspace: first.workspace, projectSlug: 'second', name: 'repo-two' });
    for (const repo of [first, second]) {
      const response = await publicResolve(repo.url);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      const legacy = `permahub://${a.owner}/${repo.name}`;
      expect(await json<Resolution>(response)).toEqual({ legacy_owner: a.owner, repo: repo.name, bucket_id: repo.bucket, clone_url: repo.url, legacy_clone_url: legacy, authenticated: false });
      expect((await repositories(a, repo.bucket)).items).toEqual([expect.objectContaining({ name: repo.name, clone_url: repo.url, legacy_clone_url: legacy })]);
    }
    await expectHidden(await publicResolve('permahub://team/unknown/source'));
    await expectHidden(await publicResolve('permahub://team/first/unknown'));
    expect((await publicResolve('permahub://team/first/source/missing')).status).toBe(400);
  });

  it('keeps private aliases anonymous to strangers while ACL members get authenticated bindings and public strangers do not', async () => {
    const a = await identity(), viewer = await identity(), stranger = await identity();
    const repo = await repository(a, { visibility: 'private', name: 'private-repo' });
    const publicRepo = await repository(a, { workspace: repo.workspace, projectSlug: 'public', name: 'public-repo' });
    await member('workspace', repo.workspace, viewer, 'viewer');
    await expectHidden(await publicResolve(repo.url));
    await expectHidden(await resolve(stranger, repo.url));
    for (const actor of [a, viewer]) {
      expect(await json<Resolution>(await resolve(actor, repo.url))).toMatchObject({ legacy_owner: a.owner, repo: 'private-repo', bucket_id: repo.bucket, authenticated: true });
    }
    const publicUrl = publicRepo.url;
    expect(await json<Resolution>(await resolve(stranger, publicUrl))).toMatchObject({ repo: 'public-repo', authenticated: false });
    expect(await json<Resolution>(await publicResolve(publicUrl))).toMatchObject({ repo: 'public-repo', authenticated: false });
    await db.prepare("UPDATE access_members SET removed_at=? WHERE scope='workspace' AND resource_id=? AND account_id=?").bind(now(), repo.workspace, viewer.account).run();
    await expectHidden(await resolve(viewer, repo.url));
  });

  it('omits internal workspace/project segments from personal URLs and follows old account handles to the new canonical URL', async () => {
    const a = await identity(), viewer = await identity();
    await accountHandle(a, 'alice');
    const created = await command(a, '/bucket/standalone', 'bucket.standalone.create', { ...fields(0), name: 'notes' });
    await db.prepare("UPDATE bucket_git SET name='journal',visibility='public' WHERE bucket_id=?").bind(created.resource_id).run();
    await member('bucket', created.resource_id, viewer, 'viewer');
    const url = 'permahub://alice/notes';
    expect((await repositories(a, created.resource_id)).items[0]).toMatchObject({ clone_url: url, legacy_clone_url: `permahub://${a.owner}/journal` });
    const internal = await db.prepare('SELECT workspace_id,project_id FROM standalone_bucket_containers WHERE account_id=?').bind(a.account).first<{ workspace_id: string; project_id: string }>();
    expect(internal).not.toBeNull();
    expect(url).not.toContain(internal!.workspace_id);
    expect(url).not.toContain(internal!.project_id);
    expect(await json<Resolution>(await resolve(viewer, url))).toMatchObject({ bucket_id: created.resource_id, authenticated: true });
    await accountHandle(a, 'alice-new', 2);
    expect(await json<Resolution>(await publicResolve(url))).toMatchObject({ clone_url: 'permahub://alice-new/notes', authenticated: false });
    expect((await repositories(a, created.resource_id)).items[0]).toMatchObject({ clone_url: 'permahub://alice-new/notes' });
    expect((await publicResolve('permahub://alice/personal/notes/journal')).status).toBe(400);
  });

  it('creates a cloneable personal bucket atomically, exposes its URL in bucket.query and replays creation once', async () => {
    const actor = await identity();
    await accountHandle(actor, 'bucket-owner');
    const payload = { ...fields(0), name: 'nasa-2026' };
    const created = await command(actor, '/bucket/standalone', 'bucket.standalone.create', payload);
    expect(await command(actor, '/bucket/standalone', 'bucket.standalone.create', payload)).toEqual(created);
    const page = await json<{items: Array<Record<string, unknown>>}>(await request(actor, '/bucket/query', 'bucket.query', {}));
    expect(page.items).toHaveLength(1);
    const bucket = page.items[0]!;
    expect(bucket).toMatchObject({id: created.resource_id, clone_url: 'permahub://bucket-owner/nasa-2026', visibility: 'private', default_branch: 'main'});
    expect(await json<Resolution>(await resolve(actor, String(bucket.clone_url)))).toMatchObject({bucket_id: created.resource_id, repo: bucket.git_name, authenticated: true});
    await expectHidden(await publicResolve(String(bucket.clone_url)));
    expect((await repositories(actor, created.resource_id)).items).toHaveLength(1);
    await command(actor, `/bucket/${created.resource_id}/git/configure`, 'bucket.git.configure', {...fields(1), visibility: 'public', default_branch: 'trunk'});
    expect(await json<Resolution>(await publicResolve(String(bucket.clone_url)))).toMatchObject({bucket_id: created.resource_id, authenticated: false});
  });

  it('hides deleted buckets/workspaces, archived parents and suspended storage accounts from both resolvers', async () => {
    const a = await identity(), stranger = await identity(), repo = await repository(a);
    const hidden = async () => {
      await expectHidden(await publicResolve(repo.url));
      await expectHidden(await resolve(stranger, repo.url));
    };
    for (const [kind, id] of [['bucket', repo.bucket], ['workspace', repo.workspace]] as const) {
      await db.prepare("INSERT INTO resource_deletions(kind,resource_id,deletion_id,deleted_at,restore_until,deleted_by,restore_owner,status,version) VALUES(?,?,?,?,?,?,?,'deleted',1)")
        .bind(kind, id, unique('deletion'), now(), now() + 86400, a.account, a.account).run();
      await hidden();
      await db.prepare("UPDATE resource_deletions SET status='restored' WHERE kind=? AND resource_id=?").bind(kind, id).run();
      expect((await publicResolve(repo.url)).status).toBe(200);
    }
    await db.prepare("UPDATE projects SET status='archived' WHERE id=?").bind(repo.project).run();
    await hidden();
    await db.prepare("UPDATE projects SET status='active' WHERE id=?").bind(repo.project).run();
    await db.prepare("UPDATE workspaces SET status='archived' WHERE id=?").bind(repo.workspace).run();
    await hidden();
    await db.prepare("UPDATE workspaces SET status='active' WHERE id=?").bind(repo.workspace).run();
    await db.prepare("UPDATE accounts SET status='suspended' WHERE id=?").bind(a.account).run();
    await hidden();
  });

  it('round-trips Unicode, spaces and reserved characters in Bucket labels with exactly one percent decoding', async () => {
    const a = await identity(), repo = await repository(a, { bucketName: 'Mã nguồn 你好 !' });
    const url = 'permahub://team/code/M%C3%A3%20ngu%E1%BB%93n%20%E4%BD%A0%E5%A5%BD%20%21';
    expect((await repositories(a, repo.bucket)).items[0]).toMatchObject({ clone_url: url });
    expect(await json<Resolution>(await publicResolve(url))).toMatchObject({ clone_url: url, bucket_id: repo.bucket });
    expect(await json<Resolution>(await resolve(a, 'permahub://team/code/Mã nguồn 你好 !'))).toMatchObject({ clone_url: url });
    const literal = await repository(a, { workspace: repo.workspace, projectSlug: 'literal', bucketName: 'literal%2Fname', name: 'percent' });
    const literalUrl = 'permahub://team/literal/literal%252Fname';
    expect(await json<Resolution>(await publicResolve(literalUrl))).toMatchObject({ clone_url: literalUrl, bucket_id: literal.bucket });
  });

  it('returns null clone URLs for metadata names the Git transport cannot represent', async () => {
    const a = await identity(), ws = await workspace(a), bucketNames = ['bad/name', 'bad\\name', '.', '..', 'bad\u0001name'];
    for (const [index, bucketName] of bucketNames.entries()) {
      const repo = await repository(a, { workspace: ws, projectSlug: `invalid-${index}`, bucketName, name: `repo-${index}` });
      expect((await repositories(a, repo.bucket)).items[0]).toMatchObject({ clone_url: null, legacy_clone_url: `permahub://${a.owner}/${repo.name}` });
    }
    const repo = await repository(a, { workspace: ws, projectSlug: 'unsupported', name: 'Mixed.Repo' });
    await repository(a, { workspace: ws, projectSlug: 'long-name', name: 'a'.repeat(64) });
    for (const row of (await repositories(a, repo.bucket)).items) expect(row).toMatchObject({ clone_url: null, legacy_clone_url: null });
  });

  it('rejects ambiguous, malformed and encoded path traversal inputs before alias lookup', async () => {
    const a = await identity();
    await repository(a);
    const invalid = [
      'permahub://team', 'permahub://team/code/source/repo/extra', 'permahub://TEAM/code/source/repo',
      'permahub://team/code/', 'permahub://team/code/%2F', 'permahub://team/code/%5C',
      'permahub://team/code/%00', 'permahub://team/code/%2E', 'permahub://team/code/%2E%2E',
      'permahub://team/code/%GG', 'permahub://team/code/%C3%28',
      'permahub://team/code/source/repo?x=1', 'permahub://team/code/source/repo#main',
      'permahub://team/code/source/Repo', 'permahub://team%2Fextra/code/source/repo',
    ];
    for (const url of invalid) expect((await resolve(a, url)).status, url).toBe(400);
    for (const path of ['team/code/%2F', 'team/code/%5C', 'team/code/%GG', 'team/code/%C3%28', 'team/code/source/repo?x=1']) {
      const response = await SELF.fetch(`https://api.permahub.click/api/v1/git/resolve/${path}`);
      expect(response.status, `${path}: ${await response.clone().text()}`).toBe(400);
    }
  });
});
