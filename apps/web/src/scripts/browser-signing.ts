import { bytes, canonicalize, encoder, hex, sha256, type KeyFile } from '@permahub/shared';
import {
  parseV2Envelope,
  signV2Envelope,
  v2SigningMessage,
  type V2Envelope,
  type V2Intent,
} from '@permahub/shared/contracts/v2';

/** Browser device keys cannot be exported as a private seed or key file. */
export interface DeviceSigningKey {
  kind: 'device';
  public_key: string;
  privateKey: CryptoKey;
}
export type SigningKey = KeyFile | DeviceSigningKey;
export async function generateDeviceKey(): Promise<DeviceSigningKey> {
  const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair;
  return {
    kind: 'device',
    public_key: hex(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    privateKey: pair.privateKey,
  };
}
export async function deviceSignature(key: DeviceSigningKey, message: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.sign('Ed25519', key.privateKey, bytes(encoder.encode(message)))));
}
export async function signBrowserEnvelope(
  key: SigningKey,
  intent: Omit<V2Intent, 'method' | 'public_key'>,
  payload: Record<string, unknown>,
): Promise<V2Envelope> {
  if (!('kind' in key)) return signV2Envelope(key, intent, payload);
  const snapshot = JSON.parse(canonicalize(payload)) as Record<string, unknown>;
  const unsigned = {
    ...intent,
    version: 2 as const,
    method: 'POST' as const,
    public_key: key.public_key,
    timestamp: Math.floor(Date.now() / 1000),
    nonce: crypto.randomUUID(),
    payload: snapshot,
    payload_sha256: await sha256(encoder.encode(canonicalize(snapshot))),
  };
  const signature = hex(new Uint8Array(await crypto.subtle.sign('Ed25519', key.privateKey, bytes(v2SigningMessage(unsigned)))));
  return parseV2Envelope({ ...unsigned, signature });
}
