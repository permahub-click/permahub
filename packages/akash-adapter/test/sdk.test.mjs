import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http2';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createSdkReader, readOnlySdk, createSandboxFixtureExecutor } from '../src/sdk.mjs';

test('fixture executor refuses Mainnet, real signer modes and foreign chain before signer/effect calls', async () => {
  let calls = 0;
  const options = {
    network: 'akash-sandbox',
    chainId: 'fixture-chain',
    allowedChainIds: ['fixture-chain'],
    signer: {
      mode: 'mock',
      authorize: async () => {
        calls++;
      },
    },
    sdk: { mode: 'mock', getChainId: async () => 'akashnet-2' },
  };
  assert.throws(
    () => createSandboxFixtureExecutor({ ...options, network: 'akash-mainnet' }),
    (e) => e.code === 'NETWORK_DISABLED',
  );
  assert.throws(
    () => createSandboxFixtureExecutor({ ...options, signer: { mode: 'real' } }),
    (e) => e.code === 'POLICY_UNCONFIGURED',
  );
  const executor = createSandboxFixtureExecutor(options);
  await assert.rejects(executor.execute({ network: 'akash-mainnet' }, {}), (e) => e.code === 'NETWORK_DISABLED');
  await assert.rejects(
    executor.execute({ network: 'akash-sandbox', chain_id: 'fixture-chain' }, {}),
    (e) => e.code === 'NETWORK_DISABLED',
  );
  assert.equal(calls, 0);
});

const require = createRequire(import.meta.url);
const { createChainNodeSDK } = require('@akashnetwork/chain-sdk');
const { GetLatestBlockResponse } = require('@akashnetwork/chain-sdk/private-types/cosmos.v1beta1');
const {
  QueryDeploymentResponse,
  QueryDeploymentRequest,
} = require('@akashnetwork/chain-sdk/private-types/akash.v1beta4');
const chainId = 'isolated-fixture-1';
const deployment = { owner: `akash1${'a'.repeat(38)}`, dseq: '9007199254740993' };

async function fixture(t, { observedChain = chainId, state = 1, wrongOwner = false, fail = false } = {}) {
  const calls = [];
  const sessions = new Set();
  const server = createServer();
  server.on('session', (session) => {
    sessions.add(session);
    session.on('close', () => sessions.delete(session));
  });
  server.on('stream', (stream, headers) => {
    const path = headers[':path'];
    calls.push(path);
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', () => {
      let bytes;
      if (fail) {
        stream.respond({ ':status': 503 });
        stream.end();
        return;
      }
      if (path === '/cosmos.base.tendermint.v1beta1.Service/GetLatestBlock') {
        bytes = GetLatestBlockResponse.encode(
          GetLatestBlockResponse.fromPartial({ sdkBlock: { header: { chainId: observedChain, height: 123n } } }),
        ).finish();
      } else if (path === '/akash.deployment.v1beta4.Query/Deployment') {
        const payload = Buffer.concat(chunks);
        const request = QueryDeploymentRequest.decode(payload.subarray(5));
        assert.equal(request.id.dseq.toString(), deployment.dseq);
        bytes = QueryDeploymentResponse.encode(
          QueryDeploymentResponse.fromPartial({
            deployment: {
              id: { owner: wrongOwner ? 'other' : deployment.owner, dseq: BigInt(deployment.dseq) },
              state,
              createdAt: 120n,
            },
          }),
        ).finish();
      } else {
        stream.respond({ ':status': 404 });
        stream.end();
        return;
      }
      const prefix = Buffer.alloc(5);
      prefix.writeUInt32BE(bytes.length, 1);
      stream.respond(
        { ':status': 200, 'content-type': 'application/grpc', 'grpc-encoding': 'identity' },
        { waitForTrailers: true },
      );
      stream.on('wantTrailers', () => stream.sendTrailers({ 'grpc-status': '0' }));
      stream.end(Buffer.concat([prefix, bytes]));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  // Cleartext loopback is fixture-only. Production factory requires a trusted HTTPS gRPC origin.
  const sdk = createChainNodeSDK({
    query: {
      baseUrl: `http://127.0.0.1:${server.address().port}`,
      transportOptions: { retry: { maxAttempts: 0 }, defaultTimeoutMs: 1000, readMaxBytes: 65536 },
    },
  });
  const reader = readOnlySdk(sdk, { chainId, allowedChainIds: [chainId], timeoutMs: 1000 });
  t.after(async () => {
    await reader.close();
    for (const session of sessions) session.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return { reader, calls };
}
test('verified alpha.46 SDK executes real generated gRPC query codec against local HTTP/2 fixture', async (t) => {
  const { reader, calls } = await fixture(t);
  const result = await reader.observe(deployment);
  assert.equal(result.deployment_id, `${deployment.owner}/${deployment.dseq}`);
  assert.equal(result.chain, 'confirmed');
  assert.equal(result.runtime, 'unknown');
  assert.equal(result.lease, 'unknown');
  assert.deepEqual(calls, [
    '/cosmos.base.tendermint.v1beta1.Service/GetLatestBlock',
    '/akash.deployment.v1beta4.Query/Deployment',
  ]);
});
test('SDK chain identity preflight rejects Mainnet before deployment query', async (t) => {
  const { reader, calls } = await fixture(t, { observedChain: 'akashnet-2' });
  await assert.rejects(reader.observe(deployment), (e) => e.code === 'NETWORK_DISABLED');
  assert.equal(calls.length, 1);
});
test('SDK rejects foreign deployment and unrecognized state', async (t) => {
  for (const options of [{ wrongOwner: true }, { state: 0 }]) {
    const { reader } = await fixture(t, options);
    await assert.rejects(reader.observe(deployment), (e) => e.code === 'INTEGRITY_MISMATCH');
  }
});
test('SDK transport failure makes one attempt; no hidden retries/broadcast', async (t) => {
  const { reader, calls } = await fixture(t, { fail: true });
  await assert.rejects(reader.observe(deployment));
  assert.equal(calls.length, 1);
});
test('production SDK factory rejects non-TLS origins and unapproved chains', () => {
  const options = {
    chainId,
    allowedChainIds: [chainId],
    grpcOrigin: 'http://localhost:9090',
    timeoutMs: 1000,
    maxResponseBytes: 65536,
  };
  assert.throws(() => createSdkReader(options));
  assert.throws(() =>
    createSdkReader({
      ...options,
      grpcOrigin: 'https://node.invalid',
      chainId: 'akashnet-2',
      allowedChainIds: ['akashnet-2'],
    }),
  );
});
