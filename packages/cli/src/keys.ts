import { constants } from 'node:fs';
import { chmod, mkdir, open, lstat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { fromBase64, hex, HEX256_RE, type KeyFile } from '@permahub/shared';
export const keyDirectory = () => join(homedir(), '.permahub');
export async function loadKey(filename: string): Promise<KeyFile> {
  const path = join(keyDirectory(), filename);
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new Error('Identity must be a regular file');
    if (process.platform !== 'win32' && (stat.mode & 0o777) !== 0o600) throw new Error(`Key permissions must be 0600: ${path}`);
    const key = JSON.parse(await file.readFile('utf8')) as KeyFile;
    if (key.version !== 1 || key.algorithm !== 'ed25519' || !HEX256_RE.test(key.private_key) || !HEX256_RE.test(key.public_key)) throw new Error('Invalid key file');
    const derived = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(key.private_key, 'hex')]), format: 'der', type: 'pkcs8' }).export({ format: 'jwk' });
    if (!derived.x || hex(fromBase64(derived.x)) !== key.public_key) throw new Error('Key pair does not match');
    return key;
  } finally { await file.close(); }
}
export async function initKeys(): Promise<KeyFile> {
  await mkdir(keyDirectory(), { recursive: true, mode: 0o700 });
  if ((await lstat(keyDirectory())).isSymbolicLink()) throw new Error('Key directory cannot be a symlink');
  await chmod(keyDirectory(), 0o700);
  for (const filename of ['key.json', 'upload-key.json']) {
    try { await loadKey(filename); continue; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const pair = generateKeyPairSync('ed25519');
    const jwk = pair.privateKey.export({ format: 'jwk' });
    const key: KeyFile = { version: 1, algorithm: 'ed25519', private_key: hex(fromBase64(jwk.d!)), public_key: hex(fromBase64(jwk.x!)) };
    const file = await open(join(keyDirectory(), filename), 'wx', 0o600);
    try { await file.writeFile(JSON.stringify(key) + '\n'); await file.sync(); } finally { await file.close(); }
  }
  return loadKey('key.json');
}
