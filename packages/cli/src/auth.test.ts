import { test, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { mkdtemp, readFile, stat, rm, chmod, symlink, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { loginAccount, loadAccountBinding, saveAccountBinding, type LoginOptions } from './auth';
import { keyDirectory, loadKey, loginKey } from './keys';
import {
  devicePollMessage,
  deviceStartMessage,
  verifyDeviceProof,
} from '../../worker/src/modules/account-auth/protocol';
import { verifyV2Envelope } from '@permahub/shared/contracts/v2';
import { main } from './index';
let home: string, oldHome: string | undefined, oldPassphrase: string | undefined;
beforeEach(async () => {
  home = await mkdtemp('/tmp/permahub-account-auth-');
  oldHome = process.env.HOME;
  oldPassphrase = process.env.PERMAHUB_KEY_PASSPHRASE;
  process.env.HOME = home;
  delete process.env.PERMAHUB_KEY_PASSPHRASE;
});
afterEach(async () => {
  if (oldHome === undefined) delete process.env.HOME;
  else process.env.HOME = oldHome;
  if (oldPassphrase === undefined) delete process.env.PERMAHUB_KEY_PASSPHRASE;
  else process.env.PERMAHUB_KEY_PASSPHRASE = oldPassphrase;
  if (!home?.startsWith('/tmp/permahub-account-auth-') || home === '/tmp/permahub-account-auth-')
    throw new Error('Refusing cleanup outside the generated account auth fixture');
  await rm(home, { recursive: true, force: true });
});
function fixture() {
  let now = 10_000,
    polls = 0,
    opened = '',
    reports = '',
    publicKey = '';
  const device = {
    device_id: '1c5cc129-965a-4f43-a63f-5ba2e479032d',
    polling_token: 'b'.repeat(64),
    verification_uri: 'https://api.permahub.click/api/auth/device/1c5cc129-965a-4f43-a63f-5ba2e479032d',
    user_code: 'ABCD-1234',
    expires_at: 10_600,
    interval: 5,
  };
  const options: LoginOptions = {
    api: 'https://api.permahub.click',
    environment: 'local',
    now: () => now,
    wait: async (milliseconds) => {
      now += milliseconds / 1000;
    },
    open: async (url) => {
      opened = url;
    },
    report: (text) => {
      reports += text;
    },
    fetch: async (url, init) => {
      expect(init!.redirect).toBe('error');
      const request = JSON.parse(String(init!.body));
      if (String(url).endsWith('/device/start')) {
        publicKey = request.public_key;
        expect(request.client_type).toBe('cli');
        expect(
          await verifyDeviceProof(
            publicKey,
            request.signature,
            deviceStartMessage('local', 'https://api.permahub.click', request),
          ),
        ).toBe(true);
        expect(request).not.toHaveProperty('private_key');
        return Response.json(device, { status: 201 });
      }
      expect(String(url)).toBe('https://api.permahub.click/api/auth/device/poll');
      expect(
        await verifyDeviceProof(
          publicKey,
          request.signature,
          devicePollMessage('local', 'https://api.permahub.click', request.device_id, request.polling_token),
        ),
      ).toBe(true);
      return Response.json(
        ++polls === 1
          ? { status: 'pending', interval: 5 }
          : {
              status: 'approved',
              account_id: 'acct_workos_stable',
              key_id: `key_${publicKey}`,
              public_key: publicKey,
              environment: 'local',
            },
      );
    },
  };
  return {
    options,
    device,
    get reports() {
      return reports;
    },
    get opened() {
      return opened;
    },
    get polls() {
      return polls;
    },
  };
}
test('login creates a private local device key without overwriting any existing identity', async () => {
  const key = await loginKey();
  const path = join(keyDirectory(), 'key.json'),
    original = await readFile(path, 'utf8');
  expect((await stat(keyDirectory())).mode & 0o777).toBe(0o700);
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect(await loginKey()).toEqual(key);
  expect(await readFile(path, 'utf8')).toBe(original);
  expect(await loadKey('key.json')).toEqual(key);
  await chmod(path, 0o644);
  await expect(loginKey()).rejects.toThrow('0600');
  expect(await readFile(path, 'utf8')).toBe(original);
});
test('login supports existing encrypted keys and rejects symlinks instead of overwriting them', async () => {
  process.env.PERMAHUB_KEY_PASSPHRASE = 'test device encryption';
  const key = await loginKey(),
    raw = await readFile(join(keyDirectory(), 'key.json'), 'utf8');
  expect(JSON.parse(raw).version).toBe(2);
  expect(raw).not.toContain(key.private_key);
  expect(await loginKey()).toEqual(key);
  await symlink(join(keyDirectory(), 'key.json'), join(keyDirectory(), 'linked.json'));
  await expect(loginKey('linked.json')).rejects.toThrow('symlink');
  await expect(loginKey('../escape.json')).rejects.toThrow('Invalid key filename');
});
test('device flow signs both proofs, checks the browser destination and persists stable account IDs', async () => {
  const flow = fixture(),
    binding = await loginAccount(flow.options),
    key = await loadKey('key.json');
  expect(binding).toMatchObject({
    account_id: 'acct_workos_stable',
    key_id: `key_${key.public_key}`,
    public_key: key.public_key,
  });
  expect(flow.opened).toBe(flow.device.verification_uri);
  expect(flow.polls).toBe(2);
  expect(flow.reports).toContain(flow.device.user_code);
  expect(flow.reports).not.toContain(key.private_key);
  expect(flow.reports).not.toContain(flow.device.polling_token);
  expect(await loadAccountBinding(flow.options.api, 'local', key)).toEqual(binding);
  expect(await loadAccountBinding(flow.options.api, 'sandbox', key)).toBeUndefined();
  await saveAccountBinding(binding, key);
  await expect(saveAccountBinding({ ...binding, account_id: 'acct_attacker' }, key)).rejects.toThrow('already bound');
  expect(await loadAccountBinding(flow.options.api, 'local', key)).toEqual(binding);
});
test('device flow rejects forged result identity and never publishes a binding for a different key', async () => {
  const flow = fixture(),
    original = flow.options.fetch!;
  flow.options.fetch = async (url, init) =>
    String(url).endsWith('/device/poll')
      ? Response.json({
          status: 'approved',
          account_id: 'acct_wrong',
          key_id: 'key_wrong',
          public_key: '0'.repeat(64),
          environment: 'local',
        })
      : original(url, init);
  await expect(loginAccount(flow.options)).rejects.toThrow('mismatched');
  expect(await loadAccountBinding(flow.options.api, 'local', await loadKey('key.json'))).toBeUndefined();
});
test('device flow does not open attacker URLs or send authorization requests to unsafe origins', async () => {
  const flow = fixture();
  flow.options.fetch = async () =>
    Response.json({ ...flow.device, verification_uri: 'https://attacker.invalid/device' });
  await expect(loginAccount(flow.options)).rejects.toThrow('invalid device authorization');
  expect(flow.opened).toBe('');
  await expect(loginAccount({ ...flow.options, api: 'http://attacker.invalid' })).rejects.toThrow('HTTPS origin');
});
test('CLI control commands use the account mapping automatically after browser authorization', async () => {
  const flow = fixture(),
    binding = await loginAccount(flow.options);
  let sentAccount = '';
  const mocked = spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(
      async (_url: string | URL | Request, init?: RequestInit) => {
        const envelope = await verifyV2Envelope(JSON.parse(String(init!.body)), {
          method: 'POST',
          path: '/api/v2/identity/query',
          action: 'identity.query',
          environment: 'local',
        });
        sentAccount = envelope.account_id;
        expect(envelope.key_id).toBe(binding.key_id);
        return Response.json({ account: { id: binding.account_id } });
      },
      { preconnect: globalThis.fetch.preconnect },
    ),
  );
  const log = spyOn(console, 'log').mockImplementation(() => {});
  try {
    await main(['account', 'identity', '--environment', 'local']);
    expect(sentAccount).toBe(binding.account_id);
  } finally {
    mocked.mockRestore();
    log.mockRestore();
  }
});
