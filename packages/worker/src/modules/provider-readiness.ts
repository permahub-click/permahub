import { createNativeDevnetReadbackPort } from './products/readback';

/** Operator diagnostics only. Never authorize an operation from static declarations. */
export type StaticStatus = 'POLICY_UNCONFIGURED' | 'DEPENDENCY_UNAVAILABLE' | 'CONFIGURED_UNVERIFIED';

export function isHttpsEndpoint(value: unknown, path = '/'): value is string {
  if (typeof value !== 'string' || !value.startsWith('https://') || /[\s\\?#]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && url.pathname === path;
  } catch {
    return false;
  }
}

function validGateway(gateway: unknown) {
  if (!isHttpsEndpoint(gateway)) return false;
  try {
    // Construction validates the native network and legacy gateway exclusion. No read is issued.
    createNativeDevnetReadbackPort({ network: 'irys-devnet', gateway });
    return true;
  } catch {
    return false;
  }
}

/** The default buildsRouter and createRuntimeProductPorts have no JSON switch
 * for injecting a signer, BuildPipeline, backup publisher or Preview adapter. */
export function providerReadiness(vars: Record<string, unknown>, secretNames: readonly string[]) {
  const gateway = validGateway(vars.IRYS_DEVNET_GATEWAY);
  const publisher = isHttpsEndpoint(vars.RENEWAL_PUBLISHER_URL);
  const renewal = gateway && publisher && secretNames.includes('RENEWAL_PUBLISHER_TOKEN');
  const declared = (complete: boolean): StaticStatus => (complete ? 'CONFIGURED_UNVERIFIED' : 'POLICY_UNCONFIGURED');
  return {
    scope: 'static-worker-config',
    liveVerified: false,
    ports: {
      irysReadback: {
        owner: 'worker/products/readback',
        status: declared(gateway),
        requires: 'IRYS_DEVNET_GATEWAY, trusted native Devnet origin',
        credentials: 'none for public readback',
        timeout: '30s per generation',
        recovery: 'Re-read the exact manifest and verify every size and digest. Readback alone cannot prove a receipt.',
      },
      irysWrite: {
        owner: 'providers/uploader',
        status: gateway && vars.ENABLE_V2_IRYS_WRITE === 'true' ? 'DEPENDENCY_UNAVAILABLE' : 'POLICY_UNCONFIGURED',
        requires:
          'ENABLE_V2_IRYS_WRITE, native gateway, PERMAHUB_IRYS_CONFIG, price and byte caps, receipt keys, journal',
        credentials: 'external storage signer, separate from the identity key',
        timeout: '30s SDK transport and 30s readback, no overall workflow bound established',
        recovery:
          'Preserve journal and liability. Reconcile receipt and exact bytes before settlement. No blind retry.',
      },
      renewal: {
        owner: 'worker/products/renewal-port + providers/renewal-server',
        status: declared(renewal),
        requires: 'IRYS_DEVNET_GATEWAY, RENEWAL_PUBLISHER_URL, approved storage_bytes meter, durable publisher journal',
        credentials: 'RENEWAL_PUBLISHER_TOKEN and independent publisher signer',
        timeout: '30s per HTTP request by default',
        recovery: 'Back off before publication. After attempt, query /status and read back. Escalate unresolved jobs.',
      },
      builder: {
        owner: 'worker/builds + builds',
        status: 'DEPENDENCY_UNAVAILABLE',
        requires: 'BuildPipeline, approved build_policies, wall-time meter, owned source, recipe, isolated builder',
        credentials: 'job-scoped capability and builder credential callback',
        timeout: 'approved policy requestTimeoutMs required',
        recovery: 'Reconcile by build ID, retain reservation on ambiguity. Never resubmit an unknown job.',
      },
      registry: {
        owner: 'builds/verifyCompletedBuild',
        status: 'DEPENDENCY_UNAVAILABLE',
        requires: 'approved repository, publisher trust, scanners, retention, registry.readByDigest',
        credentials: 'external publisher signer, scoped registry access, trusted Ed25519 public key',
        timeout: 'approved build policy required',
        recovery: 'Verify signed provenance and pull by digest again. Reject conflicts and retain evidence.',
      },
      akash: {
        owner: 'akash-adapter + worker/products/reconciliation',
        status: 'DEPENDENCY_UNAVAILABLE',
        requires: 'approved Sandbox chain, trusted execution and observation, workload credential cleanup',
        credentials: 'isolated signer, authenticated adapter and provider credentials',
        timeout: '15s observe and 30s command HTTP in AkashSandboxClient, injected ports still need deadlines',
        recovery: 'Observe chain, lease, runtime and endpoint for the requested generation. Reconcile before dispatch.',
      },
      fullstack: {
        owner: 'worker/products/admission',
        status: 'DEPENDENCY_UNAVAILABLE',
        requires: 'admitPreview, digest evidence, approved Preview meter, bounded escrow, expiry and cleanup',
        credentials: 'trusted registry and scoped Sandbox capability',
        timeout: 'no injected admission transport or deadline configured',
        recovery: 'Retain desired state separately from observations. Require evidence for this workload generation.',
      },
      appforgeVerify: {
        owner: 'worker/products/forgeEvidence',
        status: 'DEPENDENCY_UNAVAILABLE',
        requires: 'verifyForge and immutable release references',
        credentials: 'scoped reference and registry read access',
        timeout: 'no injected verifier or deadline configured',
        recovery: 'Recheck referenced bytes against the immutable manifest before linking Preview.',
      },
      appforgeBackup: {
        owner: 'worker/products/forge-backup',
        status: 'DEPENDENCY_UNAVAILABLE',
        requires: 'verifyForge, backupForge, approved storage_bytes meter, reservation TTL, trusted outbox consumer',
        credentials: 'independent scoped backup publisher',
        timeout: 'no injected publisher or deadline configured',
        recovery: 'Reconcile attempted jobs by stable operation ID. Require a matching scoped Devnet receipt.',
      },
    },
  } as const;
}
