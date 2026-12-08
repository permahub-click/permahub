import { test, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { loginKey } from './keys';
import { saveAccountBinding } from './auth';
import { gitAuthRequest } from './git-auth';
import { verifyV2Envelope } from '@permahub/shared/contracts/v2';
let home: string, oldHome: string | undefined, oldPassphrase: string | undefined;
const isolatedVariables = ['PERMAHUB_API_URL', 'PERMAHUB_ENVIRONMENT', 'PERMAHUB_KEY_FILE'] as const;
let savedVariables: (string | undefined)[];
beforeEach(async () => {
  home = await mkdtemp('/tmp/permahub-git-auth-');
  oldHome = process.env.HOME;
  oldPassphrase = process.env.PERMAHUB_KEY_PASSPHRASE;
  process.env.HOME = home;
  delete process.env.PERMAHUB_KEY_PASSPHRASE;
  savedVariables = isolatedVariables.map((name) => process.env[name]);
  for (const name of isolatedVariables) delete process.env[name];
});
afterEach(async () => {
  if (oldHome === undefined) delete process.env.HOME;
  else process.env.HOME = oldHome;
  if (oldPassphrase === undefined) delete process.env.PERMAHUB_KEY_PASSPHRASE;
  else process.env.PERMAHUB_KEY_PASSPHRASE = oldPassphrase;
  for (const [index, name] of isolatedVariables.entries()) {
    const saved = savedVariables[index];
    if (saved === undefined) delete process.env[name];
    else process.env[name] = saved;
  }
  if (!home.startsWith('/tmp/permahub-git-auth-') || home === '/tmp/permahub-git-auth-')
    throw new Error('Unsafe Git auth fixture cleanup');
  await rm(home, { recursive: true, force: true });
});
const api = 'https://api.permahub.click',
  owner = `ed25519:${'a'.repeat(64)}`;
test('Git discovery uses the saved actor account while targeting another canonical owner', async () => {
  const key = await loginKey();
  await saveAccountBinding(
    {
      api,
      environment: 'local',
      account_id: 'acct_collaborator',
      key_id: `key_${key.public_key}`,
      public_key: key.public_key,
    },
    key,
  );
  const result = await gitAuthRequest(
    { operation: 'discover', api, owner, repo: 'private-repo' },
    {
      selectedEnvironment: 'local',
      fetch: async (_url, init) => {
        const envelope = await verifyV2Envelope(JSON.parse(String(init!.body)), {
          method: 'POST',
          path: '/api/v2/bucket/repos/query',
          action: 'bucket.repos.query',
          environment: 'local',
        });
        expect(envelope.account_id).toBe('acct_collaborator');
        expect(envelope.public_key).toBe(key.public_key);
        return Response.json({
          items: [{ bucket_id: 'bucket_shared', name: 'private-repo', legacy_owner: owner }],
          next_cursor: null,
        });
      },
    },
  );
  expect(result).toEqual({ configured: true, managed: true, bucket_id: 'bucket_shared', environment: 'local' });
});
test('Git bridge restricts signed intent to bucket reads and alias writes and propagates viewer rejection', async () => {
  const key = await loginKey();
  await saveAccountBinding(
    {
      api,
      environment: 'local',
      account_id: 'acct_viewer',
      key_id: `key_${key.public_key}`,
      public_key: key.public_key,
    },
    key,
  );
  const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
    const envelope = await verifyV2Envelope(JSON.parse(String(init!.body)), {
      method: 'POST',
      path: '/api/v2/legacy-alias/write',
      action: 'legacy_alias_write',
      environment: 'local',
    });
    expect(envelope.payload).toEqual({
      idempotency_key: 'git-write',
      legacy_owner: owner,
      repo: 'private-repo',
      action: 'refs/update',
      payload: { updates: [] },
    });
    return Response.json(
      { error: { code: 'FORBIDDEN', message: 'Viewer cannot write', retryable: false } },
      { status: 403 },
    );
  };
  await expect(
    gitAuthRequest(
      {
        operation: 'write',
        api,
        owner,
        repo: 'private-repo',
        action: 'refs/update',
        payload: { updates: [] },
        idempotency_key: 'git-write',
      },
      { selectedEnvironment: 'local', fetch },
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    gitAuthRequest(
      { operation: 'write', api, owner, repo: 'private-repo', action: 'keys.add', payload: {}, idempotency_key: 'bad' },
      { selectedEnvironment: 'local', fetch },
    ),
  ).rejects.toThrow('Invalid authenticated Git write');
  await expect(
    gitAuthRequest(
      {
        operation: 'read',
        api: 'https://attacker.invalid',
        owner,
        repo: 'private-repo',
        kind: 'refs',
        bucket_id: 'bucket_shared',
      },
      { selectedEnvironment: 'local', fetch },
    ),
  ).rejects.toThrow('configured account API');
});
test('anonymous discovery never creates a key or sends account requests without a matching binding', async () => {
  const request = { operation: 'discover', api, owner, repo: 'public-repo' };
  const fetch = async () => {
    throw new Error('Unexpected account request');
  };
  expect(await gitAuthRequest(request, { fetch })).toEqual({ configured: false });
  expect(await readdir(home)).toEqual([]);
  const key = await loginKey();
  await saveAccountBinding(
    {
      api: 'https://other-api.invalid',
      environment: 'local',
      account_id: 'acct_other',
      key_id: `key_${key.public_key}`,
      public_key: key.public_key,
    },
    key,
  );
  expect(await gitAuthRequest(request, { fetch })).toEqual({ configured: false });
});
test('Git requires an explicit environment when bindings share an API and signs only as the selected account', async () => {
  const key = await loginKey();
  for (const environment of ['local', 'sandbox', 'production'] as const) {
    await saveAccountBinding(
      {
        api,
        environment,
        account_id: `acct_${environment}`,
        key_id: `key_${key.public_key}`,
        public_key: key.public_key,
      },
      key,
    );
  }
  let calls = 0;
  const request = { operation: 'discover', api, owner, repo: 'private-repo' };
  const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
    calls++;
    const envelope = await verifyV2Envelope(JSON.parse(String(init!.body)), {
      method: 'POST',
      path: '/api/v2/bucket/repos/query',
      action: 'bucket.repos.query',
      environment: 'sandbox',
    });
    expect(envelope.account_id).toBe('acct_sandbox');
    return Response.json({ items: [], next_cursor: null });
  };
  await expect(gitAuthRequest(request, { fetch })).rejects.toThrow('Multiple account environments');
  expect(calls).toBe(0);
  process.env.PERMAHUB_ENVIRONMENT = 'sandbox';
  expect(await gitAuthRequest(request, { fetch })).toEqual({ configured: true, managed: false });
  expect(calls).toBe(1);
});
test('an unmatched explicit environment rejects discovery instead of downgrading a bound key to legacy writes', async () => {
  const key = await loginKey();
  await saveAccountBinding(
    {
      api,
      environment: 'production',
      account_id: 'acct_production',
      key_id: `key_${key.public_key}`,
      public_key: key.public_key,
    },
    key,
  );
  process.env.PERMAHUB_ENVIRONMENT = 'sandbox';
  let calls = 0;
  await expect(
    gitAuthRequest(
      { operation: 'discover', api, owner, repo: 'public-repo' },
      {
        fetch: async () => {
          calls++;
          return Response.json({ items: [], next_cursor: null });
        },
      },
    ),
  ).rejects.toThrow('No account binding matches PERMAHUB_ENVIRONMENT');
  expect(calls).toBe(0);
});
test('discovery pages by cursor and matches both canonical owner and repository name', async () => {
  const key = await loginKey();
  await saveAccountBinding(
    {
      api,
      environment: 'local',
      account_id: 'acct_member',
      key_id: `key_${key.public_key}`,
      public_key: key.public_key,
    },
    key,
  );
  let calls = 0;
  const result = await gitAuthRequest(
    { operation: 'discover', api, owner, repo: 'private-repo' },
    {
      fetch: async (_url, init) => {
        const envelope = await verifyV2Envelope(JSON.parse(String(init!.body)), {
          method: 'POST',
          path: '/api/v2/bucket/repos/query',
          action: 'bucket.repos.query',
          environment: 'local',
        });
        if (++calls === 1) {
          expect(envelope.payload).toEqual({ limit: 100 });
          return Response.json({
            items: [
              { bucket_id: 'bucket_wrong_owner', name: 'private-repo', legacy_owner: `ed25519:${'b'.repeat(64)}` },
              { bucket_id: 'bucket_wrong_repo', name: 'other-repo', legacy_owner: owner },
            ],
            next_cursor: 'page-two',
          });
        }
        expect(envelope.payload).toEqual({ limit: 100, cursor: 'page-two' });
        return Response.json({
          items: [{ bucket_id: 'bucket_private', name: 'private-repo', legacy_owner: owner }],
          next_cursor: null,
        });
      },
    },
  );
  expect(result).toMatchObject({ configured: true, managed: true, bucket_id: 'bucket_private' });
  expect(calls).toBe(2);
});
test('Git object reads allow large signed responses while refs retain the normal transport limit', async () => {
  const key = await loginKey();
  await saveAccountBinding(
    {
      api,
      environment: 'local',
      account_id: 'acct_member',
      key_id: `key_${key.public_key}`,
      public_key: key.public_key,
    },
    key,
  );
  const content = Buffer.alloc(1_100_001, 7).toString('base64url'),
    sha = 'c'.repeat(40);
  const request = { operation: 'read', api, owner, repo: 'private-repo', bucket_id: 'bucket_private' };
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toBe(`${api}/api/v2/bucket/bucket_private/git/read`);
    const envelope = await verifyV2Envelope(JSON.parse(String(init!.body)), {
      method: 'POST',
      path: '/api/v2/bucket/bucket_private/git/read',
      action: 'bucket.git.read',
      environment: 'local',
    });
    expect(envelope.payload).toEqual(
      envelope.payload.kind === 'object'
        ? { repo: 'private-repo', kind: 'object', sha }
        : { repo: 'private-repo', kind: 'refs' },
    );
    return Response.json({ mapping: { git_sha1: sha, object_type: 'blob', size: 1_100_001 }, content_base64: content });
  };
  expect(await gitAuthRequest({ ...request, kind: 'object', sha }, { fetch })).toHaveProperty(
    'content_base64',
    content,
  );
  await expect(gitAuthRequest({ ...request, kind: 'refs' }, { fetch })).rejects.toMatchObject({
    code: 'RESPONSE_INVALID',
  });
});
test('failed discovery preserves account rejection instead of silently returning anonymous discovery', async () => {
  const key = await loginKey();
  await saveAccountBinding(
    {
      api,
      environment: 'local',
      account_id: 'acct_member',
      key_id: `key_${key.public_key}`,
      public_key: key.public_key,
    },
    key,
  );
  await expect(
    gitAuthRequest(
      { operation: 'discover', api, owner, repo: 'private-repo' },
      {
        fetch: async () =>
          Response.json(
            { error: { code: 'KEY_REVOKED', message: 'Device key revoked', retryable: false } },
            { status: 401 },
          ),
      },
    ),
  ).rejects.toMatchObject({ code: 'KEY_REVOKED', status: 401 });
});
