import { bytes, encoder, fromBase64, hex, privateKey, unhex, type KeyFile } from '@permahub/shared';
import { literal, publicHex, strictObject, text } from '@permahub/shared/contracts/v2';

const legacy = strictObject({
  version: literal(1),
  algorithm: literal('ed25519'),
  public_key: publicHex,
  private_key: publicHex,
});
const encrypted = strictObject({
  version: literal(2),
  algorithm: literal('ed25519'),
  public_key: publicHex,
  encryption: strictObject({
    cipher: literal('aes-256-gcm'),
    kdf: literal('scrypt'),
    n: literal(32768),
    r: literal(8),
    p: literal(1),
    salt: text(/^[0-9a-f]{32}$/, 32),
    iv: text(/^[0-9a-f]{24}$/, 24),
    tag: text(/^[0-9a-f]{32}$/, 32),
    ciphertext: publicHex,
  }),
});
async function validate(value: unknown): Promise<KeyFile> {
  const key = legacy(value);
  const jwk = await crypto.subtle.exportKey('jwk', await privateKey(key.private_key));
  if (!jwk.x || hex(fromBase64(jwk.x)) !== key.public_key) throw new Error('Key pair does not match');
  return key;
}
/** Local-only import matching the CLI v2 key format; no network or persistence. */
export async function importIdentity(value: unknown, passphrase: string): Promise<KeyFile> {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 2) return validate(value);
  const file = encrypted(value),
    e = file.encryption;
  const password = encoder.encode(passphrase);
  if (!password.length || password.length > 1024)
    throw new Error('Enter the encrypted key passphrase (at most 1024 UTF-8 bytes).');
  const { scryptAsync } = await import('@noble/hashes/scrypt.js');
  let derived: Uint8Array | undefined, seed: Uint8Array | undefined;
  try {
    derived = await scryptAsync(password, unhex(e.salt), {
      N: e.n,
      r: e.r,
      p: e.p,
      dkLen: 32,
      maxmem: 64 * 1024 * 1024,
      asyncTick: 8,
    });
    const aes = await crypto.subtle.importKey('raw', bytes(derived), { name: 'AES-GCM' }, false, ['decrypt']);
    const ciphertext = new Uint8Array(48);
    ciphertext.set(unhex(e.ciphertext));
    ciphertext.set(unhex(e.tag), 32);
    const header = JSON.stringify({
      version: file.version,
      algorithm: file.algorithm,
      public_key: file.public_key,
      cipher: e.cipher,
      kdf: e.kdf,
      n: e.n,
      r: e.r,
      p: e.p,
      salt: e.salt,
      iv: e.iv,
    });
    seed = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: bytes(unhex(e.iv)), additionalData: bytes(encoder.encode(header)), tagLength: 128 },
        aes,
        bytes(ciphertext),
      ),
    );
    if (seed.length !== 32) throw new Error('Invalid decrypted identity');
    return await validate({ version: 1, algorithm: 'ed25519', public_key: file.public_key, private_key: hex(seed) });
  } catch {
    throw new Error('Unable to unlock key: incorrect passphrase or corrupted data.');
  } finally {
    password.fill(0);
    derived?.fill(0);
    seed?.fill(0);
  }
}
