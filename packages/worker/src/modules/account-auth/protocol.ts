import { bytes, encoder, hex, publicKey, unhex } from '@permahub/shared';
import type { Environment } from '@permahub/shared/contracts/v2';

export type DeviceClient = 'browser' | 'cli';
export interface DeviceStartProof {
  public_key: string;
  client_nonce: string;
  timestamp: number;
  client_type: DeviceClient;
  device_name: string;
}
/** Public protocol: no private key, polling secret or signature is placed in a URL. */
export function deviceStartMessage(environment: Environment, apiOrigin: string, input: DeviceStartProof): string {
  return `permahub-device-start-v1\n${environment}\n${apiOrigin}\n${input.public_key}\n${input.client_nonce}\n${input.timestamp}\n${input.client_type}\n${input.device_name}`;
}
export function devicePollMessage(
  environment: Environment,
  apiOrigin: string,
  deviceId: string,
  pollingToken: string,
): string {
  return `permahub-device-poll-v1\n${environment}\n${apiOrigin}\n${deviceId}\n${pollingToken}`;
}
export async function sha256(value: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(encoder.encode(value)))));
}
export function randomToken(): string {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}
export async function verifyDeviceProof(publicHex: string, signature: string, message: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(publicHex) || !/^[0-9a-f]{128}$/.test(signature)) return false;
  try {
    return await crypto.subtle.verify(
      'Ed25519',
      await publicKey(publicHex),
      bytes(unhex(signature)),
      bytes(encoder.encode(message)),
    );
  } catch {
    return false;
  }
}
