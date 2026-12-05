import { createRequire } from 'node:module';
import { AdapterError, assertChain, finite } from './protocol.mjs';

const MAX_FUNDING_CEILING_UAKT = 5_000_000n; // 5 AKT testnet cap (F-04)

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

/** Bounded live Akash testnet executor (F-04). Refuses mainnet and enforces 5 AKT ceiling. */
export function createSandboxLiveExecutor({
  network,
  chainId,
  allowedChainIds,
  fundingCeilingUakt = MAX_FUNDING_CEILING_UAKT,
  cleanupOwner,
  signer,
  sdk,
}) {
  if (network !== 'akash-sandbox') throw new AdapterError('NETWORK_DISABLED', 403, 'Sandbox only.');
  assertChain(chainId, allowedChainIds);
  if (typeof fundingCeilingUakt !== 'bigint' || fundingCeilingUakt < 1n || fundingCeilingUakt > MAX_FUNDING_CEILING_UAKT)
    throw new AdapterError('POLICY_REJECTED', 422, 'Funding ceiling must be between 1 uakt and 5 AKT.');
  if (typeof cleanupOwner !== 'string' || !/^akash1[023456789acdefghjklmnpqrstuvwxyz]{38}$/.test(cleanupOwner))
    throw new AdapterError('POLICY_UNCONFIGURED', 503, 'Valid Akash cleanup owner address is required.');
    if (signer?.mode !== 'live-sandbox' || sdk?.mode !== 'live-sandbox')
      throw new AdapterError('POLICY_UNCONFIGURED', 503, 'Live sandbox signer and SDK transports are required.');

  return Object.freeze({
    mode: 'sandbox-live',
    cleanupOwner,
    fundingCeilingUakt,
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
        throw new AdapterError('INTEGRITY_MISMATCH', 502, 'Live chain or authorized generation mismatch.');
        if (command.kind !== 'create_preview' && !binding.deployment)
          throw new AdapterError('POLICY_REJECTED', 422, 'Owned deployment required.');
      const requestedEscrow = BigInt(binding.escrow_uakt ?? 0);
      if (command.kind === 'create_preview' && requestedEscrow > fundingCeilingUakt)
        throw new AdapterError('POLICY_REJECTED', 422, 'Requested escrow exceeds 5 AKT testnet ceiling.');

      const method = { create_preview: 'create', update_preview: 'update', stop_preview: 'stop' }[command.kind];
      if (!method) throw new AdapterError('INVALID_ARGUMENT', 400, 'Unsupported lifecycle command.');
      const signed = await signer.authorize(command, { ...binding, cleanupOwner, fundingCeilingUakt });
      if (!signed) throw new AdapterError('FORBIDDEN', 403, 'Live signer denied capability.');

      const deployment = await sdk[method]({ command, binding, signed, cleanupOwner });
      if (
        !deployment ||
        (command.kind !== 'create_preview' &&
        (deployment.owner !== binding.deployment.owner || deployment.dseq !== binding.deployment.dseq))
      )
        throw new AdapterError('INTEGRITY_MISMATCH', 502, 'Live deployment identity mismatch.', true);
        return { deployment, observation: await sdk.observe(deployment) };
    },
  });
}

// The verified artifact exposes a CJS public entry; do not import source/private paths.
const require = createRequire(import.meta.url);
export function createSdkReader({
  chainId,
  allowedChainIds,
  grpcOrigin,
  timeoutMs,
  maxResponseBytes,
  includeLeases = false,
}) {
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
    return readOnlySdk(sdk, { chainId, allowedChainIds, timeoutMs, includeLeases });
}
export function readOnlySdk(sdk, { chainId, allowedChainIds, timeoutMs, includeLeases = false }) {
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

        let lease = 'unknown';
        let lease_id;
        let provider_id;
        const getLeases = includeLeases
        ? (sdk.akash?.market?.v1beta5?.getLeases ?? sdk.akash?.market?.v1beta4?.getLeases)
        : undefined;
        if (typeof getLeases === 'function') {
          try {
            const leasesRes = await getLeases(
              { filters: { owner: deployment.owner, dseq: BigInt(deployment.dseq) } },
                                              options,
            );
            const active = (leasesRes?.leases ?? []).find((entry) => entry?.lease?.state === 1);
            if (active?.lease?.id) {
              lease = 'active';
              provider_id = active.lease.id.provider;
              lease_id = `${active.lease.id.owner}/${active.lease.id.dseq}/${active.lease.id.gseq}/${active.lease.id.oseq}/${provider_id}`;
            }
          } catch {
            // Keep lease as 'unknown' when market lease query is unavailable or unimplemented.
          }
        }
        return {
          deployment_id: `${d.id.owner}/${d.id.dseq}`,
          chain: 'confirmed',
          lease,
          runtime: 'unknown',
          ...(lease_id ? { lease_id } : {}),
                       ...(provider_id ? { provider_id } : {}),
        };
    },
    async close() {
      await sdk[Symbol.asyncDispose]?.();
    },
  });
}
