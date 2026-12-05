import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteJournal } from '../src/journal.mjs';
import { createAdapter } from '../src/service.mjs';
import { AUDIENCE, COMMAND_PATH, OBSERVATION_PATH, authenticationBytes, validateCommand } from '../src/protocol.mjs';

const clock = Date.parse('2026-12-04T12:00:00.000Z');
const pair = generateKeyPairSync('ed25519'); // Test caller only; never a chain wallet.
const digest = `sha256:${'a'.repeat(64)}`;
const query = {
  schema_version: 1,
  operation_id: 'op_fixture',
  workload_id: 'work_fixture',
  desired_generation: 1,
  network: 'akash-sandbox',
  chain_id: 'isolated-fixture-1',
  image_digest: digest,
};
const binding = {
  account_id: 'acct_fixture',
  chain_id: query.chain_id,
  desired_generation: 1,
  image_digest: digest,
  deployment: { owner: `akash1${'a'.repeat(38)}`, dseq: '9007199254740993' },
};
const command = {
  schema_version: 1,
  kind: 'create_preview',
  operation_id: 'op_fixture',
  account_id: binding.account_id,
  workload_id: query.workload_id,
  desired_generation: 1,
  network: query.network,
  chain_id: query.chain_id,
  policy_version: 'policy_fixture',
  authorization_ref: 'auth_fixture',
  expires_at: '2026-12-04T12:00:30.000Z',
  image: { registry_ref: `registry.invalid/app@${digest}`, digest, platform: 'linux/amd64' },
  spec_ref: 'spec_fixture',
  spec_sha256: digest,
  reservation_id: 'reserve_fixture',
};
const config = {
  allowedChainIds: [query.chain_id],
  registryHosts: ['registry.invalid'],
  platforms: ['linux/amd64'],
  maxRequestBytes: 16384,
  maxCredentialTtlMs: 60000,
  maxClockSkewMs: 1000,
  maxInflight: 2,
  callerPublicKeys: { worker: pair.publicKey.export({ type: 'spki', format: 'pem' }) },
};
test('Sandbox fixture lifecycle dispatch is durable and deduplicated', async (t) => {
  const { createSandboxFixtureExecutor } = await import('../src/sdk.mjs');
  const calls = [];
  let context;
  const executor = createSandboxFixtureExecutor({
    network: 'akash-sandbox',
    chainId: query.chain_id,
    allowedChainIds: config.allowedChainIds,
    signer: {
      mode: 'mock',
      authorize: async (c) => {
        calls.push(c.kind);
        return { fixture: true };
      },
    },
    sdk: {
      mode: 'mock',
      getChainId: async () => query.chain_id,
      create: async () => {
        assert.equal(context.journal.get(command.operation_id).state, 'dispatching');
        calls.push('create');
        return binding.deployment;
      },
      update: async () => {
        calls.push('update');
        return binding.deployment;
      },
      stop: async () => {
        calls.push('stop');
        return binding.deployment;
      },
      observe: async () => ({ chain: 'confirmed', lease: 'unknown', runtime: 'unknown' }),
    },
  });
  context = setup(t, { executor });
  const first = await context.handler()(request(command, { path: COMMAND_PATH }));
  assert.equal(first.status, 200);
  assert.equal((await first.json()).state, 'observed');
  context.reopen();
  assert.equal((await context.handler()(request(command, { path: COMMAND_PATH }))).status, 200);
  assert.deepEqual(calls, ['create_preview', 'create']);
  for (const kind of ['update_preview', 'stop_preview']) {
    const c =
      kind === 'stop_preview'
        ? Object.fromEntries(
            Object.entries({ ...command, kind, deployment_ref: 'deployment_fixture', reason: 'user' }).filter(
              ([k]) => !['image', 'spec_ref', 'spec_sha256', 'reservation_id'].includes(k),
            ),
          )
        : { ...command, kind, deployment_ref: 'deployment_fixture' };
    c.operation_id = kind;
    assert.equal((await context.handler()(request(c, { path: COMMAND_PATH, id: kind }))).status, 200);
  }
  assert.ok(calls.includes('update'));
  assert.ok(calls.includes('stop'));
});
test('ambiguous fixture dispatch survives restart without resubmitting', async (t) => {
  let calls = 0;
  const context = setup(t, {
    executor: {
      mode: 'sandbox-fixture',
      execute: async () => {
        calls++;
        throw new Error('lost receipt');
      },
    },
  });
  assert.equal((await context.handler()(request(command, { path: COMMAND_PATH }))).status, 503);
  context.reopen();
  assert.equal((await context.handler()(request(command, { path: COMMAND_PATH, id: 'retry' }))).status, 503);
  assert.equal(context.journal.get(command.operation_id).state, 'outcome_unknown');
  assert.equal(calls, 1);
});
test('restart without fixture executor preserves ambiguous dispatch state and unknown receipt', async (t) => {
  const context = setup(t, {
    executor: {
      mode: 'sandbox-fixture',
      execute: async () => {
        throw new Error('lost receipt');
      },
    },
  });
  assert.equal((await context.handler()(request(command, { path: COMMAND_PATH }))).status, 503);
  context.reopen();
  const handler = createAdapter({ config, journal: context.journal, authorize: async () => binding, now: () => clock });
  const result = await handler(request(command, { path: COMMAND_PATH, id: 'restart_without_executor' }));
  assert.equal((await result.json()).error.outcome_unknown, true);
  assert.equal(context.journal.get(command.operation_id).state, 'outcome_unknown');
});
function request(body = query, { path = OBSERVATION_PATH, id = 'request_fixture', claims = {}, mutate } = {}) {
  const credential = {
    key_id: 'worker',
    audience: AUDIENCE,
    account_id: binding.account_id,
    workload_id: body.workload_id,
    operation_id: body.operation_id,
    issued_at: new Date(clock).toISOString(),
    expires_at: new Date(clock + 30000).toISOString(),
    ...claims,
  };
  credential.signature = sign(null, authenticationBytes(body, credential, path), pair.privateKey).toString('base64url');
  return new Request(`https://adapter.invalid${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${Buffer.from(JSON.stringify(credential)).toString('base64url')}`,
      'x-request-id': id,
    },
    body: JSON.stringify(mutate ? mutate(body) : body),
  });
}
function setup(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'permahub-akash-fixture-'));
  let journal = new SqliteJournal(join(dir, 'journal.sqlite'), { maxOperations: 20, maxInbox: 30 });
  t.after(() => {
    journal.close();
    rmSync(dir, { recursive: true });
  });
  const base = {
    config,
    authorize: async () => binding,
    now: () => clock,
    reader: {
      observe: async () => ({
        chain: 'confirmed',
        lease: 'unknown',
        runtime: 'unknown',
        deployment_id: `${binding.deployment.owner}/${binding.deployment.dseq}`,
      }),
    },
    ...extra,
  };
  return {
    get journal() {
      return journal;
    },
    handler: () => createAdapter({ ...base, journal }),
    reopen() {
      journal.close();
      journal = new SqliteJournal(join(dir, 'journal.sqlite'), { maxOperations: 20, maxInbox: 30 });
    },
  };
}
test('provider contract fixture, scoped auth, durable query-before-transport, safe replay and fresh poll', async (t) => {
  let calls = 0;
  let context;
  context = setup(t, {
    reader: {
      observe: async (d) => {
        calls++;
        assert.equal(context.journal.get('observation:op_fixture').state, 'reconciling');
        assert.equal(d.dseq, '9007199254740993');
        return { chain: 'confirmed', lease: 'unknown', runtime: 'unknown', deployment_id: `${d.owner}/${d.dseq}` };
      },
    },
  });
  let result = await context.handler()(request());
  assert.equal(result.status, 200);
  const observation = await result.json();
  assert.deepEqual(Object.fromEntries(Object.keys(query).map((k) => [k, observation[k]])), query);
  assert.equal(observation.runtime, 'unknown');
  assert.equal(observation.lease, 'unknown');
  context.reopen();
  result = await context.handler()(request());
  assert.deepEqual(await result.json(), observation);
  assert.equal(calls, 1);
  assert.equal((await context.handler()(request(query, { id: 'poll_2' }))).status, 200);
  assert.equal(calls, 2);
});
test('unknown query is persistent and reconciles by read after restart, without effects', async (t) => {
  let fails = true;
  let calls = 0;
  const context = setup(t, {
    reader: {
      observe: async () => {
        calls++;
        if (fails) throw new Error('secret upstream data');
        return { chain: 'confirmed', lease: 'unknown', runtime: 'unknown' };
      },
    },
  });
  const r = await context.handler()(request());
  assert.equal(r.status, 503);
  const e = await r.json();
  assert.equal(e.error.code, 'PROVIDER_UNAVAILABLE');
  assert.equal(e.error.outcome_unknown, true);
  assert.equal(e.error.retryable, false);
  assert.ok(!JSON.stringify(e).includes('secret'));
  context.reopen();
  assert.equal(context.journal.get('observation:op_fixture').state, 'outcome_unknown');
  fails = false;
  assert.equal((await context.handler()(request())).status, 200);
  assert.equal(calls, 2);
});
test('missing deployment, current authorization and mismatched generation fail closed', async (t) => {
  const context = setup(t, { authorize: async () => ({ ...binding, deployment: undefined }) });
  const r = await context.handler()(request());
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error.outcome_unknown, true);
  const denied = setup(t, { authorize: async () => null });
  assert.equal((await denied.handler()(request())).status, 403);
  assert.equal(denied.journal.get('observation:op_fixture'), null);
  const stale = setup(t, { authorize: async () => ({ ...binding, desired_generation: 2 }) });
  assert.equal((await stale.handler()(request())).status, 502);
});
test('mainnet, bad signatures, body tampering, credential scope and unknown fields rejected before journal', async (t) => {
  const context = setup(t);
  const h = context.handler();
  assert.equal((await h(request({ ...query, chain_id: 'akashnet-2' }))).status, 403);
  assert.equal((await h(request(query, { mutate: (q) => ({ ...q, desired_generation: 2 }) }))).status, 401);
  assert.equal((await h(request(query, { claims: { audience: 'other' } }))).status, 401);
  assert.equal((await h(request(query, { claims: { expires_at: new Date(clock).toISOString() } }))).status, 401);
  assert.equal((await h(request(query, { claims: { workload_id: 'other' } }))).status, 403);
  assert.equal((await h(request({ ...query, rpc_url: 'https://evil.invalid' }))).status, 400);
  assert.equal(context.journal.get('observation:op_fixture'), null);
});
test('lifecycle honest blocked receipt survives restart; queries use separate journal namespace', async (t) => {
  const context = setup(t);
  const first = await context.handler()(request(command, { path: COMMAND_PATH }));
  assert.equal(first.status, 503);
  assert.equal((await first.json()).error.code, 'POLICY_UNCONFIGURED');
  assert.equal(context.journal.get('op_fixture').state, 'blocked');
  context.reopen();
  assert.equal((await context.handler()(request(command, { path: COMMAND_PATH }))).status, 503);
  assert.equal((await context.handler()(request(query, { id: 'read_fixture' }))).status, 200);
  const altered = { ...command, desired_generation: 2 };
  assert.equal((await context.handler()(request(altered, { path: COMMAND_PATH, id: 'other_request' }))).status, 409);
});
test('request ID reuse cannot change a query; auth is rechecked even on replay', async (t) => {
  let authorized = true;
  const context = setup(t, { authorize: async () => (authorized ? binding : null) });
  assert.equal((await context.handler()(request())).status, 200);
  assert.equal((await context.handler()(request({ ...query, operation_id: 'different' }))).status, 409);
  authorized = false;
  assert.equal((await context.handler()(request())).status, 403);
});
test('immutable image ref, platform, schema and finite technical limits', () => {
  assert.equal(validateCommand(command, config), command);
  for (const image of [
    { ...command.image, registry_ref: 'registry.invalid/app:latest' },
    { ...command.image, digest: `sha256:${'b'.repeat(64)}` },
    { ...command.image, platform: 'linux/arm64' },
  ])
    assert.throws(() => validateCommand({ ...command, image }, config));
  assert.throws(() => validateCommand({ ...command, network: 'akash-mainnet' }, config));
  assert.throws(() => createAdapter({ config: { ...config, maxInflight: Infinity } }));
});
test('journal capacity rolls back inbox admission and keeps operation tombstones', async (t) => {
  const context = setup(t);
  context.journal.maxOperations = 1;
  assert.equal((await context.handler()(request())).status, 200);
  const r = await context.handler()(request({ ...query, operation_id: 'second' }, { id: 'second' }));
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error.code, 'JOURNAL_CAPACITY');
  assert.equal(context.journal.db.prepare('SELECT count(*) AS n FROM inbox').get().n, 1);
});
test('existing providers AkashSandboxClient runs unchanged against adapter protocol and unknown response', async (t) => {
  // Transpile the actual provider source in memory: Node does not resolve its extensionless TS import.
  const { default: ts } = await import('typescript');
  const asModule = (source) =>
    `data:text/javascript;base64,${Buffer.from(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 } }).outputText).toString('base64')}`;
  const validationUrl = asModule(readFileSync(new URL('../../providers/src/validation.ts', import.meta.url), 'utf8'));
  const source = readFileSync(new URL('../../providers/src/akash.ts', import.meta.url), 'utf8').replace(
    "from './validation'",
    `from '${validationUrl}'`,
  );
  const { AkashSandboxClient } = await import(asModule(source));
  t.mock.method(Date, 'now', () => clock);
  let fail = false;
  const context = setup(t, {
    reader: {
      observe: async () => {
        if (fail) throw new Error('offline');
        return {
          chain: 'confirmed',
          lease: 'unknown',
          runtime: 'unknown',
          deployment_id: `${binding.deployment.owner}/${binding.deployment.dseq}`,
        };
      },
    },
  });
  const token = request().headers.get('authorization').slice('Bearer '.length);
  const client = new AkashSandboxClient(
    {
      network: query.network,
      chain_id: query.chain_id,
      approval_ref: 'approval_fixture',
      adapter_url: 'https://adapter.invalid',
      registry_hosts: config.registryHosts,
      platforms: config.platforms,
    },
    async () => token,
    (url, init) => context.handler()(new Request(url, init)),
  );
  const result = await client.observe(query);
  assert.equal(result.status, 'observed');
  assert.equal(result.observation.deployment_id, `${binding.deployment.owner}/${binding.deployment.dseq}`);
  fail = true;
  const unknown = await client.observe(query);
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.observation.chain, 'unknown');
  assert.equal(unknown.observation.reason_code, 'PROVIDER_UNAVAILABLE');
});
