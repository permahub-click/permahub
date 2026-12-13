export const DIRECT_LIMIT = 95_000;
export const CHUNK_SIZE = 90_000;
export const GATEWAY = 'https://turbo-gateway.com';
export const UPLOAD_URL = 'https://upload.ardrive.io/v1/tx/solana';
export const OWNER_RE = /^ed25519:[0-9a-f]{64}$/;
export const TX_RE = /^[A-Za-z0-9_-]{43,44}$/;
export const SHA1_RE = /^[0-9a-f]{40}$/;
export const HEX256_RE = /^[0-9a-f]{64}$/;
// HTML patterns use Unicode sets, which require an escaped hyphen inside a class.
export const REPOSITORY_INPUT_PATTERN = String.raw`[a-z0-9](?:[a-z0-9\-]{0,61}[a-z0-9])?`;
export const NAME_RE = new RegExp(`^${REPOSITORY_INPUT_PATTERN}$`);
export function normalizeDomain(value: string): string {
  const name = value.toLowerCase().replace(/\.$/, '');
  const fqdn = name.includes('.') ? name : `${name}.permahub.click`;
  if (fqdn.length > 253 || !fqdn.split('.').every(label => NAME_RE.test(label))) throw new Error('Domain must contain DNS-safe ASCII labels of 1–63 characters (maximum 253 characters)');
  return fqdn;
}
export function flashNamespace(value: string): boolean {
  let fqdn: string;
  try { fqdn = normalizeDomain(value); } catch { return false; }
  return fqdn === 'permahub.click' || fqdn.endsWith('.permahub.click') || ['bernie', 'hackon', 'web3', 'permahub'].some(tld => fqdn.endsWith(`.${tld}`));
}
export async function availableFlashNamespace(value: string): Promise<boolean> {
  const fqdn = normalizeDomain(value);
  if (!flashNamespace(fqdn)) return false;
  if (fqdn === 'permahub.click' || fqdn.endsWith('.permahub.click')) return true;
  const tld = fqdn.split('.').at(-1)!;
  try {
    const response = await fetch(`https://1.1.1.1/dns-query?name=${tld}.&type=NS`, { headers: { Accept: 'application/dns-json' }, redirect: 'manual', signal: AbortSignal.timeout(5000) });
    if (!response.ok) return false;
    const result = await response.json() as { Status?: number; AD?: boolean; Answer?: unknown[]; Authority?: { name: string; type: number }[] };
    return result.Status === 3 && result.AD === true && !result.Answer?.length && result.Authority?.some(record => record.name === '.' && record.type === 6) === true;
  } catch { return false; }
}
export function systemDomainOwner(fqdn: string, owner: string, configured?: string): boolean {
  return ['permahub.click', 'www.permahub.click'].includes(fqdn) && OWNER_RE.test(configured ?? '') && owner === configured;
}
export function cloudAlias(value: string): string {
  const fqdn = normalizeDomain(value);
  if (fqdn === 'permahub.click' || fqdn.endsWith('.permahub.click')) return fqdn;
  if (fqdn.endsWith('.permahub')) return normalizeDomain(`${fqdn}.click`);
  const split = fqdn.lastIndexOf('.');
  return normalizeDomain(`${fqdn.slice(0, split)}--${fqdn.slice(split + 1)}.permahub.click`);
}
export const RESERVED_DOMAINS = new Set(['permahub.click', 'api.permahub.click', 'dashboard.permahub.click', 'www.permahub.click']);
export const encoder = new TextEncoder();
export const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
export interface KeyFile { version: 1; algorithm: 'ed25519'; private_key: string; public_key: string }
export interface Envelope { owner: string; action: string; target: string; timestamp: number; nonce: string; payload: Record<string, unknown>; payload_sha256: string; signature: string }
export interface ChunkManifest { version: 1; git_sha1?: string; total_size: number; content_sha256: string; chunks: { tx_id: string; size: number; sha256: string }[] }
export interface PathManifest { manifest: 'irys/paths'; version: '0.1.0'; index: { path: string }; paths: Record<string, { id: string; chunked: boolean }> }
export interface ObjectMapping { git_sha1: string; tx_id: string; object_type: 'commit' | 'tree' | 'blob' | 'tag'; size: number; chunked: boolean; backend?: 'irys' | 'legacy-arweave'; network?: 'irys-devnet' | 'arweave' }
export interface RefUpdate { name: string; old: string; new: string; force: boolean }
export function bytes(value: Uint8Array): ArrayBuffer {
  if (value.buffer instanceof ArrayBuffer && value.byteOffset === 0 && value.byteLength === value.buffer.byteLength) return value.buffer;
  return value.slice().buffer as ArrayBuffer;
}
export function hex(value: Uint8Array): string { return Array.from(value, b => b.toString(16).padStart(2, '0')).join(''); }
export function unhex(value: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/.test(value)) throw new Error('Invalid lowercase hexadecimal encoding');
  return Uint8Array.from(value.match(/../g)!, s => parseInt(s, 16));
}
export function base64url(value: Uint8Array): string {
  let s = ''; for (const b of value) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromBase64(value: string): Uint8Array { return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)); }
