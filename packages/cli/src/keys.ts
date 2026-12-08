import { constants } from 'node:fs';
import { chmod, mkdir, open, lstat, link, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  createPrivateKey,
  generateKeyPairSync,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  scrypt,
} from 'node:crypto';
import { fromBase64, hex, HEX256_RE, type KeyFile } from '@permahub/shared';
export const keyDirectory = () => join(process.env.HOME || homedir(), '.permahub');
const SCRYPT = { n: 32768, r: 8, p: 1 } as const;
interface EncryptedKeyFile {
  version: 2;
  algorithm: 'ed25519';
  public_key: string;
  encryption: {
    cipher: 'aes-256-gcm';
    kdf: 'scrypt';
    n: number;
    r: number;
    p: number;
    salt: string;
    iv: string;
    tag: string;
    ciphertext: string;
  };
}
function keyPath(filename: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(filename)) throw new Error('Invalid key filename');
  return join(keyDirectory(), filename);
}
async function secureDirectory(create = false): Promise<void> {
  const directory = keyDirectory();
  if (create)
    await mkdir(directory, { mode: 0o700 }).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    });
  const stat = await lstat(directory);
  if (stat.isSymbolicLink()) throw new Error('Key directory cannot be a symlink');
  if (!stat.isDirectory()) throw new Error('Key directory must be a directory');
  if (create) await chmod(directory, 0o700);
  else if (process.platform !== 'win32' && (stat.mode & 0o777) !== 0o700)
    throw new Error('Key directory permissions must be 0700');
}
function passphrase(): string {
  const value = process.env.PERMAHUB_KEY_PASSPHRASE;
  if (!value) throw new Error('PERMAHUB_KEY_PASSPHRASE is required to create or unlock encrypted keys');
  if (Buffer.byteLength(value, 'utf8') > 1024) throw new Error('Key passphrase must be at most 1024 UTF-8 bytes');
  return value;
}
async function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, 32, { N: SCRYPT.n, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(new Error('Key derivation failed')) : resolve(key),
    ),
  );
}
function validateKey(value: unknown): KeyFile {
  const key = value as KeyFile | null;
  if (
    !key ||
    key.version !== 1 ||
    key.algorithm !== 'ed25519' ||
    typeof key.private_key !== 'string' ||
    typeof key.public_key !== 'string' ||
    !HEX256_RE.test(key.private_key) ||
    !HEX256_RE.test(key.public_key)
  )
    throw new Error('Invalid key file');
  const derived = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(key.private_key, 'hex')]),
    format: 'der',
    type: 'pkcs8',
  }).export({ format: 'jwk' });
  if (!derived.x || hex(fromBase64(derived.x)) !== key.public_key) throw new Error('Key pair does not match');
  return { version: 1, algorithm: 'ed25519', private_key: key.private_key, public_key: key.public_key };
}
function exactFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field))
  );
}
function encryptedKey(value: unknown): EncryptedKeyFile {
  if (
    !exactFields(value, ['version', 'algorithm', 'public_key', 'encryption']) ||
    value.version !== 2 ||
    value.algorithm !== 'ed25519' ||
    typeof value.public_key !== 'string' ||
    !HEX256_RE.test(value.public_key)
  )
    throw new Error('Invalid encrypted key file');
  const e = value.encryption;
  if (
    !exactFields(e, ['cipher', 'kdf', 'n', 'r', 'p', 'salt', 'iv', 'tag', 'ciphertext']) ||
    e.cipher !== 'aes-256-gcm' ||
    e.kdf !== 'scrypt' ||
    e.n !== SCRYPT.n ||
    e.r !== SCRYPT.r ||
    e.p !== SCRYPT.p
  )
    throw new Error('Unsupported encrypted key parameters');
  for (const [field, length] of [
    ['salt', 32],
    ['iv', 24],
    ['tag', 32],
    ['ciphertext', 64],
  ] as const)
    if (typeof e[field] !== 'string' || !new RegExp(`^[0-9a-f]{${length}}$`).test(e[field]))
      throw new Error('Invalid encrypted key file');
  return value as unknown as EncryptedKeyFile;
}
function authenticatedHeader(file: EncryptedKeyFile): Buffer {
  const e = file.encryption;
  return Buffer.from(
    JSON.stringify({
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
    }),
  );
}
async function encryptKey(key: KeyFile, password: string): Promise<EncryptedKeyFile> {
  const salt = randomBytes(16),
    iv = randomBytes(12),
    derived = await derive(password, salt),
    seed = Buffer.from(key.private_key, 'hex');
  try {
    const result: EncryptedKeyFile = {
      version: 2,
      algorithm: 'ed25519',
      public_key: key.public_key,
      encryption: {
        cipher: 'aes-256-gcm',
        kdf: 'scrypt',
        ...SCRYPT,
        salt: salt.toString('hex'),
        iv: iv.toString('hex'),
        tag: '',
        ciphertext: '',
      },
    };
    const cipher = createCipheriv('aes-256-gcm', derived, iv, { authTagLength: 16 });
    cipher.setAAD(authenticatedHeader(result));
    result.encryption.ciphertext = Buffer.concat([cipher.update(seed), cipher.final()]).toString('hex');
    result.encryption.tag = cipher.getAuthTag().toString('hex');
    return result;
  } finally {
    derived.fill(0);
    seed.fill(0);
  }
}
async function decryptKey(file: EncryptedKeyFile, password: string): Promise<KeyFile> {
  const e = file.encryption,
    derived = await derive(password, Buffer.from(e.salt, 'hex'));
  let seed: Buffer | undefined, partial: Buffer | undefined;
  try {
    const decipher = createDecipheriv('aes-256-gcm', derived, Buffer.from(e.iv, 'hex'), { authTagLength: 16 });
    decipher.setAAD(authenticatedHeader(file));
    decipher.setAuthTag(Buffer.from(e.tag, 'hex'));
    partial = decipher.update(Buffer.from(e.ciphertext, 'hex'));
    seed = Buffer.concat([partial, decipher.final()]);
    return validateKey({
      version: 1,
      algorithm: 'ed25519',
      public_key: file.public_key,
      private_key: seed.toString('hex'),
    });
  } catch {
    throw new Error('Unable to decrypt key file: incorrect passphrase or corrupted data');
  } finally {
    derived.fill(0);
    seed?.fill(0);
    partial?.fill(0);
  }
}
async function readKey(filename: string): Promise<unknown> {
  const path = keyPath(filename);
  // lstat also rejects links on platforms where O_NOFOLLOW is unavailable.
  const entry = await lstat(path);
  if (entry.isSymbolicLink()) throw new Error('Key file cannot be a symlink');
  if (!entry.isFile()) throw new Error('Identity must be a regular file');
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new Error('Identity must be a regular file');
    if (process.platform !== 'win32' && (stat.mode & 0o777) !== 0o600)
      throw new Error(`Key permissions must be 0600: ${path}`);
    if (stat.size > 16384) throw new Error('Key file is too large');
    try {
      return JSON.parse(await file.readFile('utf8')) as unknown;
    } catch {
      throw new Error('Invalid key file');
    }
  } finally {
    await file.close();
  }
}
/** v1 plaintext is read-only compatibility. Use migrateKey() to create a protected copy. */
export async function loadKey(filename: string): Promise<KeyFile> {
  keyPath(filename);
  await secureDirectory();
  const value = await readKey(filename);
  return (value as { version?: unknown } | null)?.version === 2
    ? decryptKey(encryptedKey(value), passphrase())
    : validateKey(value);
}
async function writeEncrypted(filename: string, key: KeyFile, password: string): Promise<void> {
  const target = keyPath(filename),
    encoded = JSON.stringify(await encryptKey(key, password)) + '\n';
  const temporary = join(keyDirectory(), `.key-${randomUUID()}.tmp`);
  const file = await open(temporary, 'wx', 0o600);
  try {
    await file.writeFile(encoded);
    await file.sync();
    await file.close();
    // Atomic no-clobber publication: an existing file (including a symlink)
    // always wins. Neither a partial file nor a plaintext seed is published.
    await link(temporary, target);
  } finally {
    await file.close();
    await unlink(temporary);
  }
}
/** Preserve the source byte-for-byte; callers must explicitly select the new file. */
export async function migrateKey(
  filename: string,
  destination = filename.replace(/\.json$/, '') + '.encrypted.json',
): Promise<string> {
  keyPath(destination);
  const password = passphrase(),
    key = await loadKey(filename);
  await writeEncrypted(destination, key, password);
  return destination;
}
/** Account login creates only the local signing key; existing identities always win.
 * With PERMAHUB_KEY_PASSPHRASE it uses the existing encrypted format; otherwise
 * the seed is protected by the private 0700 directory and 0600 device file.
 */
