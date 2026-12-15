import { base64url, digest, encoder, fromBase64, gitSha, hex, privateKey, type KeyFile, type ObjectMapping } from '@permahub/shared';
import { signV2Envelope } from '@permahub/shared/contracts/v2';
import { env } from 'cloudflare:test';
import { Buffer } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../src/core';
import { createBucketDataRouter } from '../src/modules/access/legacy-read';
import { staticBucketAssets, validateStaticOutputDirectory } from '../src/modules/access/static-bucket';

type GitObject = { mapping: ObjectMapping; data: Uint8Array };

async function object(
  object_type: ObjectMapping['object_type'],
  data: Uint8Array,
  options: Partial<ObjectMapping> = {},
): Promise<GitObject> {
  return {
    data,
    mapping: {
      git_sha1: await gitSha(object_type, data),
      tx_id: base64url(await digest('SHA-256', data)),
      object_type,
      size: data.byteLength,
      backend: 'irys',
      network: 'irys-devnet',
      chunked: false,
      ...options,
    },
  };
}

const blob = (text: string, options?: Partial<ObjectMapping>) => object('blob', encoder.encode(text), options);
const tree = (rows: [mode: string, name: string, value: GitObject][]) =>
  object('tree', Buffer.concat(rows.flatMap(([mode, name, value]) => [
    Buffer.from(`${mode} ${name}\0`),
    Buffer.from(value.mapping.git_sha1, 'hex'),
  ])));

async function fixture(output: GitObject, extras: GitObject[]) {
  const privateSource = await blob('source only — not present in output');
  const root = await tree([
    ['40000', 'dist', output],
    ['100644', 'source.ts', privateSource],
  ]);
  const commit = await object('commit', encoder.encode(`tree ${root.mapping.git_sha1}\n\nTest commit\n`));
  const graph = new Map([commit, root, output, privateSource, ...extras].map((item) => [item.mapping.git_sha1, item]));
  const read = vi.fn(async (id: string) => {
    const item = graph.get(id);
    if (!item || await gitSha(item.mapping.object_type, item.data) !== id) throw new Error('Unverified Git object');
    return item;
  });
  return { commit, privateSource, read };
}

describe('static output from a pinned Bucket commit', () => {
  it('imports only the explicit output tree and returns sorted raw-byte references', async () => {
    const index = await blob('<!doctype html><title>Launch</title>');
    const script = await blob('console.log("launch");');
    const assets = await tree([['100644', 'app.js', script]]);
    const output = await tree([
      ['40000', 'assets', assets],
      ['100644', 'index.html', index],
    ]);
    const { commit, privateSource, read } = await fixture(output, [assets, index, script]);
    await expect(staticBucketAssets(commit.mapping.git_sha1, 'dist', read)).resolves.toEqual([
      {
        path: 'assets/app.js',
        locator: script.mapping.tx_id,
        sha256: Buffer.from(await digest('SHA-256', script.data)).toString('hex'),
        size: script.data.byteLength,
      },
      {
        path: 'index.html',
        locator: index.mapping.tx_id,
        sha256: Buffer.from(await digest('SHA-256', index.data)).toString('hex'),
        size: index.data.byteLength,
      },
    ]);
    expect(read).not.toHaveBeenCalledWith(privateSource.mapping.git_sha1);
  });

  it.each(['.', '', '/', '../dist', 'dist/.git', 'dist/node_modules', 'dist//assets', 'dist\\assets'])(
    'rejects the root or unsafe output path %j before reading objects',
    async (directory) => {
      const read = vi.fn();
      expect(() => validateStaticOutputDirectory(directory)).toThrow();
      await expect(staticBucketAssets('1'.repeat(40), directory, read)).rejects.toMatchObject({
        code: 'ARTIFACT_INVALID',
      });
      expect(read).not.toHaveBeenCalled();
    },
  );

  it('requires index.html at the output root rather than in a nested folder', async () => {
    const index = await blob('<h1>Nested only</h1>');
    const nested = await tree([['100644', 'index.html', index]]);
    const output = await tree([['40000', 'assets', nested]]);
    const { commit, read } = await fixture(output, [nested, index]);
    await expect(staticBucketAssets(commit.mapping.git_sha1, 'dist', read)).rejects.toThrow(
      'Build output must contain index.html at its root.',
    );
  });

  it.each([
    ['120000', 'index.html', {}, 'symbolic links'],
    ['160000', 'vendor', {}, 'submodules'],
    ['100644', 'index.html', { chunked: true }, 'native Devnet data'],
    ['100644', 'index.html', { network: 'arweave' }, 'native Devnet data'],
    ['100644', '.env', {}, 'unsafe, hidden, or ambiguous path'],
  ] satisfies [string, string, Partial<ObjectMapping>, string][])(
    'fails closed for %s %s (%j)',
    async (mode, name, options, reason) => {
      const file = await blob('do not publish', options);
      const output = await tree([[mode, name, file]]);
      const { commit, read } = await fixture(output, [file]);
      await expect(staticBucketAssets(commit.mapping.git_sha1, 'dist', read)).rejects.toThrow(reason);
    },
  );

  it('uses a typed manifest locator for a native Git blob larger than one upload', async () => {
    const index = await blob('<h1>Static</h1>');
    const script = await blob('x'.repeat(1_275_334), { chunked: true });
    const output = await tree([['100644', 'index.html', index], ['100644', 'app.js', script]]);
    const { commit, read } = await fixture(output, [index, script]);
    const result = await staticBucketAssets(commit.mapping.git_sha1, 'dist', read);
    expect(result[0]).toMatchObject({ path:'app.js', locator:'chunks_' + script.mapping.tx_id, size:1_275_334 });
  });

  it('rejects case-insensitive aliasing and Git LFS pointers', async () => {
    const index = await blob('<h1>Page</h1>');
    const caseCollision = await tree([
      ['100644', 'INDEX.html', index],
      ['100644', 'index.html', index],
    ]);
    const collision = await fixture(caseCollision, [index]);
    await expect(staticBucketAssets(collision.commit.mapping.git_sha1, 'dist', collision.read)).rejects.toThrow(
      'unsafe, hidden, or ambiguous path',
    );
    const pointer = await blob('version https://git-lfs.github.com/spec/v1\noid sha256:1234\nsize 10\n');
    const lfs = await fixture(await tree([['100644', 'index.html', pointer]]), [pointer]);
    await expect(staticBucketAssets(lfs.commit.mapping.git_sha1, 'dist', lfs.read)).rejects.toThrow('Git LFS pointer');
  });
});


