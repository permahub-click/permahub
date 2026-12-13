import { hex } from '@permahub/shared';
import { environment, opaqueId } from '@permahub/shared/contracts/v2';
import { generateDeviceKey, deviceSignature, type DeviceSigningKey } from './browser-signing';
import { clearAccountIdentity, connectDeviceIdentity } from './workspace';
import { record } from './v2-api';

interface Assignment { account_id: string; key_id: string; environment: string }
interface Pending { device_id: string; polling_token: string; verification_uri: string; expires_at: number; interval: number; user_code: string }
interface StoredDevice { key: DeviceSigningKey; assignment?: Assignment; pending?: Pending }
const api = new URL(import.meta.env.PUBLIC_PERMAHUB_API_URL || import.meta.env.PUBLIC_API_URL || 'https://api.permahub.click');
const local = ['localhost', '127.0.0.1', '[::1]'].includes(api.hostname);
const configuredEnvironment = environment(import.meta.env.PUBLIC_PERMAHUB_ENV || 'sandbox');
const storageId = `${api.origin}|${configuredEnvironment}`;
const initiateLogin = () => location.pathname.replace(/\/+$/, '') === '/login';
const status = document.getElementById('account-login-status')!;
let current: StoredDevice | null = null;
let active = new AbortController();
let busy = false;
let connectionFailed = false;

