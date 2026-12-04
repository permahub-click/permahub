import { createRequire } from 'node:module';
import { AdapterError, assertChain, finite } from './protocol.mjs';

/** Local fixture executor only. No chain SDK transaction/signer construction.
 * Production bootstrap never supplies this port; Founder F-04 approval remains required. */
export function createSandboxFixtureExecutor({ network, chainId, allowedChainIds, signer, sdk }) {
  if (network !== 'akash-sandbox') throw new AdapterError('NETWORK_DISABLED', 403, 'Sandbox only.');
  assertChain(chainId, allowedChainIds);
  if (signer?.mode !== 'mock' || sdk?.mode !== 'mock')
    throw new AdapterError('POLICY_UNCONFIGURED', 503, 'Only explicit mock signer and SDK fixtures are supported.');
  return Object.freeze({
    mode: 'sandbox-fixture',
    async execute(command, binding) {
      if (command.network !== 'akash-sandbox') throw new AdapterError('NETWORK_DISABLED', 403, 'Sandbox only.');
      assertChain(command.chain_id, allowedChainIds);
      const observedChain = await sdk.getChainId();
      assertChain(observedChain, allowedChainIds);
      if (
        command.chain_id !== chainId ||
        observedChain !== chainId ||
        binding.chain_id !== chainId ||
        binding.desired_generation !== command.desired_generation ||
        (command.image && binding.image_digest !== command.image.digest)
      )
        throw new AdapterError('INTEGRITY_MISMATCH', 502, 'Fixture chain or authorized generation mismatch.');
      if (command.kind !== 'create_preview' && !binding.deployment)
        throw new AdapterError('POLICY_REJECTED', 422, 'Owned deployment required.');
      const method = { create_preview: 'create', update_preview: 'update', stop_preview: 'stop' }[command.kind];
      if (!method) throw new AdapterError('INVALID_ARGUMENT', 400, 'Unsupported lifecycle command.');
      const capability = await signer.authorize(command, binding);
      if (!capability) throw new AdapterError('FORBIDDEN', 403, 'Mock signer denied capability.');
      const deployment = await sdk[method]({ command, binding, capability });
      if (
        !deployment ||
        (command.kind !== 'create_preview' &&
          (deployment.owner !== binding.deployment.owner || deployment.dseq !== binding.deployment.dseq))
      )
        throw new AdapterError('INTEGRITY_MISMATCH', 502, 'Fixture deployment identity mismatch.', true);
      return { deployment, observation: await sdk.observe(deployment) };
    },
  });
}

// The verified artifact exposes a CJS public entry; do not import source/private paths.
const require = createRequire(import.meta.url);
export function createSdkReader({ chainId, allowedChainIds, grpcOrigin, timeoutMs, maxResponseBytes }) {
  assertChain(chainId, allowedChainIds);
  finite(timeoutMs);
  finite(maxResponseBytes);
  const origin = new URL(grpcOrigin);
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  )
    throw new AdapterError('POLICY_UNCONFIGURED', 503, 'Configure a trusted TLS gRPC origin.');
  const { createChainNodeSDK } = require('@akashnetwork/chain-sdk');
  const sdk = createChainNodeSDK({
    query: {
      baseUrl: origin.origin,
      transportOptions: {
        defaultTimeoutMs: timeoutMs,
        readMaxBytes: maxResponseBytes,
        retry: { maxAttempts: 0 },
      },
    },
  });
  // No tx option, signer, wallet, manifest upload or broadcast method escapes this closure.
  return readOnlySdk(sdk, { chainId, allowedChainIds, timeoutMs });
}
export function readOnlySdk(sdk, { chainId, allowedChainIds, timeoutMs }) {
  return Object.freeze({
    async observe(deployment) {
      const options = { timeoutMs, signal: AbortSignal.timeout(timeoutMs) };
      const block = await sdk.cosmos.base.tendermint.v1beta1.getLatestBlock({}, options);
      const header = block.sdkBlock?.header ?? block.block?.header;
      assertChain(header?.chainId, allowedChainIds);
      if (header.chainId !== chainId || typeof header.height !== 'bigint' || header.height < 1n)
        throw new AdapterError('INTEGRITY_MISMATCH', 502, 'Chain identity or block height mismatch.', true);
      const result = await sdk.akash.deployment.v1beta4.getDeployment(
        { id: { owner: deployment.owner, dseq: BigInt(deployment.dseq) } },
        options,
      );
      const d = result.deployment;
      if (
        !d?.id ||
        d.id.owner !== deployment.owner ||
        String(d.id.dseq) !== deployment.dseq ||
        ![1, 2].includes(d.state)
      )
        throw new AdapterError('INTEGRITY_MISMATCH', 502, 'Deployment identity or state mismatch.', true);
      // Existence/closure observation is not tx success, provider readiness, lease state or app health.
      return { deployment_id: `${d.id.owner}/${d.id.dseq}`, chain: 'confirmed', lease: 'unknown', runtime: 'unknown' };
    },
    async close() {
      await sdk[Symbol.asyncDispose]?.();
    },
  });
}
