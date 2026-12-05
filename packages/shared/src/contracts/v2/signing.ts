import { bytes, canonicalize, encoder, hex, privateKey, publicKey, sha256, unhex, type KeyFile } from '../../index';
import { ContractError, environment, integer, literal, nonce, opaqueId, publicHex, signatureHex, strictObject, text, type Environment } from './validation';
export const V2_DOMAIN = 'permahub-request-v2';
export const POSSESSION_DOMAIN = 'permahub-key-possession-v2';
// v2 paths are deliberately an ASCII subset: no percent escapes, query strings,
// repeated/trailing slashes, dot segments, Unicode or alternate normalization.
export function exactPath(path: string): string {
  if (!/^\/api\/v2(?:\/[A-Za-z0-9_-]+)+$/.test(path) || path.length > 1024) throw new ContractError('path', 'Noncanonical v2 path');
  return path;
}
function jsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ContractError('payload');
  // Unlike v1, undefined is not part of the v2 protocol, even in nested objects.
  const inspect = (v: unknown): void => {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return;
    if (typeof v === 'number' && Number.isFinite(v)) return;
    if (Array.isArray(v)) { Array.from(v).forEach(inspect); return; }
    if (v && typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v))) { Object.values(v).forEach(inspect); return; }
    throw new ContractError('payload', 'Unsupported JSON value');
  };
  inspect(value); canonicalize(value);
  return value as Record<string, unknown>;
}
export const parseV2Envelope = strictObject({
  version: literal(2), method: literal('POST'), path: (v: unknown) => exactPath(text(/^.+$/, 1024)(v)),
  action: text(/^(?:legacy_alias_write|[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+)$/, 128), environment,
  account_id: opaqueId, key_id: opaqueId, public_key: publicHex, timestamp: integer, nonce,
  payload: jsonObject, payload_sha256: publicHex, signature: signatureHex,
});
export type V2Envelope = ReturnType<typeof parseV2Envelope>;
export type V2Intent = Pick<V2Envelope, 'method' | 'path' | 'action' | 'environment' | 'account_id' | 'key_id' | 'public_key'>;
export function v2SigningMessage(e: Omit<V2Envelope, 'payload' | 'signature'>): Uint8Array {
  exactPath(e.path);
  return encoder.encode(`${V2_DOMAIN}\n${canonicalize({ version: e.version, method: e.method, path: e.path, action: e.action, environment: e.environment, account_id: e.account_id, key_id: e.key_id, public_key: e.public_key, timestamp: e.timestamp, nonce: e.nonce, payload_sha256: e.payload_sha256 })}\n`);
}
export async function signV2Envelope(key: KeyFile, intent: Omit<V2Intent, 'method' | 'public_key'>, payload: Record<string, unknown>, clock: { timestamp?: number; nonce?: string } = {}): Promise<V2Envelope> {
  const snapshot = JSON.parse(canonicalize(jsonObject(payload))) as Record<string, unknown>;
  const unsigned = { ...intent, method: 'POST' as const, public_key: key.public_key, version: 2 as const, timestamp: clock.timestamp ?? Math.floor(Date.now() / 1000), nonce: clock.nonce ?? crypto.randomUUID(), payload: snapshot, payload_sha256: await sha256(encoder.encode(canonicalize(snapshot))) };
  return parseV2Envelope({ ...unsigned, signature: hex(new Uint8Array(await crypto.subtle.sign('Ed25519', await privateKey(key.private_key), bytes(v2SigningMessage(unsigned))))) });
}
export async function verifyV2Envelope(input: unknown, expected: { method: string; path: string; action: string; environment: Environment }, now = Math.floor(Date.now() / 1000)): Promise<V2Envelope> {
  const e = parseV2Envelope(input);
  if (e.method !== expected.method || e.path !== exactPath(expected.path) || e.action !== expected.action || e.environment !== expected.environment) throw new ContractError('signature', 'Signature context mismatch');
  if (e.timestamp < now - 300 || e.timestamp > now + 30) throw new ContractError('timestamp', 'Signature expired');
  if (await sha256(encoder.encode(canonicalize(e.payload))) !== e.payload_sha256 || !await crypto.subtle.verify('Ed25519', await publicKey(e.public_key), bytes(unhex(e.signature)), bytes(v2SigningMessage(e)))) throw new ContractError('signature', 'Signature invalid');
  return e;
}
// Deliberately excludes transport replay fields, but binds actor, route and all semantic payload fields.
export async function semanticRequestHash(e: V2Envelope): Promise<string> {
  return sha256(encoder.encode(`permahub-command-v2\n${canonicalize({ version: 2, method: e.method, path: e.path, action: e.action, environment: e.environment, account_id: e.account_id, key_id: e.key_id, public_key: e.public_key, payload: e.payload })}\n`));
}
export function keyPossessionMessage(accountId: string, keyId: string, publicHex: string, env: Environment, action: 'keys.add' | 'keys.rotate', idempotencyKey: string, expectedVersion: number): Uint8Array {
  return encoder.encode(`${POSSESSION_DOMAIN}\n${canonicalize({ account_id: accountId, key_id: keyId, public_key: publicHex, environment: env, action, idempotency_key: idempotencyKey, expected_version: expectedVersion })}\n`);
}
