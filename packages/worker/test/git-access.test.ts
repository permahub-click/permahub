import worker from '../src/index';
import { GitReadBudget, reachableGitObject } from '../src/modules/access/legacy-read';
import { env, SELF, fetchMock, runInDurableObject } from 'cloudflare:test';
import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { base64url, digest, encoder, fromBase64, gitSha, hex, privateKey, type KeyFile, type ObjectMapping } from '@permahub/shared';
import { signV2Envelope } from '@permahub/shared/contracts/v2';
import { catalog, repoStub, type Env } from '../src/core';

const db = env.CONTROL_DB;
const runtime = env as unknown as Env;
const now = () => Math.floor(Date.now() / 1000);
const account = (key: KeyFile) => `acct_${key.public_key}`;
const owner = (key: KeyFile) => `ed25519:${key.public_key}`;
interface FixtureObject { mapping: ObjectMapping; data: Uint8Array }

async function identity(seed: string): Promise<KeyFile> {
  const seedHex = seed.repeat(32);
  const jwk = await crypto.subtle.exportKey('jwk', await privateKey(seedHex));
  const key: KeyFile = { version: 1, algorithm: 'ed25519', private_key: seedHex, public_key: hex(fromBase64(jwk.x!)) };
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES(?,'active',1,?)").bind(account(key), now()),
    db.prepare("INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','active',?)").bind(`key_${key.public_key}`, account(key), key.public_key, now()),
    db.prepare('INSERT INTO legacy_owners VALUES(?,?,2)').bind(owner(key), account(key)),
  ]);
  return key;
}
async function repository(key: KeyFile, name: string, visibility = 'private') {
  const workspace = `workspace-${name}`, project = `project-${name}`, bucket = `bucket-${name}`;
  await db.batch([
    db.prepare("INSERT INTO workspaces VALUES(?,?,'Git fixture','active',1,?)").bind(workspace, account(key), now()),
    db.prepare("INSERT INTO projects VALUES(?,?,?,?,'bucket','active',1,?)").bind(project, account(key), workspace, project, now()),
    db.prepare("INSERT INTO product_resources VALUES(?,?,?,'bucket',?,1,?)").bind(bucket, account(key), project, bucket, now()),
    db.prepare("INSERT INTO bucket_repositories VALUES(?,?,?,?,?,'main','legacy-do',1,?)").bind(`repo-${name}`, account(key), bucket, name, visibility, now()),
  ]);
  return { workspace, bucket };
}
async function fixtureObject(type: ObjectMapping['object_type'], data: Uint8Array): Promise<FixtureObject> {
  return { data, mapping: { git_sha1: await gitSha(type, data), tx_id: base64url(await digest('SHA-256', data)), object_type: type, size: data.length, chunked: false } };
}
async function graph(label: string) {
  const blob = await fixtureObject('blob', encoder.encode(label));
  const tree = await fixtureObject('tree', new Uint8Array([...encoder.encode('100644 file.txt\0'), ...Buffer.from(blob.mapping.git_sha1, 'hex')]));
  const commit = await fixtureObject('commit', encoder.encode(`tree ${tree.mapping.git_sha1}\n\n${label}\n`));
  return { blob, tree, commit, objects: [commit, tree, blob] };
}
async function historicalObjects(key: KeyFile, objects: FixtureObject[]) {
  await runInDurableObject(catalog(runtime), async (_instance, state) => {
    for (const { mapping } of objects) {
      state.storage.sql.exec('INSERT OR IGNORE INTO objects VALUES(?,?)', mapping.git_sha1, JSON.stringify(mapping));
      state.storage.sql.exec('INSERT OR IGNORE INTO object_owners VALUES(?,?)', mapping.git_sha1, owner(key));
    }
    // Deliberately omit repository_objects/object_edges: this is the old schema's data.
  });
  for (const { mapping, data } of objects) {
    fetchMock.get('https://turbo-gateway.com').intercept({ path: `/${mapping.tx_id}`, method: 'GET' }).reply(200, Buffer.from(data)).persist();
  }
}
async function refs(key: KeyFile, name: string, sha: string) {
  await runInDurableObject(repoStub(runtime, owner(key), name), async (_instance, state) => {
    state.storage.sql.exec("INSERT INTO refs VALUES('refs/heads/main',?)", sha);
  });
}
async function signedRead(key: KeyFile, bucket: string, repo: string, sha: string) {
  const path = `/api/v2/bucket/${bucket}/git/read`;
  const envelope = await signV2Envelope(key, { path, action: 'bucket.git.read', environment: 'local', account_id: account(key), key_id: `key_${key.public_key}` }, { repo, kind: 'object', sha });
  return SELF.fetch(`https://api.permahub.click${path}`, { method: 'POST', body: JSON.stringify(envelope) });
}

