import type { Env } from '../../core';
import type { ProductPorts } from './domain';
import { createNativeDevnetReadbackPort } from './readback';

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