describe('signed Bucket static asset query', () => {
  it('reads only the selected current commit and denies unrelated accounts before reading any object', async () => {
    const db = env.CONTROL_DB;
    const now = Math.floor(Date.now() / 1000);
    const makeAccount = async () => {
      const seed = hex(crypto.getRandomValues(new Uint8Array(32)));
      const jwk = await crypto.subtle.exportKey('jwk', await privateKey(seed));
      const key: KeyFile = {
        version: 1, algorithm: 'ed25519', private_key: seed, public_key: hex(fromBase64(jwk.x!)),
      };
      const account = `account_${key.public_key}`,
        keyId = `key_${key.public_key}`,
        owner = `ed25519:${key.public_key}`;
      await db.batch([
        db.prepare("INSERT INTO accounts VALUES(?,'active',1,?)").bind(account, now),
        db.prepare("INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','active',?)")
          .bind(keyId, account, key.public_key, now),
        db.prepare('INSERT INTO legacy_owners VALUES(?,?,2)').bind(owner, account),
      ]);
      return { key, account, keyId };
    };
    const account = await makeAccount(), unauthorized = await makeAccount();
    await db.batch([
      db.prepare("INSERT INTO workspaces VALUES('workspace-static',?,'Static fixture','active',1,?)").bind(account.account, now),
      db.prepare("INSERT INTO projects VALUES('project-static',?,'workspace-static','site-source','bucket','active',1,?)").bind(account.account, now),
      db.prepare("INSERT INTO product_resources VALUES('bucket-static',?,'project-static','bucket','site-source',1,?)").bind(account.account, now),
      db.prepare("INSERT INTO bucket_git VALUES('repo-static',?,'bucket-static','site-source','private','main','legacy-do',1,?)").bind(account.account, now),
    ]);
    const file = await blob('<h1>Test deployment</h1>');
    const { commit, read } = await fixture(await tree([['100644', 'index.html', file]]), [file]);
    const branch = 'refs/heads/main';
    const router = createBucketDataRouter({
      readRefs: async () => ({ refs: { [branch]: commit.mapping.git_sha1 }, head: branch }),
      readObject: async (_env, sha) => read(sha),
    });
    const app = new Hono<{ Bindings: Env }>().route('/api/v2', router);
    const path = '/api/v2/bucket/bucket-static/git/read';
    const query = async (identity: Awaited<ReturnType<typeof makeAccount>>, sha: string) => {
      const envelope = await signV2Envelope(identity.key, {
        path, action: 'bucket.git.read', environment: 'local', account_id: identity.account, key_id: identity.keyId,
      }, {
        kind: 'static-assets', repo: 'site-source', ref: branch, directory: 'dist', sha,
      });
      return app.request(`https://api.permahub.click${path}`, { method: 'POST', body: JSON.stringify(envelope) }, env as unknown as Env);
    };
    const moved = await query(account, 'f'.repeat(40));
    expect(moved.status, await moved.clone().text()).toBe(409);
    const denied = await query(unauthorized, commit.mapping.git_sha1);
    expect(denied.status, await denied.clone().text()).toBe(404);
    expect(read).not.toHaveBeenCalled();

    const response = await query(account, commit.mapping.git_sha1);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toMatchObject({
      commit: commit.mapping.git_sha1,
      directory: 'dist',
      contents: [{ path: 'index.html', locator: file.mapping.tx_id }],
    });
  });
});