function feedback(message: string, error = false): void {
  status.textContent = message;
  status.dataset.error = String(error);
  const settings = document.getElementById('account-device-status');
  if (settings) settings.textContent = message;
}
function render(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-account-login]').forEach(button => { button.disabled = busy; });
  const forget = document.getElementById('account-device-forget') as HTMLButtonElement | null;
  if (forget) forget.hidden = !current;
  const cancel = document.getElementById('account-login-cancel') as HTMLButtonElement | null;
  if (cancel) cancel.hidden = !current?.pending;
  const retry = document.getElementById('account-connect-retry') as HTMLButtonElement | null;
  if (retry) { retry.hidden = !connectionFailed || !(current?.assignment || current?.pending); retry.disabled = busy; }
  document.getElementById('account-login-actions')!.hidden = !!current?.assignment && !initiateLogin() && !connectionFailed;
}
async function database(): Promise<IDBDatabase> {
  if (!globalThis.indexedDB) throw new Error('Browser device storage is unavailable. Use an identity file or enable IndexedDB.');
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('permahub-device-identity-v1', 1);
    open.onupgradeneeded = () => { open.result.createObjectStore('identities'); };
    open.onsuccess = () => { open.result.onversionchange = () => open.result.close(); resolve(open.result); };
    open.onerror = () => reject(new Error('Could not open browser device storage.'));
    open.onblocked = () => reject(new Error('Device storage is busy in another tab. Close that tab and retry.'));
  });
}
async function stored(value?: StoredDevice | null): Promise<StoredDevice | null> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('identities', value === undefined ? 'readonly' : 'readwrite');
      const store = transaction.objectStore('identities');
      const request = value === undefined ? store.get(storageId) : value === null ? store.delete(storageId) : store.put(value, storageId);
      let result: StoredDevice | null = value ?? null;
      if (value === undefined) request.onsuccess = () => { result = request.result ?? null; };
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = transaction.onabort = () => reject(new Error('Could not save this device securely. Your sign-in has not continued.'));
    });
  } finally { db.close(); }
}
function validDevice(value: StoredDevice): boolean {
  return value.key?.kind === 'device' && /^[0-9a-f]{64}$/.test(value.key.public_key) &&
    value.key.privateKey instanceof CryptoKey && value.key.privateKey.type === 'private' &&
    value.key.privateKey.algorithm.name === 'Ed25519' && !value.key.privateKey.extractable;
}
async function authRequest(path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
  if (api.pathname !== '/' || api.username || api.password || api.search || api.hash || (api.protocol !== 'https:' && !(local && configuredEnvironment === 'local' && api.protocol === 'http:'))) {
    throw new Error('Account sign-in needs a trusted HTTPS API origin.');
  }
  const requestSignal = AbortSignal.any([active.signal, AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]);
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(new URL(path, api), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: requestSignal,
    });
    if (response.ok) data = await response.json();
  } catch (error) {
    if (active.signal.aborted || signal?.aborted) throw new DOMException('Sign-in stopped.', 'AbortError');
    if (error instanceof DOMException && error.name === 'AbortError') throw new Error('Sign-in was interrupted. Please retry.');
    if (requestSignal.reason?.name === 'TimeoutError') throw new Error('Sign-in timed out. Check your connection and retry.');
    if (error instanceof SyntaxError) throw new Error('The sign-in service sent an unreadable response. Retry later.');
    throw new Error('Cannot reach the sign-in service. Check your network and retry, or use an identity file.');
  }
  if (response.status === 503) throw new Error('Account sign-in is temporarily unavailable.');
  if (response.status >= 500) throw new Error('The sign-in server could not complete the request. Retry later.');
  if ([401, 403, 410].includes(response.status)) {
    if (signal && !signal.aborted && current?.pending) {
      current = { key: current.key };
      await stored(current);
    }
    if (response.status === 410) throw new Error('Device authorization expired. Sign in again.');
    if (response.status === 403) throw new Error('Device authorization was declined. Sign in again.');
    throw new Error('The device credentials were not accepted. Sign in again.');
  }
  if (!response.ok || !record(data)) throw new Error('Account sign-in could not be completed. Retry later.');
  return data;
}
function readPending(data: Record<string, unknown>): Pending {
  if (typeof data.device_id !== 'string' || !/^[0-9a-f]{64}$/.test(String(data.polling_token)) ||
    typeof data.verification_uri !== 'string' || typeof data.user_code !== 'string' ||
    typeof data.expires_at !== 'number' || data.interval !== 5) throw new Error('Unsupported device authorization response.');
  const verification = new URL(data.verification_uri);
  if (verification.origin !== api.origin || !verification.pathname.startsWith('/api/auth/')) throw new Error('Unexpected account authorization destination.');
  return data as unknown as Pending;
}
async function pause(milliseconds: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
  });
}
async function poll(): Promise<void> {
  const device = current, pending = device?.pending;
  if (!device || !pending) return;
  const signal = active.signal;
  const signature = await deviceSignature(device.key, `permahub-device-poll-v1\n${configuredEnvironment}\n${api.origin}\n${pending.device_id}\n${pending.polling_token}`);
  while (current === device && !signal.aborted && Math.floor(Date.now() / 1000) < pending.expires_at) {
    const result = await authRequest('/api/auth/device/poll', { device_id: pending.device_id, polling_token: pending.polling_token, signature }, signal);
    if (result.status === 'approved') {
      if (result.public_key !== device.key.public_key || result.environment !== configuredEnvironment || typeof result.account_id !== 'string' || typeof result.key_id !== 'string') {
        throw new Error('The account response does not match this device.');
      }
      const assignment = { account_id: opaqueId(result.account_id), key_id: opaqueId(result.key_id), environment: configuredEnvironment };
      current = { key: device.key, assignment };
      await stored(current);
      await connectDeviceIdentity(current.key, assignment);
      feedback('Signed in. This browser is authorized; your private key stays on this device.');
      render();
      return;
    }
    if (result.status !== 'pending') throw new Error('Device authorization was declined or expired. Sign in again.');
    feedback(`Waiting for account authorization · code ${pending.user_code}. Return here after approving this device.`);
    await pause(5000, signal);
  }
  if (!signal.aborted && current === device) {
    current = { key: device.key };
    await stored(current);
    render();
    throw new Error('Device authorization expired. Sign in again to create a new request.');
  }
}
function continueAuthorization(pending: Pending) {
  if (initiateLogin()) {
    const login = new URL('/api/auth/login', api);
    login.searchParams.set('device_id', pending.device_id);
    location.assign(login.href);
  } else location.assign(pending.verification_uri);
}
async function start(): Promise<void> {
  if (busy) return;
  busy = true;
  active.abort(); active = new AbortController(); render();
  try {
    if (current?.pending && current.pending.expires_at > Date.now() / 1000) {
      const pending = readPending({ ...current.pending });
      continueAuthorization(pending);
      return;
    }
    feedback('Creating a private signing key on this device…');
    const device = current?.key ?? await generateDeviceKey();
    if (device.privateKey.extractable) throw new Error('This browser could not create a protected device key.');
    const nonce = hex(crypto.getRandomValues(new Uint8Array(32)));
    const timestamp = Math.floor(Date.now() / 1000);
    const deviceName = 'Permahub browser';
    const signature = await deviceSignature(device, `permahub-device-start-v1\n${configuredEnvironment}\n${api.origin}\n${device.public_key}\n${nonce}\n${timestamp}\nbrowser\n${deviceName}`);
    const pending = readPending(await authRequest('/api/auth/device/start', {
      public_key: device.public_key, client_nonce: nonce, timestamp, client_type: 'browser', device_name: deviceName, signature,
    }));
    current = { key: device, pending };
    await stored(current);
    feedback(`Continue to authorize this browser · code ${pending.user_code}.`);
    continueAuthorization(pending);
  } catch (error) { feedback(error instanceof Error ? error.message : String(error), true); }
  finally { busy = false; render(); }
}
async function restore(): Promise<void> {
  const returningFromAuthorization = new URL(location.href).searchParams.get('account_auth') === 'complete';
  const accountDialog = document.querySelector<HTMLDialogElement>('#account-dialog');
  if (initiateLogin() && !accountDialog?.open) accountDialog?.showModal();
  try {
    current = await stored();
    if (current && !validDevice(current)) { await stored(null); current = null; }
    if (initiateLogin()) {
      await start();
      return;
    }
    if (!current) {
      if (returningFromAuthorization) {
        feedback('This browser profile has no saved device key. Return to the profile where you started sign-in, or sign in here to authorize this browser.', true);
        if (!accountDialog?.open) accountDialog?.showModal();
      }
      return;
    }
    render();
    if (current.assignment) {
      feedback('Connecting with this browser’s authorized device key…');
      await connectDeviceIdentity(current.key, current.assignment);
      connectionFailed = false;
      feedback('Signed in with this browser’s authorized device key.');
    } else if (current.pending) {
      feedback('Checking this device’s authorization…');
      await poll();
      connectionFailed = false;
    } else {
      feedback('This browser’s device key is saved. Sign in to reconnect it to your account.');
      if (returningFromAuthorization && !accountDialog?.open) accountDialog?.showModal();
    }
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) {
      connectionFailed = true;
      feedback(error instanceof Error ? error.message : String(error), true);
      // A failed API read must not erase an approved binding or its protected key.
      // Every retry still signs a new request and passes the server's auth guards.
      if (!accountDialog?.open) accountDialog?.showModal();
    }
  } finally {
    const url = new URL(location.href);
    if (url.searchParams.has('account_auth')) { url.searchParams.delete('account_auth'); history.replaceState(null, '', url.pathname + url.search + url.hash); }
    render();
  }
}
document.addEventListener('click', event => {
  if (!(event.target as Element).closest('[data-account-login]')) return;
  document.querySelector<HTMLDialogElement>('#identity-dialog')?.close();
  document.querySelector<HTMLDialogElement>('#account-dialog')?.showModal();
  void start();
});
document.getElementById('account-connect-retry')?.addEventListener('click', async () => {
  if (busy) return;
  busy = true; render();
  try { await restore(); }
  finally { busy = false; render(); }
});
document.getElementById('account-login-cancel')?.addEventListener('click', () => {
  active.abort(); active = new AbortController();
  if (current) { current = { key: current.key }; void stored(current).catch(error => feedback(String(error), true)); }
  feedback('Stopped waiting. The unapproved request expires automatically.'); render();
});
document.getElementById('account-device-forget')?.addEventListener('click', async () => {
  active.abort(); active = new AbortController();
  try {
    await stored(null); current = null; clearAccountIdentity();
    feedback('This browser’s device key was removed. Sign in to authorize a new device key.'); render();
  } catch (error) { feedback(String(error), true); }
});
window.addEventListener('pagehide', () => active.abort());
window.addEventListener('pageshow', event => { if (event.persisted) { active = new AbortController(); void restore(); } });
void restore();