export function concat(...arrays: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0)); let offset = 0;
  for (const a of arrays) { out.set(a, offset); offset += a.length; } return out;
}
export async function digest(algorithm: 'SHA-256' | 'SHA-384' | 'SHA-1', data: Uint8Array): Promise<Uint8Array> { return new Uint8Array(await crypto.subtle.digest(algorithm, bytes(data))); }
export async function sha256(data: Uint8Array): Promise<string> { return hex(await digest('SHA-256', data)); }
function assertUnicode(s: string): void {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) { const next = s.charCodeAt(++i); if (!(next >= 0xdc00 && next <= 0xdfff)) throw new Error('Unpaired Unicode surrogate'); }
    else if (c >= 0xdc00 && c <= 0xdfff) throw new Error('Unpaired Unicode surrogate');
  }
}
export function canonicalize(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') { assertUnicode(value); return JSON.stringify(value); }
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new Error('Non-finite JSON number'); return JSON.stringify(value); }
  if (Array.isArray(value)) return '[' + Array.from(value, canonicalize).join(',') + ']';
  if (typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return '{' + Object.keys(value).sort().flatMap(k => { const entry = (value as Record<string, unknown>)[k]; if (entry === undefined) return []; assertUnicode(k); return [JSON.stringify(k) + ':' + canonicalize(entry)]; }).join(',') + '}';
  }
  let constructor = 'none';
  if (value !== undefined) {
    const prototype = Object.getPrototypeOf(value);
    const descriptor = prototype === null ? undefined : Object.getOwnPropertyDescriptor(prototype, 'constructor');
    constructor = typeof descriptor?.value === 'function' ? descriptor.value.name : 'unknown';
  }
  const message = `Unsupported JSON value (typeof=${typeof value}, constructor=${constructor})`;
  console.error(message);
  throw new Error(message);
}
export function signingMessage(e: Omit<Envelope, 'payload' | 'signature'>): Uint8Array {
  for (const s of [e.owner, e.action, e.target, e.nonce]) if (/[\r\n]/.test(s)) throw new Error('Invalid envelope field');
  return encoder.encode(`permahub-v1\n${e.action}\n${e.owner}\n${e.target}\n${e.timestamp}\n${e.nonce}\n${e.payload_sha256}\n`);
}
export async function privateKey(seed: string): Promise<CryptoKey> {
  if (!HEX256_RE.test(seed)) throw new Error('Invalid Ed25519 private seed');
  return crypto.subtle.importKey('pkcs8', bytes(concat(unhex('302e020100300506032b657004220420'), unhex(seed))), 'Ed25519', true, ['sign']);
}
export async function publicKey(publicHex: string): Promise<CryptoKey> { return crypto.subtle.importKey('raw', bytes(unhex(publicHex)), 'Ed25519', true, ['verify']); }
export async function signEnvelope(key: KeyFile, action: string, target: string, payload: Record<string, unknown>): Promise<Envelope> {
  const canonicalPayload = canonicalize(payload);
  const e = { owner: `ed25519:${key.public_key}`, action, target, timestamp: Math.floor(Date.now() / 1000), nonce: crypto.randomUUID(), payload: JSON.parse(canonicalPayload) as Record<string, unknown>, payload_sha256: await sha256(encoder.encode(canonicalPayload)) };
  return { ...e, signature: hex(new Uint8Array(await crypto.subtle.sign('Ed25519', await privateKey(key.private_key), bytes(signingMessage(e))))) };
}
export async function verifyEnvelope(e: Envelope, action: string, target: string, now = Math.floor(Date.now() / 1000)): Promise<void> {
  if (!e || !OWNER_RE.test(e.owner) || e.action !== action || e.target !== target || !Number.isSafeInteger(e.timestamp) || e.timestamp < now - 300 || e.timestamp > now + 30 || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(e.nonce) || !/^[0-9a-f]{128}$/.test(e.signature) || !HEX256_RE.test(e.payload_sha256) || !e.payload || Array.isArray(e.payload) || typeof e.payload !== 'object') throw new Error('Invalid or expired authentication envelope');
  if (await sha256(encoder.encode(canonicalize(e.payload))) !== e.payload_sha256) throw new Error('Payload hash mismatch');
  if (!await crypto.subtle.verify('Ed25519', await publicKey(e.owner.slice(8)), bytes(unhex(e.signature)), bytes(signingMessage(e)))) throw new Error('Invalid Ed25519 signature');
}
export async function deepHash(value: Uint8Array | (Uint8Array | unknown[])[]): Promise<Uint8Array> {
  if (value instanceof Uint8Array) return digest('SHA-384', concat(await digest('SHA-384', encoder.encode(`blob${value.length}`)), await digest('SHA-384', value)));
  let acc = await digest('SHA-384', encoder.encode(`list${value.length}`));
  for (const item of value) acc = await digest('SHA-384', concat(acc, await deepHash(item as Uint8Array)));
  return acc;
}
function avroLong(n: number): Uint8Array {
  let x = BigInt(n) << 1n; const out: number[] = [];
  while (x >= 128n) { out.push(Number(x & 127n) | 128); x >>= 7n; } out.push(Number(x)); return Uint8Array.from(out);
}
function u64(n: number): Uint8Array { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return b; }
export async function dataItem(data: Uint8Array, key: KeyFile, tags: Record<string, string>): Promise<{ id: string; raw: Uint8Array }> {
  const entries = Object.entries(tags);
  const encodedTags = entries.length ? concat(avroLong(entries.length), ...entries.flatMap(([name, value]) => { const n = encoder.encode(name), v = encoder.encode(value); return [avroLong(n.length), n, avroLong(v.length), v]; }), avroLong(0)) : new Uint8Array();
  if (encodedTags.length > 4096 || entries.length > 128) throw new Error('ANS-104 tag limit exceeded');
  const owner = unhex(key.public_key);
  const message = await deepHash([encoder.encode('dataitem'), encoder.encode('1'), encoder.encode('2'), owner, new Uint8Array(), new Uint8Array(), encodedTags, data]);
  const signature = new Uint8Array(await crypto.subtle.sign('Ed25519', await privateKey(key.private_key), bytes(message)));
  return { id: base64url(await digest('SHA-256', signature)), raw: concat(Uint8Array.of(2, 0), signature, owner, Uint8Array.of(0, 0), u64(entries.length), u64(encodedTags.length), encodedTags, data) };
}
export async function reconstruct(manifest: unknown, get: (id: string) => Promise<Uint8Array>, maxBytes = 64 * 1024 * 1024): Promise<Uint8Array> {
  const m = manifest as ChunkManifest;
  if (!m || m.version !== 1 || !Number.isSafeInteger(m.total_size) || m.total_size <= DIRECT_LIMIT || m.total_size > maxBytes || !HEX256_RE.test(m.content_sha256) || !Array.isArray(m.chunks) || m.chunks.length !== Math.ceil(m.total_size / CHUNK_SIZE)) throw new Error('Invalid chunk manifest');
  let offset = 0; const out = new Uint8Array(m.total_size);
  for (let i = 0; i < m.chunks.length; i++) {
    const c = m.chunks[i]!;
    if (!TX_RE.test(c.tx_id) || c.size !== Math.min(CHUNK_SIZE, m.total_size - offset) || !HEX256_RE.test(c.sha256)) throw new Error('Invalid chunk descriptor');
    const data = await get(c.tx_id);
    if (data.length !== c.size || await sha256(data) !== c.sha256) throw new Error('Chunk integrity check failed');
    out.set(data, offset); offset += data.length;
  }
  if (offset !== m.total_size || await sha256(out) !== m.content_sha256) throw new Error('Content integrity check failed');
  return out;
}
export function validRef(name: string): boolean {
  return /^(refs\/heads\/|refs\/tags\/)/.test(name) && !/[\x00-\x20\x7f~^:?*\[\\]/.test(name) && !name.includes('..') && !name.includes('@{') && !name.includes('//') && !name.endsWith('/') && name.split('/').every(p => p && !p.startsWith('.') && !p.endsWith('.') && !p.endsWith('.lock'));
}
export function previewName(branch: string, project: string): string {
  const name = `${branch}-${project}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (!NAME_RE.test(name)) throw new Error('Preview subdomain must be 1–63 DNS-safe characters'); return name;
}
export async function gitSha(type: string, data: Uint8Array): Promise<string> { return hex(await digest('SHA-1', concat(encoder.encode(`${type} ${data.length}\0`), data))); }
export function* treeEntries(data: Uint8Array) {
  let p = 0;
  while (p < data.length) {
    const space = data.indexOf(32, p), nul = data.indexOf(0, space);
    if (space < p || nul < space || nul + 21 > data.length) throw new Error('Invalid Git tree');
    yield { mode: decoder.decode(data.subarray(p, space)), name: decoder.decode(data.subarray(space + 1, nul)), sha: hex(data.subarray(nul + 1, nul + 21)) };
    p = nul + 21;
  }
}
export function parseTree(data: Uint8Array): { mode: string; name: string; sha: string }[] {
  return Array.from(treeEntries(data));
}

export { fetchNativeGateway } from './native-gateway';
