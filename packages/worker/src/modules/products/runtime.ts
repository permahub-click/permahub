import type { Env } from '../../core';
import type { ProductPorts } from './domain';
import { createNativeDevnetReadbackPort } from './readback';
import { recordTrustedWorkloadObservation, type TrustedObservationPort } from './reconciliation';

/** Trusted server-injected adapter boundary. The adapter authenticates and
 * correlates its observations before this port returns them; no public JSON
 * callback or Worker-held chain signer is accepted. */
export interface AdapterPort extends TrustedObservationPort {}

export function recordRuntimeProviderObservation(
  db: D1DatabaseSession,
  accountId: string,
  workloadId: string,
  adapter: AdapterPort,
  now?: number,
) {
  return recordTrustedWorkloadObservation(db, accountId, workloadId, adapter, now);
}

/** Called per request. A missing/invalid read gateway cannot disable metadata.
 * Fullstack admission and AppForge OCI verification remain unconfigured. */
export function createRuntimeProductPorts(env: Env): ProductPorts {
  if (!env.IRYS_DEVNET_GATEWAY) return {};
  return {
    verifyGeneration: (input) =>
      createNativeDevnetReadbackPort({ network: 'irys-devnet', gateway: env.IRYS_DEVNET_GATEWAY! }).verifyGeneration!(
        input,
      ),
  };
}
