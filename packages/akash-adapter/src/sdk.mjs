import { createRequire } from 'node:module';
import { AdapterError, assertChain, finite } from './protocol.mjs';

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