beforeEach(() => { fetchMock.activate(); fetchMock.disableNetConnect(); });
afterEach(() => { fetchMock.deactivate(); });

describe('Git access across legacy data and mixed visibility', () => {
  it('lets an authorized viewer read historical objects, but rejects unreachable and foreign-owner hashes', async () => {
    const a = await identity('d1'), viewer = await identity('d2'), other = await identity('d3');
    const repo = await repository(a, 'historical');
    await db.prepare("INSERT INTO access_members(scope,resource_id,account_id,role,role_since,version) VALUES('workspace',?,?,'viewer',?,1)").bind(repo.workspace, account(viewer), now()).run();
    const content = await graph('historical private bytes');
    const orphan = await fixtureObject('blob', encoder.encode('unreachable bytes'));
    await historicalObjects(a, [...content.objects, orphan]);
    await refs(a, 'historical', content.commit.mapping.git_sha1);
    const response = await signedRead(viewer, repo.bucket, 'historical', content.blob.mapping.git_sha1);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({ mapping: content.blob.mapping, content_base64: base64url(content.blob.data) });
    expect((await signedRead(viewer, repo.bucket, 'historical', orphan.mapping.git_sha1)).status).toBe(404);
    expect((await signedRead(other, repo.bucket, 'historical', content.blob.mapping.git_sha1)).status).toBe(404);

    const foreign = await fixtureObject('blob', encoder.encode('another owner private bytes'));
    await historicalObjects(other, [foreign]);
    // Even a reference naming another owner's object cannot bootstrap ownership.
    await runInDurableObject(repoStub(runtime, owner(a), 'historical'), async (_instance, state) => {
      state.storage.sql.exec('UPDATE refs SET sha=?', foreign.mapping.git_sha1);
    });
    expect((await signedRead(viewer, repo.bucket, 'historical', foreign.mapping.git_sha1)).status).toBe(404);
  });

  it.each(['private', 'deleted'])('keeps a DO-only public repository readable beside a %s managed sibling', async (state) => {
    const a = await identity('d5');
    const sibling = await repository(a, 'managed-sibling', state === 'private' ? 'private' : 'public');
    const visible = await graph('DO-only public repository bytes'), hidden = await graph('managed sibling bytes');
    const orphan = await fixtureObject('blob', encoder.encode('unreachable legacy bytes'));
    await historicalObjects(a, [...visible.objects, ...hidden.objects, orphan]);
    await refs(a, 'legacy-public', visible.commit.mapping.git_sha1);
    await refs(a, 'managed-sibling', hidden.commit.mapping.git_sha1);
    await runInDurableObject(catalog(runtime), async (_instance, durableState) => {
      for (const name of ['legacy-public', 'managed-sibling']) durableState.storage.sql.exec('INSERT INTO repos VALUES(?,?)', owner(a), name);
    });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM bucket_repositories WHERE name='legacy-public'").first()).toEqual({ n: 0 });
    if (state === 'deleted') {
      await db.prepare("INSERT INTO resource_deletions(kind,resource_id,deletion_id,deleted_at,restore_until,deleted_by,restore_owner,status,version) VALUES('bucket',?,'deletion',?,?,?,?,'deleted',1)").bind(sibling.bucket, now(), now() + 86400, account(a), account(a)).run();
    }
    const url = (sha: string) => `https://api.permahub.click/api/v1/bucket/objects/${sha}`;
    expect((await SELF.fetch(`https://api.permahub.click/api/v1/bucket/${owner(a)}/legacy-public/refs`)).status).toBe(200);
    const response = await SELF.fetch(url(visible.blob.mapping.git_sha1));
    expect(response.status, await response.clone().text()).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(visible.blob.data);
    const lookup = await SELF.fetch('https://api.permahub.click/api/v1/bucket/objects/lookup', { method: 'POST', body: JSON.stringify({ shas: [visible.blob.mapping.git_sha1] }) });
    expect(lookup.status).toBe(200);
    expect(await lookup.json()).toMatchObject({ objects: { [visible.blob.mapping.git_sha1]: visible.blob.mapping } });
    expect((await SELF.fetch(url(hidden.blob.mapping.git_sha1))).status).toBe(404);
    expect((await SELF.fetch(url(orphan.mapping.git_sha1))).status).toBe(404);
    // Current managed policy must override the historical catalog name.
    await repository(a, 'legacy-public');
    expect((await SELF.fetch(url(visible.blob.mapping.git_sha1))).status).toBe(404);
  });

  it.each(['private', 'deleted'])('serves a public repository despite a %s sibling without releasing sibling objects', async (state) => {
    const a = await identity('d4');
    const publicRepo = await repository(a, 'public', 'public');
    const sibling = await repository(a, 'sibling', state === 'private' ? 'private' : 'public');
    const visible = await graph('public repository bytes'), hidden = await graph('sibling repository bytes');
    await historicalObjects(a, [...visible.objects, ...hidden.objects]);
    await refs(a, 'public', visible.commit.mapping.git_sha1);
    await refs(a, 'sibling', hidden.commit.mapping.git_sha1);
    if (state === 'deleted') {
      await db.prepare("INSERT INTO resource_deletions(kind,resource_id,deletion_id,deleted_at,restore_until,deleted_by,restore_owner,status,version) VALUES('bucket',?,'deletion',?,?,?,?,'deleted',1)").bind(sibling.bucket, now(), now() + 86400, account(a), account(a)).run();
    }
    expect((await SELF.fetch(`https://api.permahub.click/api/v1/bucket/${owner(a)}/public/refs`)).status).toBe(200);
    const url = (sha: string) => `https://api.permahub.click/api/v1/bucket/objects/${sha}`;
    for (const object of visible.objects) {
      const response = await SELF.fetch(url(object.mapping.git_sha1));
      expect(response.status, await response.clone().text()).toBe(200);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(object.data);
    }
    expect((await SELF.fetch(url(hidden.blob.mapping.git_sha1))).status).toBe(404);
    const lookup = await SELF.fetch('https://api.permahub.click/api/v1/bucket/objects/lookup', { method: 'POST', body: JSON.stringify({ shas: [visible.blob.mapping.git_sha1] }) });
    expect(lookup.status).toBe(200);
    expect(await lookup.json()).toMatchObject({ objects: { [visible.blob.mapping.git_sha1]: visible.blob.mapping } });
    // Removing the last public path also removes anonymous object access.
    await db.prepare("UPDATE bucket_repositories SET visibility='private' WHERE bucket_id=?").bind(publicRepo.bucket).run();
    expect((await SELF.fetch(url(visible.blob.mapping.git_sha1))).status).toBe(404);
  });
});