export async function loginKey(filename = 'key.json'): Promise<KeyFile> {
  keyPath(filename);
  await secureDirectory(true);
  try {
    return await loadKey(filename);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const jwk = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  const key: KeyFile = {
    version: 1,
    algorithm: 'ed25519',
    private_key: hex(fromBase64(jwk.d!)),
    public_key: hex(fromBase64(jwk.x!)),
  };
  try {
    if (process.env.PERMAHUB_KEY_PASSPHRASE) await writeEncrypted(filename, key, passphrase());
    else {
      const target = keyPath(filename),
        temporary = join(keyDirectory(), `.key-${randomUUID()}.tmp`);
      const file = await open(temporary, 'wx', 0o600);
      try {
        await file.writeFile(JSON.stringify(key) + '\n');
        await file.sync();
        await file.close();
        await link(temporary, target);
      } finally {
        await file.close();
        await unlink(temporary);
      }
    }
    return key;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return loadKey(filename);
  }
}
export async function initKeys(): Promise<KeyFile> {
  await secureDirectory(true);
  const existing = new Map<string, KeyFile>(),
    missing: string[] = [];
  for (const filename of ['key.json', 'upload-key.json']) {
    try {
      existing.set(filename, await loadKey(filename));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      missing.push(filename);
    }
  }
  const password = missing.length ? passphrase() : undefined;
  for (const filename of missing) {
    const pair = generateKeyPairSync('ed25519');
    const jwk = pair.privateKey.export({ format: 'jwk' });
    const key: KeyFile = {
      version: 1,
      algorithm: 'ed25519',
      private_key: hex(fromBase64(jwk.d!)),
      public_key: hex(fromBase64(jwk.x!)),
    };
    try {
      await writeEncrypted(filename, key, password!);
      existing.set(filename, key);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      existing.set(filename, await loadKey(filename));
    }
  }
  return existing.get('key.json')!;
}
