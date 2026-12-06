export const PROTOCOL_VERSION: 1;
export const COMMAND_PATH: '/internal/akash/v1/commands';
export const OBSERVATION_PATH: '/v1/observations/query';
export const AUDIENCE: 'permahub:akash-adapter:v1';
export const SDK_VERSION: '1.0.0-alpha.46';
export type Digest = `sha256:${string}`;
export type ObservationQuery = {
  schema_version: 1;
  operation_id: string;
  workload_id: string;
  desired_generation: number;
  network: 'akash-sandbox';
  chain_id: string;
  image_digest: Digest;
};
export type ProviderObservation = ObservationQuery & {
  observed_at: string;
  chain: 'unknown' | 'pending' | 'confirmed' | 'failed';
  lease: 'unknown' | 'open' | 'active' | 'closing' | 'closed';
  runtime: 'unknown' | 'starting' | 'ready' | 'unhealthy' | 'stopped';
  deployment_id?: string;
  lease_id?: string;
  provider_id?: string;
  endpoint?: { url: string; reachable: boolean | null; checked_at: string };
  reason_code?: string;
};
type CommandBase = {
  schema_version: 1;
  operation_id: string;
  account_id: string;
  workload_id: string;
  desired_generation: number;
  network: 'akash-sandbox';
  chain_id: string;
  policy_version: string;
  authorization_ref: string;
  expires_at: string;
};
type Image = { registry_ref: string; digest: Digest; platform: string };
type Release = { image: Image; spec_ref: string; spec_sha256: Digest; reservation_id: string };
export type AdapterCommand = CommandBase &
  (
    | ({ kind: 'create_preview' } & Release)
    | ({ kind: 'update_preview'; deployment_ref: string } & Release)
    | { kind: 'stop_preview'; deployment_ref: string; reason: 'user' | 'expiry' | 'safety' }
    | { kind: 'operation_status' }
  );
/** Only the calling service holds its Ed25519 private key; the adapter stores public keys. */
export type ServiceCredential = {
  key_id: string;
  audience: typeof AUDIENCE;
  account_id: string;
  workload_id: string;
  operation_id: string;
  issued_at: string;
  expires_at: string;
  signature: string;
};
export type OwnedBinding = {
  account_id: string;
  chain_id: string;
  desired_generation: number;
  image_digest: Digest;
  deployment?: { owner: string; dseq: string };
};
export function canonical(value: unknown): string;
export function hash(value: unknown): string;
export function authenticationBytes(
  body: unknown,
  credential: ServiceCredential | Omit<ServiceCredential, 'signature'>,
  path?: string,
): Uint8Array;
export class AdapterError extends Error {
  constructor(code: string, status: number, message: string, outcomeUnknown?: boolean);
  code: string;
  status: number;
  outcomeUnknown: boolean;
}
export function validateCommand(
  value: unknown,
  config: { allowedChainIds: readonly string[]; registryHosts: readonly string[]; platforms: readonly string[] },
): AdapterCommand;
export function validateObservationQuery(
  value: unknown,
  config: { allowedChainIds: readonly string[] },
): ObservationQuery;
