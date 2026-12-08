import { constants } from 'node:fs';
import { open, lstat, link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { bytes, encoder, hex, privateKey, type KeyFile } from '@permahub/shared';
import { environment as parseEnvironment, opaqueId, type Environment } from '@permahub/shared/contracts/v2';
import { keyDirectory, loginKey } from './keys';

export interface AccountBinding {
  api: string;
  environment: Environment;
  public_key: string;
  account_id: string;
  key_id: string;
}
interface DeviceStart {
  device_id: string;
  polling_token: string;
  verification_uri: string;
  user_code: string;
  expires_at: number;
  interval: number;
}
export interface LoginOptions {
  api: string;
  environment: Environment;
  filename?: string;
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  open?: (url: string) => Promise<void>;
  report?: (text: string) => void;
  wait?: (milliseconds: number) => Promise<void>;
  now?: () => number;
}
export function authApiOrigin(value: string, environment: Environment): string {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    !(
      url.protocol === 'https:' ||
      (environment === 'local' &&
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    throw new Error('Account API must be an HTTPS origin, or HTTP loopback in local development');
  return url.origin;
}
function bindingPath(api: string, environment: Environment, publicKey: string) {
  return join(
    keyDirectory(),
    `account-${createHash('sha256').update(`${api}\n${environment}\n${publicKey}`).digest('hex').slice(0, 32)}.json`,
  );
}
function validateBinding(value: unknown, api: string, environment: Environment, publicKey: string): AccountBinding {
  const row = value as AccountBinding | null;
  if (
    !row ||
    row.api !== api ||
    row.environment !== environment ||
    row.public_key !== publicKey ||
    Object.keys(row).sort().join(',') !== 'account_id,api,environment,key_id,public_key'
  )
    throw new Error('Account binding does not match this device and API');
  opaqueId(row.account_id);
  opaqueId(row.key_id);
  return row;
}
export async function loadAccountBinding(
  api: string,
  environment: Environment,
  key: KeyFile,
): Promise<AccountBinding | undefined> {
  const origin = authApiOrigin(api, environment),
    path = bindingPath(origin, environment, key.public_key);
  let entry;
  try {
    entry = await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  if (entry.isSymbolicLink() || !entry.isFile() || (process.platform !== 'win32' && (entry.mode & 0o777) !== 0o600))
    throw new Error('Account binding must be a regular 0600 file');
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 4096 || (process.platform !== 'win32' && (stat.mode & 0o777) !== 0o600))
      throw new Error('Invalid account binding file');
    return validateBinding(JSON.parse(await file.readFile('utf8')), origin, environment, key.public_key);
  } finally {
    await file.close();
  }
}
export async function saveAccountBinding(binding: AccountBinding, key: KeyFile): Promise<void> {
  const origin = authApiOrigin(binding.api, binding.environment);
  validateBinding(binding, origin, binding.environment, key.public_key);
  const prior = await loadAccountBinding(origin, binding.environment, key);
  if (prior) {
    if (prior.account_id !== binding.account_id || prior.key_id !== binding.key_id)
      throw new Error('Device is already bound to another account; existing binding was preserved');
    return;
  }
  const path = bindingPath(origin, binding.environment, key.public_key),
    temporary = join(keyDirectory(), `.account-${randomUUID()}.tmp`),
    file = await open(temporary, 'wx', 0o600);
  try {
    await file.writeFile(JSON.stringify(binding) + '\n');
    await file.sync();
    await file.close();
    await link(temporary, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const current = await loadAccountBinding(origin, binding.environment, key);
    if (!current || current.account_id !== binding.account_id || current.key_id !== binding.key_id)
      throw new Error('Device binding changed concurrently; existing binding was preserved');
  } finally {
    await file.close();
    await unlink(temporary);
  }
}
async function proof(key: KeyFile, message: string) {
  return hex(
    new Uint8Array(
      await crypto.subtle.sign('Ed25519', await privateKey(key.private_key), bytes(encoder.encode(message))),
    ),
  );
}
async function request(
  options: LoginOptions,
  api: string,
  path: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await (options.fetch ?? fetch)(`${api}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Account API returned an empty response');
  let text = '',
    size = 0;
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > 16_384) throw new Error('Account API response is too large');
      text += decoder.decode(next.value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    await reader.cancel();
  }
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error('Account API returned invalid JSON');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Account API returned an invalid response');
  if (!response.ok) {
    const error = value.error as { code?: unknown; message?: unknown } | undefined;
    const failure = new Error(
      typeof error?.message === 'string' ? error.message : `Account authorization failed (${response.status})`,
    ) as Error & { code?: string };
    failure.code = typeof error?.code === 'string' ? error.code : 'AUTH_FAILED';
    throw failure;
  }
  return value;
}
export async function openLoginBrowser(url: string): Promise<void> {
  const command =
    process.platform === 'darwin'
      ? ['open', url]
      : process.platform === 'win32'
        ? ['rundll32', 'url.dll,FileProtocolHandler', url]
        : ['xdg-open', url];
  const launched = Bun.spawn(command, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' });
  launched.unref();
}
export async function loginAccount(options: LoginOptions): Promise<AccountBinding> {
  const environment = parseEnvironment(options.environment),
    api = authApiOrigin(options.api, environment),
    now = options.now ?? (() => Math.floor(Date.now() / 1000));
  const key = await loginKey(options.filename),
    nonce = randomBytes(32).toString('hex'),
    timestamp = now(),
    deviceName = `${
      hostname()
        .replace(/[\x00-\x1f\x7f]/g, '')
        .slice(0, 60) || 'Local computer'
    } CLI`;
  const message = `permahub-device-start-v1\n${environment}\n${api}\n${key.public_key}\n${nonce}\n${timestamp}\ncli\n${deviceName}`;
  const start = (await request(options, api, '/api/auth/device/start', {
    public_key: key.public_key,
    client_nonce: nonce,
    timestamp,
    client_type: 'cli',
    device_name: deviceName,
    signature: await proof(key, message),
  })) as unknown as DeviceStart;
  if (
    !/^[0-9a-f-]{36}$/.test(start.device_id) ||
    !/^[0-9a-f]{64}$/.test(start.polling_token) ||
    !/^[0-9A-F]{4}-[0-9A-F]{4}$/.test(start.user_code) ||
    start.verification_uri !== `${api}/api/auth/device/${start.device_id}` ||
    !Number.isSafeInteger(start.expires_at) ||
    start.expires_at <= timestamp ||
    start.expires_at > timestamp + 900 ||
    !Number.isSafeInteger(start.interval) ||
    start.interval < 5 ||
    start.interval > 30
  )
    throw new Error('Account API returned an invalid device authorization');
  const report = options.report ?? ((text) => console.error(text));
  report(
    `Open ${start.verification_uri}\nConfirmation code: ${start.user_code}\nPublic key: ${key.public_key}\nAuthorize only if the browser shows this code and public key.`,
  );
  try {
    await (options.open ?? openLoginBrowser)(start.verification_uri);
  } catch {
    report('Open the verification URL above in your browser to continue.');
  }
  const signature = await proof(
      key,
      `permahub-device-poll-v1\n${environment}\n${api}\n${start.device_id}\n${start.polling_token}`,
    ),
    wait = options.wait ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  while (now() < start.expires_at) {
    await wait(start.interval * 1000);
    let result: Record<string, unknown>;
    try {
      result = await request(options, api, '/api/auth/device/poll', {
        device_id: start.device_id,
        polling_token: start.polling_token,
        signature,
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'SLOW_DOWN') continue;
      throw error;
    }
    if (result.status === 'pending') continue;
    if (
      result.status !== 'approved' ||
      result.public_key !== key.public_key ||
      result.environment !== environment ||
      typeof result.account_id !== 'string' ||
      typeof result.key_id !== 'string'
    )
      throw new Error('Account API returned a mismatched device authorization');
    const binding: AccountBinding = {
      api,
      environment,
      public_key: key.public_key,
      account_id: opaqueId(result.account_id),
      key_id: opaqueId(result.key_id),
    };
    await saveAccountBinding(binding, key);
    return binding;
  }
  throw new Error('Device authorization expired. Run permahub login again. Your local key was preserved.');
}
