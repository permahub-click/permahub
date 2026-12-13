import type { Env } from '../../core';
import type { Environment } from '@permahub/shared/contracts/v2';
import { ControlError } from '../control-plane/commands';
import { base64url, encoder } from '@permahub/shared';
import {
  devicePollMessage,
  deviceStartMessage,
  randomToken,
  sha256,
  verifyDeviceProof,
  type DeviceStartProof,
} from './protocol';

export interface AccountAuthEnv extends Env {
  WORKOS_CLIENT_ID?: string;
  WORKOS_API_KEY?: string;
  WORKOS_REDIRECT_URI?: string;
  AUTH_WEB_ORIGIN?: string;
}
export interface AuthConfig {
  clientId: string;
  apiKey: string;
  redirectUri: string;
  apiOrigin: string;
  webOrigin: string;
  environment: Environment;
  secure: boolean;
}
export const DEVICE_LIFETIME = 600;
export const MAX_PENDING_DEVICES = 1000;
export const DEVICE_STARTS_PER_MINUTE = 120;
export const POLL_INTERVAL = 5;
export class AuthError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export const nowSeconds = () => Math.floor(Date.now() / 1000);
export function authConfig(env: AccountAuthEnv): AuthConfig {
  if (
    !env.CONTROL_DB ||
    !env.CONTROL_ENVIRONMENT ||
    !env.WORKOS_CLIENT_ID ||
    !env.WORKOS_API_KEY ||
    !env.WORKOS_REDIRECT_URI ||
    !env.AUTH_WEB_ORIGIN
  )
    throw new AuthError(503, 'AUTH_UNCONFIGURED', 'Account login is not configured.');
  let redirect: URL, web: URL;
  try {
    redirect = new URL(env.WORKOS_REDIRECT_URI);
    web = new URL(env.AUTH_WEB_ORIGIN);
  } catch {
    throw new AuthError(503, 'AUTH_UNCONFIGURED', 'Account login origins are invalid.');
  }
  const trusted = (url: URL) =>
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    (url.protocol === 'https:' ||
      (env.CONTROL_ENVIRONMENT === 'local' &&
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)));
  if (!trusted(redirect) || !trusted(web) || redirect.pathname !== '/api/auth/callback' || web.pathname !== '/')
    throw new AuthError(
      503,
      'AUTH_UNCONFIGURED',
      'Account login requires trusted origins and the configured callback path.',
    );
  return {
    clientId: env.WORKOS_CLIENT_ID,
    apiKey: env.WORKOS_API_KEY,
    redirectUri: redirect.href,
    apiOrigin: redirect.origin,
    webOrigin: web.origin,
    environment: env.CONTROL_ENVIRONMENT,
    secure: redirect.protocol === 'https:',
  };
}
export function authDatabase(env: AccountAuthEnv): D1DatabaseSession {
  if (!env.CONTROL_DB) throw new AuthError(503, 'AUTH_UNCONFIGURED', 'Account database is not configured.');
  return env.CONTROL_DB.withSession('first-primary');
}
function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new AuthError(400, 'INVALID_ARGUMENT', 'Expected a JSON object.');
  return input as Record<string, unknown>;
}
function exact(input: Record<string, unknown>, keys: string[]) {
  if (Object.keys(input).some((k) => !keys.includes(k)) || keys.some((k) => !Object.hasOwn(input, k)))
    throw new AuthError(400, 'INVALID_ARGUMENT', 'Unexpected or missing request field.');
}
function token(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}
function deviceId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value);
}
export interface DeviceRow {
  id: string;
  public_key: string;
  polling_hash: string;
  client_type: 'browser' | 'cli';
  device_name: string;
  user_code: string;
  status: 'pending' | 'approved' | 'denied';
  created_at: number;
  expires_at: number;
  last_poll_at: number | null;
  account_id: string | null;
  key_id: string | null;
}
export interface EnrollmentSession {
  token_hash: string;
  device_id: string;
  workos_user_id: string;
  email: string;
  display_name: string;
  created_at: number;
  expires_at: number;
  revoked_at: number | null;
}
export interface WorkOSUser {
  id: string;
  email: string;
  email_verified: true;
  display_name: string;
}
export async function rateLimit(
  db: D1DatabaseSession,
  scope: string,
  limit: number,
  now = nowSeconds(),
): Promise<void> {
  const start = Math.floor(now / 60) * 60;
  const row = await db
    .prepare(
      'INSERT INTO account_auth_rate_limits(scope,window_start,count) VALUES(?,?,1) ON CONFLICT(scope) DO UPDATE SET window_start=excluded.window_start,count=CASE WHEN account_auth_rate_limits.window_start=excluded.window_start THEN account_auth_rate_limits.count+1 ELSE 1 END RETURNING count',
    )
    .bind(scope, start)
    .first<{ count: number }>();
  if (!row || row.count > limit)
    throw new AuthError(429, 'RATE_LIMITED', 'Too many login attempts. Try again in a minute.');
}
export async function startDevice(env: AccountAuthEnv, input: unknown, now = nowSeconds()) {
  const config = authConfig(env),
    db = authDatabase(env),
    value = object(input);
  exact(value, ['public_key', 'client_nonce', 'timestamp', 'client_type', 'device_name', 'signature']);
  if (
    !token(value.public_key) ||
    !token(value.client_nonce) ||
    !Number.isSafeInteger(value.timestamp) ||
    Math.abs(now - Number(value.timestamp)) > 120 ||
    !['browser', 'cli'].includes(String(value.client_type)) ||
    typeof value.device_name !== 'string' ||
    value.device_name.length < 1 ||
    value.device_name.length > 80 ||
    /[\x00-\x1f\x7f]/.test(value.device_name) ||
    typeof value.signature !== 'string'
  )
    throw new AuthError(400, 'INVALID_ARGUMENT', 'Invalid device authorization request.');
  const proof = value as unknown as DeviceStartProof;
  if (
    !(await verifyDeviceProof(
      proof.public_key,
      String(value.signature),
      deviceStartMessage(config.environment, config.apiOrigin, proof),
    ))
  )
    throw new AuthError(401, 'INVALID_PROOF', 'Device key possession proof is invalid.');
  await rateLimit(db, 'device-start:global', DEVICE_STARTS_PER_MINUTE, now);
  await rateLimit(db, `key:${proof.public_key}`, 5, now);
  const id = crypto.randomUUID(),
    polling = randomToken(),
    userCode = randomToken().slice(0, 8).toUpperCase(),
    expiresAt = now + DEVICE_LIFETIME;
  // Count and insert in one D1 write. Expiry releases capacity before diagnostic cleanup.
  const admission = await db
    .prepare(
      `INSERT INTO account_auth_devices(id,public_key,polling_hash,client_nonce,client_type,device_name,user_code,status,created_at,expires_at)
       SELECT ?,?,?,?,?,?,?,'pending',?,?
       WHERE (SELECT count(*) FROM (SELECT 1 FROM account_auth_devices WHERE status='pending' AND expires_at>? LIMIT ?)) < ?
       ON CONFLICT(client_nonce) DO NOTHING RETURNING id`,
    )
    .bind(
      id,
      proof.public_key,
      await sha256(polling),
      proof.client_nonce,
      proof.client_type,
      proof.device_name,
      `${userCode.slice(0, 4)}-${userCode.slice(4)}`,
      now,
      expiresAt,
      now,
      MAX_PENDING_DEVICES,
      MAX_PENDING_DEVICES,
    )
    .first();
  if (!admission) {
    const prior = await db
      .prepare('SELECT 1 FROM account_auth_devices WHERE client_nonce=?')
      .bind(proof.client_nonce)
      .first();
    if (prior)
      throw new AuthError(
        409,
        'DEVICE_REPLAY',
        'This device request has already been used. Start a new authorization.',
      );
    throw new AuthError(429, 'RATE_LIMITED', 'Device authorization capacity reached. Please retry later.');
  }
  return {
    device_id: id,
    polling_token: polling,
    verification_uri: `${config.apiOrigin}/api/auth/device/${id}`,
    user_code: `${userCode.slice(0, 4)}-${userCode.slice(4)}`,
    expires_at: expiresAt,
    interval: POLL_INTERVAL,
  };
}
export async function getDevice(db: D1DatabaseSession, id: string, now = nowSeconds()): Promise<DeviceRow> {
  if (!deviceId(id)) throw new AuthError(404, 'DEVICE_NOT_FOUND', 'Device authorization was not found.');
  const row = await db.prepare('SELECT * FROM account_auth_devices WHERE id=?').bind(id).first<DeviceRow>();
  if (!row) throw new AuthError(404, 'DEVICE_NOT_FOUND', 'Device authorization was not found.');
  if (row.expires_at <= now)
    throw new AuthError(410, 'DEVICE_EXPIRED', 'Device authorization expired. Start again on your device.');
  return row;
}
export async function pollDevice(env: AccountAuthEnv, input: unknown, now = nowSeconds()) {
  const config = authConfig(env),
    db = authDatabase(env),
    value = object(input);
  exact(value, ['device_id', 'polling_token', 'signature']);
  if (!deviceId(value.device_id) || !token(value.polling_token) || typeof value.signature !== 'string')
    throw new AuthError(400, 'INVALID_ARGUMENT', 'Invalid polling request.');
  const row = await getDevice(db, value.device_id, now);
  if (
    row.polling_hash !== (await sha256(value.polling_token)) ||
    !(await verifyDeviceProof(
      row.public_key,
      value.signature,
      devicePollMessage(config.environment, config.apiOrigin, row.id, value.polling_token),
    ))
  )
    throw new AuthError(401, 'INVALID_PROOF', 'Device polling proof is invalid.');
  if (row.status === 'denied') throw new AuthError(403, 'DEVICE_DENIED', 'Device authorization was declined.');
  if (row.status === 'approved') {
    const key = await db
      .prepare(
        "SELECT 1 FROM account_keys k JOIN accounts a ON a.id=k.account_id WHERE k.id=? AND k.account_id=? AND k.public_key=? AND k.status='active' AND a.status='active'",
      )
      .bind(row.key_id, row.account_id, row.public_key)
      .first();
    if (!key)
      throw new AuthError(
        403,
        'KEY_REVOKED',
        'This device key has been revoked. Generate a new device key to sign in.',
      );
    return {
      status: 'approved' as const,
      account_id: row.account_id!,
      key_id: row.key_id!,
      public_key: row.public_key,
      environment: config.environment,
    };
  }
  const updated = await db
    .prepare(
      "UPDATE account_auth_devices SET last_poll_at=? WHERE id=? AND status='pending' AND (last_poll_at IS NULL OR last_poll_at<=?) RETURNING id",
    )
    .bind(now, row.id, now - POLL_INTERVAL)
    .first();
  if (!updated) throw new AuthError(429, 'SLOW_DOWN', 'Wait five seconds before polling again.');
  return { status: 'pending' as const, interval: POLL_INTERVAL };
}
export async function beginOAuth(env: AccountAuthEnv, id: string, now = nowSeconds()) {
  const config = authConfig(env),
    db = authDatabase(env),
    device = await getDevice(db, id, now);
  if (device.status !== 'pending')
    throw new AuthError(409, 'DEVICE_FINISHED', 'This authorization has already finished.');
  await rateLimit(db, `oauth:${id}`, 6, now);
  const state = randomToken(),
    browser = randomToken(),
    verifier = randomToken();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))));
  await db
    .prepare(
      'INSERT INTO account_auth_states(state_hash,browser_hash,device_id,code_verifier,expires_at) VALUES(?,?,?,?,?)',
    )
    .bind(
      await sha256(state),
      await sha256(browser),
      device.id,
      verifier,
      Math.min(now + DEVICE_LIFETIME, device.expires_at),
    )
    .run();
  const url = new URL('https://api.workos.com/user_management/authorize');
  for (const [key, value] of Object.entries({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    provider: 'authkit',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    max_age: '0',
  }))
    url.searchParams.set(key, value);
  return { url: url.href, browser };
}
async function boundedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader)
    throw new AuthError(502, 'AUTH_PROVIDER_UNAVAILABLE', 'The authentication provider returned an empty response.');
  let size = 0,
    text = '';
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > 65_536)
        throw new AuthError(
          502,
          'AUTH_PROVIDER_UNAVAILABLE',
          'The authentication provider returned an invalid response.',
        );
      text += decoder.decode(next.value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    await reader.cancel();
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new AuthError(502, 'AUTH_PROVIDER_UNAVAILABLE', 'The authentication provider returned an invalid response.');
  }
}
export async function exchangeWorkOSCode(
  config: AuthConfig,
  code: string,
  verifier: string,
  transport: typeof fetch = fetch,
): Promise<WorkOSUser> {
  let response: Response;
  try {
    response = await transport('https://api.workos.com/user_management/authenticate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: config.clientId,
        client_secret: config.apiKey,
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
      }),
      // Workers support manual redirects; rejecting non-2xx below keeps the
      // authorization code and client secret on the pinned WorkOS endpoint.
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AuthError(
      502,
      'AUTH_PROVIDER_UNAVAILABLE',
      'The authentication provider is unavailable. Start a new login.',
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new AuthError(401, 'AUTH_PROVIDER_REJECTED', 'The authentication provider rejected this login. Start again.');
  }
  const result = object(await boundedJson(response)),
    user = object(result.user);
  if (
    typeof user.id !== 'string' ||
    !/^user_[A-Za-z0-9]{8,128}$/.test(user.id) ||
    typeof user.email !== 'string' ||
    user.email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email) ||
    user.email_verified !== true
  )
    throw new AuthError(403, 'EMAIL_UNVERIFIED', 'Verify your email address with WorkOS before authorizing a device.');
  if (result.impersonator)
    throw new AuthError(403, 'IMPERSONATION_FORBIDDEN', 'Impersonated sessions cannot authorize signing keys.');
  return {
    id: user.id,
    email: user.email.trim().toLowerCase(),
    email_verified: true,
    display_name: [user.first_name, user.last_name]
      .filter((x) => typeof x === 'string')
      .join(' ')
      .slice(0, 160),
  };
}
export async function finishOAuth(
  env: AccountAuthEnv,
  state: string,
  browser: string,
  code: string,
  transport: typeof fetch = fetch,
  now = nowSeconds(),
) {
  const config = authConfig(env),
    db = authDatabase(env);
  if (!token(state) || !token(browser) || !code || code.length > 2048 || /[\x00-\x20]/.test(code))
    throw new AuthError(401, 'OAUTH_STATE_INVALID', 'Login state is invalid. Start again.');
  const consumed = await db
    .prepare(
      'UPDATE account_auth_states SET consumed_at=? WHERE state_hash=? AND browser_hash=? AND consumed_at IS NULL AND expires_at>? RETURNING device_id,code_verifier',
    )
    .bind(now, await sha256(state), await sha256(browser), now)
    .first<{ device_id: string; code_verifier: string }>();
  if (!consumed)
    throw new AuthError(401, 'OAUTH_STATE_INVALID', 'Login state expired or was already used. Start again.');
  const device = await getDevice(db, consumed.device_id, now);
  if (device.status !== 'pending')
    throw new AuthError(409, 'DEVICE_FINISHED', 'This authorization has already finished.');
  const user = await exchangeWorkOSCode(config, code, consumed.code_verifier, transport),
    session = randomToken();
  await db
    .prepare(
      'INSERT INTO account_auth_sessions(token_hash,device_id,workos_user_id,email,display_name,created_at,expires_at) VALUES(?,?,?,?,?,?,?)',
    )
    .bind(
      await sha256(session),
      device.id,
      user.id,
      user.email,
      user.display_name,
      now,
      Math.min(now + DEVICE_LIFETIME, device.expires_at),
    )
    .run();
  return { session, deviceId: device.id };
}
export async function readEnrollmentSession(
  db: D1DatabaseSession,
  session: string,
  now = nowSeconds(),
): Promise<EnrollmentSession> {
  if (!token(session)) throw new AuthError(401, 'SESSION_REQUIRED', 'Sign in to authorize this device.');
  const row = await db
    .prepare('SELECT * FROM account_auth_sessions WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?')
    .bind(await sha256(session), now)
    .first<EnrollmentSession>();
  if (!row) throw new AuthError(401, 'SESSION_EXPIRED', 'Your authorization session expired. Sign in again.');
  return row;
}
export async function csrfToken(session: string): Promise<string> {
  return sha256(`permahub-enrollment-csrf-v1\n${session}`);
}
export async function approveDevice(env: AccountAuthEnv, sessionToken: string, input: unknown, now = nowSeconds()) {
  const db = authDatabase(env),
    session = await readEnrollmentSession(db, sessionToken, now),
    value = object(input);
  exact(value, ['device_id', 'public_key', 'user_code', 'csrf_token', 'decision']);
  if (value.csrf_token !== (await csrfToken(sessionToken)) || value.device_id !== session.device_id)
    throw new AuthError(403, 'CSRF_INVALID', 'Authorization request does not match this browser session.');
  const device = await getDevice(db, session.device_id, now);
  if (
    device.public_key !== value.public_key ||
    device.user_code !== value.user_code ||
    !['approve', 'deny'].includes(String(value.decision))
  )
    throw new AuthError(403, 'DEVICE_MISMATCH', 'Device confirmation does not match the pending key.');
  if (device.status !== 'pending')
    throw new AuthError(409, 'DEVICE_FINISHED', 'This authorization has already finished.');
  if (value.decision === 'deny') {
    await db
      .prepare("UPDATE account_auth_devices SET status='denied' WHERE id=? AND status='pending'")
      .bind(device.id)
      .run();
    return { status: 'denied' as const, client_type: device.client_type };
  }
  const profile = await db
    .prepare('SELECT account_id FROM account_profiles WHERE workos_user_id=?')
    .bind(session.workos_user_id)
    .first<{ account_id: string }>();
  const key = await db
    .prepare('SELECT id,account_id,status FROM account_keys WHERE public_key=?')
    .bind(device.public_key)
    .first<{ id: string; account_id: string; status: string }>();
  if (key?.status === 'revoked')
    throw new AuthError(403, 'KEY_REVOKED', 'This key was revoked. Generate a new device key.');
  if (profile && key && profile.account_id !== key.account_id)
    throw new AuthError(
      409,
      'ACCOUNT_LINK_CONFLICT',
      'This key and WorkOS identity belong to different accounts. Accounts cannot be merged automatically.',
    );
  const accountId = profile?.account_id ?? key?.account_id ?? `acct_${crypto.randomUUID()}`,
    keyId = key?.id ?? `key_${device.public_key}`,
    fresh = !profile && !key;
  const other = await db
    .prepare('SELECT workos_user_id FROM account_profiles WHERE account_id=?')
    .bind(accountId)
    .first<{ workos_user_id: string }>();
  if (other && other.workos_user_id !== session.workos_user_id)
    throw new AuthError(409, 'ACCOUNT_LINK_CONFLICT', 'This key is already linked to a different WorkOS identity.');
  const batch: D1PreparedStatement[] = [
    db
      .prepare(
        "INSERT INTO account_auth_guards(id,allowed) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM account_auth_devices d JOIN account_auth_sessions s ON s.device_id=d.id WHERE d.id=? AND d.status='pending' AND d.expires_at>? AND s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>?) THEN 1 ELSE 0 END",
      )
      .bind(crypto.randomUUID(), device.id, now, session.token_hash, now),
  ];
  if (fresh) {
    batch.push(
      db.prepare("INSERT INTO accounts(id,status,auth_version,created_at) VALUES(?,'active',1,?)").bind(accountId, now),
    );
    batch.push(
      db
        .prepare(
          "INSERT INTO workspaces(id,account_id,name,status,version,created_at) VALUES(?,?,'Personal','active',1,?)",
        )
        .bind(crypto.randomUUID(), accountId, now),
    );
    batch.push(
      db
        .prepare('INSERT INTO legacy_owners(owner,account_id,authority_version) VALUES(?,?,2)')
        .bind(`ed25519:${device.public_key}`, accountId),
    );
  } else {
    batch.push(
      db
        .prepare(
          "INSERT INTO account_auth_guards(id,allowed) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM accounts WHERE id=? AND status='active') THEN 1 ELSE 0 END",
        )
        .bind(crypto.randomUUID(), accountId),
    );
    if (!key) batch.push(db.prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=?').bind(accountId));
  }
  batch.push(
    db
      .prepare(
        'INSERT INTO account_profiles(account_id,workos_user_id,email,email_verified,display_name,updated_at) VALUES(?,?,?,1,?,?) ON CONFLICT(workos_user_id) DO UPDATE SET email=excluded.email,email_verified=1,display_name=excluded.display_name,updated_at=excluded.updated_at WHERE account_profiles.account_id=excluded.account_id',
      )
      .bind(accountId, session.workos_user_id, session.email, session.display_name, now),
  );
  // Another enrollment can claim the WorkOS identity after our reads. A
  // mismatched UPSERT does nothing; reject it in this batch to roll back all writes.
  batch.push(
    db
      .prepare(
        'INSERT INTO account_auth_guards(id,allowed) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM account_profiles WHERE account_id=? AND workos_user_id=?) THEN 1 ELSE 0 END',
      )
      .bind(crypto.randomUUID(), accountId, session.workos_user_id),
  );
  if (!key)
    batch.push(
      db
        .prepare(
          "INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','active',?)",
        )
        .bind(keyId, accountId, device.public_key, now),
    );
  else
    batch.push(
      db
        .prepare(
          "INSERT INTO account_auth_guards(id,allowed) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM account_keys WHERE id=? AND account_id=? AND status='active') THEN 1 ELSE 0 END",
        )
        .bind(crypto.randomUUID(), keyId, accountId),
    );
  batch.push(
    db
      .prepare(
        "UPDATE account_auth_devices SET status='approved',account_id=?,key_id=?,approved_at=? WHERE id=? AND status='pending'",
      )
      .bind(accountId, keyId, now, device.id),
  );
  batch.push(
    db
      .prepare(
        'INSERT INTO account_auth_events(id,account_id,workos_user_id,key_id,event_type,created_at) VALUES(?,?,?,?,?,?)',
      )
      .bind(
        crypto.randomUUID(),
        accountId,
        session.workos_user_id,
        keyId,
        key ? 'device.authorized' : 'device.enrolled',
        now,
      ),
  );
  try {
    await db.batch(batch);
  } catch {
    throw new AuthError(
      409,
      'ACCOUNT_LINK_CONFLICT',
      'Authorization changed while this request was pending. Start a new login; existing accounts and keys were preserved.',
    );
  }
  return {
    status: 'approved' as const,
    client_type: device.client_type,
    account_id: accountId,
    key_id: keyId,
    public_key: device.public_key,
    environment: authConfig(env).environment,
  };
}
export async function cleanupAccountAuth(db: D1DatabaseSession, now = nowSeconds()): Promise<void> {
  // Keep a day of completed requests for diagnostics; no private keys/provider tokens are stored.
  const before = now - 86_400;
  await db.batch([
    db.prepare('DELETE FROM account_auth_states WHERE expires_at<?').bind(before),
    db.prepare('DELETE FROM account_auth_sessions WHERE expires_at<?').bind(before),
    db
      .prepare(
        'DELETE FROM account_auth_devices WHERE expires_at<? AND NOT EXISTS(SELECT 1 FROM account_auth_states WHERE device_id=account_auth_devices.id) AND NOT EXISTS(SELECT 1 FROM account_auth_sessions WHERE device_id=account_auth_devices.id)',
      )
      .bind(before),
    db.prepare('DELETE FROM account_auth_rate_limits WHERE window_start<?').bind(before),
    db.prepare('DELETE FROM account_auth_guards'),
  ]);
}
export function isAuthError(error: unknown): error is AuthError {
  return error instanceof AuthError;
}
export function translateAuthError(error: unknown): AuthError {
  if (error instanceof AuthError) return error;
  if (error instanceof ControlError) return new AuthError(error.status, error.code, error.message);
  return new AuthError(500, 'INTERNAL_ERROR', 'Account authorization failed. Start a new login.');
}
