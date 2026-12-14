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
          path: '/api/v2/bucket/git/query',
          action: 'bucket.git.query',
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
      path: '/api/v2/bucket/git/query',
      action: 'bucket.git.query',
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
          path: '/api/v2/bucket/git/query',
          action: 'bucket.git.query',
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

test('Git push admission signs a sorted closure with fresh nonces and rejects malformed intent before transport', async () => {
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
  const objects = Array.from({ length: 1600 }, (_, i) => ({
    git_sha1: (i + 1).toString(16).padStart(40, '0'),
    object_type: i === 0 ? 'commit' : 'blob',
    size: 1,
    chunked: false,
  })).sort((a, b) => a.git_sha1.localeCompare(b.git_sha1));
  const envelopes: Record<string, unknown>[] = [];
  const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
    const envelope = await verifyV2Envelope(JSON.parse(String(init!.body)), {
      method: 'POST',
      path: '/api/v2/bucket/bucket_shared/git/push/admit',
      action: 'bucket.git.push.admit',
      environment: 'local',
    });
    envelopes.push(envelope);
    return Response.json({ operation_id: 'gitop_1', expires_at: 1_800_000_000, batches: [], state: 'admitted' });
  };
  const input = {
    operation: 'push',
    api,
    owner,
    repo: 'private-repo',
    bucket_id: 'bucket_shared',
    action: 'admit',
    payload: {
      repo: 'private-repo',
      idempotency_key: 'same-push',
      updates: [{ name: 'refs/heads/main', old: '0'.repeat(40), new: objects[0]!.git_sha1, force: false }],
      objects,
    },
  };
  await gitAuthRequest(input, { selectedEnvironment: 'local', fetch });
  await gitAuthRequest(input, { selectedEnvironment: 'local', fetch });
  expect(envelopes).toHaveLength(2);
  expect(envelopes[0]!.payload).toEqual(envelopes[1]!.payload);
  expect(envelopes[0]!.nonce).not.toBe(envelopes[1]!.nonce);
  expect((envelopes[0]!.payload as Record<string, unknown>).objects).toHaveLength(1600);
  let requests = 0;
  await expect(
    gitAuthRequest(
      { ...input, payload: { ...input.payload, idempotency_key: 'bad key' } },
      {
        selectedEnvironment: 'local',
        fetch: async () => {
          requests++;
          return Response.json({});
        },
      },
    ),
  ).rejects.toThrow();
  expect(requests).toBe(0);
});

test('Git permit propagates outcome_unknown without retrying an upload', async () => {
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
  const result = await gitAuthRequest(
    {
      operation: 'push',
      api,
      owner,
      repo: 'private-repo',
      bucket_id: 'bucket_shared',
      action: 'permit',
      payload: { operation_id: 'gitop_unknown', batch_index: 0 },
    },
    {
      selectedEnvironment: 'local',
      fetch: async (_url, init) => {
        await verifyV2Envelope(JSON.parse(String(init!.body)), {
          method: 'POST',
          path: '/api/v2/bucket/bucket_shared/git/push/permit',
          action: 'bucket.git.push.permit',
          environment: 'local',
        });
        return Response.json({
          operation_id: 'gitop_unknown',
          batch_index: 0,
          shas: ['a'.repeat(40)],
          state: 'outcome_unknown',
        });
      },
    },
  );
  expect(result).toMatchObject({ state: 'outcome_unknown' });
});

test('short bucket aliases resolve an immutable transport name and accept historical handle redirects', async () => {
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
  for (const [url, canonical] of [
    ['permahub://old-owner/My%20bucket', 'permahub://new-owner/My%20bucket'],
    ['permahub://old-team/project/My%20bucket', 'permahub://new-team/project/My%20bucket'],
  ]) {
    const response = {
      legacy_owner: owner,
      repo: 'b-immutable',
      bucket_id: 'bucket_shared',
      clone_url: canonical,
      legacy_clone_url: `permahub://${owner}/b-immutable`,
      authenticated: true,
    };
    const result = await gitAuthRequest(
      { operation: 'resolve', api, url },
      {
        selectedEnvironment: 'local',
        fetch: async (_url, init) => {
          const envelope = await verifyV2Envelope(JSON.parse(String(init!.body)), {
            method: 'POST',
            path: '/api/v2/git/resolve',
            action: 'git.resolve',
            environment: 'local',
          });
          expect(envelope.payload).toEqual({ url });
          return Response.json(response);
        },
      },
    );
    expect(result).toEqual({ ...response, configured: true });
    for (const clone_url of ['permahub://other/different', 'permahub://other/project/different']) {
      await expect(
        gitAuthRequest(
          { operation: 'resolve', api, url },
          { selectedEnvironment: 'local', fetch: async () => Response.json({ ...response, clone_url }) },
        ),
      ).rejects.toThrow('Invalid repository resolution response');
    }
  }
});

test('bucket aliases reject old workspace nesting and unsafe bucket segments before network access', async () => {
  for (const url of [
    'permahub://team/project/bucket/child',
    'permahub://owner',
    'permahub://owner/%2F',
    'permahub://owner/%2E%2E',
    'permahub://owner/%00',
    'permahub://owner/%GG',
  ]) {
    await expect(
      gitAuthRequest(
        { operation: 'resolve', api, url },
        {
          fetch: async () => {
            throw new Error('Unexpected network access');
          },
        },
      ),
    ).rejects.toThrow('Invalid Git clone alias');
  }
});
