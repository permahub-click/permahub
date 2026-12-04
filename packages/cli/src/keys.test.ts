import { test, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtemp, readFile, writeFile, stat, chmod, mkdir, symlink, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { fromBase64, hex, type KeyFile } from '@permahub/shared';
import { initKeys, loadKey, migrateKey, keyDirectory } from './keys';

let home: string;
let previousHome: string | undefined, previousPassphrase: string | undefined;
beforeEach(async () => {
  home = await mkdtemp('/tmp/opencode/permahub-keys-');
  previousHome = process.env.HOME;
  previousPassphrase = process.env.PERMAHUB_KEY_PASSPHRASE;
  process.env.HOME = home;
  process.env.PERMAHUB_KEY_PASSPHRASE = 'test fixture passphrase only';
  if (keyDirectory() !== join(home, '.permahub'))
    throw new Error('Key test directory must be inside the temporary fixture');
});
afterEach(async () => {
  if (previousHome === undefined) delete process.env.HOME;
  else process.env.HOME = previousHome;
  if (previousPassphrase === undefined) delete process.env.PERMAHUB_KEY_PASSPHRASE;
  else process.env.PERMAHUB_KEY_PASSPHRASE = previousPassphrase;
  if (!home?.startsWith('/tmp/opencode/permahub-keys-') || home === '/tmp/opencode/permahub-keys-')
    throw new Error('Refusing cleanup outside a generated key fixture');
  await rm(home, { recursive: true, force: true });
});
function legacyKey(): KeyFile {
  const jwk = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  return {
    version: 1,
    algorithm: 'ed25519',
    private_key: hex(fromBase64(jwk.d!)),
    public_key: hex(fromBase64(jwk.x!)),
  };
}
async function legacyFiles() {
  await mkdir(keyDirectory(), { mode: 0o700 });
  const identity = legacyKey(),
    upload = legacyKey();
  for (const [filename, key] of [
    ['key.json', identity],
    ['upload-key.json', upload],
  ] as const)
    await writeFile(join(keyDirectory(), filename), JSON.stringify(key) + '\n', { mode: 0o600 });
  return identity;
}
test('new identity and independent upload seed are encrypted, roundtrip, and remain unchanged on repeated init', async () => {
  const identity = await initKeys(),
    upload = await loadKey('upload-key.json');
  expect(upload.public_key).not.toBe(identity.public_key);
  const original = await readFile(join(keyDirectory(), 'key.json'), 'utf8');
  for (const [filename, key] of [
    ['key.json', identity],
    ['upload-key.json', upload],
  ] as const) {
    const text = await readFile(join(keyDirectory(), filename), 'utf8'),
      stored = JSON.parse(text);
    expect(stored.version).toBe(2);
    expect(stored.encryption.cipher).toBe('aes-256-gcm');
    expect(text).not.toContain(key.private_key);
    expect(text).not.toContain('private_key');
    expect(text).not.toContain(process.env.PERMAHUB_KEY_PASSPHRASE!);
    expect(await loadKey(filename)).toEqual(key);
    expect((await stat(join(keyDirectory(), filename))).mode & 0o777).toBe(0o600);
  }
  expect((await stat(keyDirectory())).mode & 0o777).toBe(0o700);
  expect(await initKeys()).toEqual(identity);
  expect(await readFile(join(keyDirectory(), 'key.json'), 'utf8')).toBe(original);
  expect((await readdir(keyDirectory())).sort()).toEqual(['key.json', 'upload-key.json']);
});
test('missing, empty and oversized passphrases fail explicitly and never create plaintext keys', async () => {
  delete process.env.PERMAHUB_KEY_PASSPHRASE;
  await expect(initKeys()).rejects.toThrow('PERMAHUB_KEY_PASSPHRASE');
  expect(await readdir(keyDirectory())).toEqual([]);
  process.env.PERMAHUB_KEY_PASSPHRASE = '';
  await expect(initKeys()).rejects.toThrow('PERMAHUB_KEY_PASSPHRASE');
  process.env.PERMAHUB_KEY_PASSPHRASE = 'x'.repeat(1025);
  await expect(initKeys()).rejects.toThrow('1024');
  expect(await readdir(keyDirectory())).toEqual([]);
});
test('wrong or missing passphrase cannot unlock or replace an encrypted identity', async () => {
  await initKeys();
  const original = await readFile(join(keyDirectory(), 'key.json'), 'utf8');
  delete process.env.PERMAHUB_KEY_PASSPHRASE;
  await expect(loadKey('key.json')).rejects.toThrow('PERMAHUB_KEY_PASSPHRASE');
  process.env.PERMAHUB_KEY_PASSPHRASE = 'incorrect';
  await expect(loadKey('key.json')).rejects.toThrow('incorrect passphrase or corrupted data');
  await expect(initKeys()).rejects.toThrow('incorrect passphrase or corrupted data');
  expect(await readFile(join(keyDirectory(), 'key.json'), 'utf8')).toBe(original);
});
test('authentication rejects ciphertext, tag, nonce, salt and public metadata tampering', async () => {
  await initKeys();
  const path = join(keyDirectory(), 'key.json'),
    original = JSON.parse(await readFile(path, 'utf8'));
  for (const field of ['ciphertext', 'tag', 'iv', 'salt', 'public_key']) {
    const value = structuredClone(original),
      object = field === 'public_key' ? value : value.encryption;
    object[field] = (object[field][0] === '0' ? '1' : '0') + object[field].slice(1);
    await writeFile(path, JSON.stringify(value));
    await expect(loadKey('key.json')).rejects.toThrow('incorrect passphrase or corrupted data');
  }
}, 20_000);
test('untrusted KDF parameters and malformed files are rejected without unbounded work or secret-bearing errors', async () => {
  const identity = await initKeys(),
    path = join(keyDirectory(), 'key.json'),
    original = JSON.parse(await readFile(path, 'utf8'));
  for (const [field, value] of [
    ['n', 2 ** 30],
    ['r', 2 ** 30],
    ['p', 2 ** 30],
    ['kdf', 'unknown'],
    ['cipher', 'aes-128-cbc'],
  ] as const) {
    const invalid = structuredClone(original);
    invalid.encryption[field] = value;
    await writeFile(path, JSON.stringify(invalid));
    await expect(loadKey('key.json')).rejects.toThrow('Unsupported encrypted key parameters');
  }
  await writeFile(path, `{"private_key":"${identity.private_key}"`);
  try {
    await loadKey('key.json');
    throw new Error('Expected invalid file');
  } catch (error) {
    expect((error as Error).message).toBe('Invalid key file');
  }
  await writeFile(path, ' '.repeat(16385));
  await expect(loadKey('key.json')).rejects.toThrow('too large');
});
test('legacy plaintext remains readable without a password and init never rewrites it', async () => {
  const identity = await legacyFiles(),
    path = join(keyDirectory(), 'key.json'),
    original = await readFile(path, 'utf8');
  delete process.env.PERMAHUB_KEY_PASSPHRASE;
  expect(await loadKey('key.json')).toEqual(identity);
  expect(await initKeys()).toEqual(identity);
  expect(await readFile(path, 'utf8')).toBe(original);
  await expect(migrateKey('key.json')).rejects.toThrow('PERMAHUB_KEY_PASSPHRASE');
});
test('explicit migration creates an encrypted copy and never overwrites source or destination', async () => {
  const identity = await legacyFiles(),
    path = join(keyDirectory(), 'key.json'),
    original = await readFile(path, 'utf8');
  const destination = await migrateKey('key.json');
  expect(destination).toBe('key.encrypted.json');
  expect(await loadKey(destination)).toEqual(identity);
  const encrypted = await readFile(join(keyDirectory(), destination), 'utf8');
  expect(encrypted).not.toContain(identity.private_key);
  expect((await stat(join(keyDirectory(), destination))).mode & 0o777).toBe(0o600);
  await expect(migrateKey('key.json')).rejects.toMatchObject({ code: 'EEXIST' });
  await expect(migrateKey('key.json', 'key.json')).rejects.toMatchObject({ code: 'EEXIST' });
  expect(await readFile(path, 'utf8')).toBe(original);
  expect(await readFile(join(keyDirectory(), destination), 'utf8')).toBe(encrypted);
  expect((await readdir(keyDirectory())).filter((name) => name.endsWith('.tmp'))).toEqual([]);
});
test('unsafe file permissions, key symlinks, directory symlinks and path traversal are rejected', async () => {
  await initKeys();
  const path = join(keyDirectory(), 'key.json');
  await chmod(path, 0o644);
  await expect(loadKey('key.json')).rejects.toThrow('0600');
  await expect(initKeys()).rejects.toThrow('0600');
  await chmod(path, 0o600);
  await symlink(path, join(keyDirectory(), 'linked.json'));
  await expect(loadKey('linked.json')).rejects.toThrow('symlink');
  await expect(migrateKey('key.json', 'linked.json')).rejects.toMatchObject({ code: 'EEXIST' });
  await expect(loadKey('../key.json')).rejects.toThrow('filename');
  await chmod(keyDirectory(), 0o755);
  await expect(loadKey('key.json')).rejects.toThrow('0700');
  const fixtureDirectory = join(home, '.permahub');
  if (!home?.startsWith('/tmp/opencode/permahub-keys-') || keyDirectory() !== fixtureDirectory)
    throw new Error('Refusing to remove a non-fixture key directory');
  await rm(fixtureDirectory, { recursive: true });
  const target = join(home, 'target');
  await mkdir(target, { mode: 0o700 });
  await symlink(target, fixtureDirectory);
  await expect(initKeys()).rejects.toThrow('symlink');
  await expect(loadKey('key.json')).rejects.toThrow('symlink');
  expect(await readdir(target)).toEqual([]);
});
test('concurrent initialization publishes complete encrypted files without replacing the winning keys', async () => {
  const identities = await Promise.all([initKeys(), initKeys()]);
  expect(identities[0]).toEqual(identities[1]);
  expect(await loadKey('key.json')).toEqual(identities[0]);
  expect((await readdir(keyDirectory())).sort()).toEqual(['key.json', 'upload-key.json']);
});