it('deduplicates 256 equal public hashes and skips unrelated blob content during traversal', async () => {
  const a = await identity('d6');
  await repository(a,'visible','public');
  await repository(a,'private-sibling','private');
  const target = await fixtureObject('blob', encoder.encode('requested'));
  const sibling = await fixtureObject('blob', encoder.encode('unrelated'));
  const tree = await fixtureObject('tree',new Uint8Array([
    ...encoder.encode('100644 a\0'), ...Buffer.from(target.mapping.git_sha1,'hex'),
    ...encoder.encode('100644 b\0'), ...Buffer.from(sibling.mapping.git_sha1,'hex'),
  ]));
  await historicalObjects(a,[tree,target]);
  // The sibling exists in the catalog but has no gateway fixture.
  await runInDurableObject(catalog(runtime),async (_,state)=>{
    state.storage.sql.exec('INSERT INTO objects VALUES(?,?)',sibling.mapping.git_sha1,JSON.stringify(sibling.mapping));
    state.storage.sql.exec('INSERT INTO object_owners VALUES(?,?)',sibling.mapping.git_sha1,owner(a));
  });
  await refs(a,'visible',tree.mapping.git_sha1);
  const sha=target.mapping.git_sha1;
  const response=await SELF.fetch('https://api.permahub.click/api/v1/bucket/objects/lookup',{
    method:'POST',body:JSON.stringify({shas:Array(256).fill(sha)})
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({objects:{[sha]:target.mapping}});
});

it('shares traversal and byte limits across graphs and checks the edge limiter before lookup',async()=>{
  const target=await fixtureObject('blob',encoder.encode('test'));
  const sha=target.mapping.git_sha1;
  const budget=new GitReadBudget();
  budget.consume('objects',4095);
  const read=async()=>target;
  await reachableGitObject(sha,{main:sha},read,budget);
  await expect(reachableGitObject(sha,{other:sha},read,budget)).rejects.toMatchObject({status:429});
  const bytes=new GitReadBudget();
  bytes.consume('bytes',64*1024*1024-4);
  await reachableGitObject(sha,{main:sha},read,bytes);
  expect(()=>bytes.checkSize(1)).toThrow();
  for(let i=0;i<512;i++) bytes.consume('repositories');
  expect(()=>bytes.consume('repositories')).toThrow();
  const limited={...runtime,GIT_READ_LIMITER:{limit:async()=>({success:false})}};
  const response=await worker.fetch(new Request('https://api.permahub.click/api/v1/bucket/objects/lookup',{
    method:'POST',body:JSON.stringify({shas:[sha]})
  }),limited);
  expect(response.status).toBe(429);
});

it('counts shared refs once and bounds queued Git nodes before scheduling reads', async () => {
  const target=await fixtureObject('blob',encoder.encode('shared'));
  const sha=target.mapping.git_sha1;
  const refs=Object.fromEntries(Array.from({length:256},(_,i)=>[String(i),sha]));
  let reads=0;
  const read=async()=>{reads++;return target;};
  const budget=new GitReadBudget();
  budget.consume('objects',4095);
  await reachableGitObject(sha,refs,read,budget);
  expect(reads).toBe(1);
  const large=Object.fromEntries(Array.from({length:4097},(_,i)=>[String(i),i.toString(16).padStart(40,'0')]));
  await expect(reachableGitObject(sha,large,read)).rejects.toMatchObject({status:429});
  expect(reads).toBe(1);
});

it('reads a small historical target alongside 80 MiB of metadata-only siblings across public repositories', async () => {
  const a = await identity('d7');
  await repository(a, 'private', 'private');
  const target = await fixtureObject('blob', encoder.encode('small'));
  const entries = Array.from({ length: 80 }, (_, i) => ({
    ...target.mapping,
    size: 1024 * 1024,
    git_sha1: (i + 1).toString(16).padStart(40, '0'),
    tx_id: (i + 1).toString(16).padStart(43, 'a'),
  }));
  const tree = await fixtureObject('tree', new Uint8Array([target.mapping, ...entries].flatMap((mapping, i) =>
    [...encoder.encode('100644 file-' + String(i).padStart(3, '0') + '\0'), ...Buffer.from(mapping.git_sha1, 'hex')])));
  await historicalObjects(a, [tree, target]);
  await runInDurableObject(catalog(runtime), async (_, state) => {
    for (const entry of entries) {
      state.storage.sql.exec('INSERT INTO objects VALUES(?,?)', entry.git_sha1, JSON.stringify(entry));
      state.storage.sql.exec('INSERT INTO object_owners VALUES(?,?)', entry.git_sha1, owner(a));
    }
    for (let i = 0; i < 16; i++) state.storage.sql.exec('INSERT INTO repos VALUES(?,?)', owner(a), 'earlier-' + i);
    state.storage.sql.exec('INSERT INTO repos VALUES(?,?)', owner(a), 'visible');
  });
  await refs(a, 'visible', tree.mapping.git_sha1);
  const response = await SELF.fetch('https://api.permahub.click/api/v1/bucket/objects/' + target.mapping.git_sha1);
  expect(response.status).toBe(200);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(target.data);
});
