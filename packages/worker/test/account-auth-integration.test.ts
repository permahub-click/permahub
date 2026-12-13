import { env, createExecutionContext, fetchMock, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bytes, encoder, fromBase64, hex, privateKey, type KeyFile } from '@permahub/shared';
import { signV2Envelope } from '@permahub/shared/contracts/v2';
import worker from '../src/index';
import type { Env } from '../src/core';
import { devicePollMessage, deviceStartMessage } from '../src/modules/account-auth/protocol';

const apiOrigin = 'https://api.permahub.click';
const webOrigin = 'https://dashboard.permahub.click';
const runtime = {
  ...env,
  CONTROL_ENVIRONMENT: 'local',
  WORKOS_CLIENT_ID: 'client_root_fixture',
  WORKOS_API_KEY: 'sk_root_fixture',
  WORKOS_REDIRECT_URI: `${apiOrigin}/api/auth/callback`,
  AUTH_WEB_ORIGIN: webOrigin,
} as Env & { CONTROL_DB: D1Database };

async function request(path: string, init?: RequestInit, bindings: Env = runtime, origin = apiOrigin) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(origin + path, init), bindings, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}
async function key(): Promise<KeyFile> {
  const seed = 'c1'.repeat(32);
  const jwk = await crypto.subtle.exportKey('jwk', await privateKey(seed));
  return { version: 1, algorithm: 'ed25519', private_key: seed, public_key: hex(fromBase64(jwk.x!)) };
}
async function sign(k: KeyFile, message: string) {
  return hex(new Uint8Array(await crypto.subtle.sign('Ed25519', await privateKey(k.private_key), bytes(encoder.encode(message)))));
}
async function startRootDevice(k: KeyFile) {
  const fields = {
    public_key: k.public_key,
    client_nonce: hex(crypto.getRandomValues(new Uint8Array(32))),
    timestamp: Math.floor(Date.now() / 1000),
    client_type: 'browser' as const,
    device_name: 'Root integration browser',
  };
  const response = await request('/api/auth/device/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: webOrigin },
    body: JSON.stringify({ ...fields, signature: await sign(k, deviceStartMessage('local', apiOrigin, fields)) }),
  });
  expect(response.status, await response.clone().text()).toBe(201);
  const device = await response.json() as { device_id: string; user_code: string; polling_token: string; verification_uri: string };
  expect(device.verification_uri).toBe(`${apiOrigin}/api/auth/device/${device.device_id}`);
  return device;
}
function expectNoCredentialedCors(response: Response) {
  expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull();
}
afterEach(() => {
  fetchMock.deactivate();
  vi.restoreAllMocks();
});

describe('root account-auth integration', () => {
  it('mounts unsigned auth before site routing on the configured API host', async () => {
    const origin = 'https://auth.permahub.click';
    const response = await request('/api/auth/config', undefined, {
      ...runtime,
      WORKOS_REDIRECT_URI: `${origin}/api/auth/callback`,
    }, origin);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ configured: true, methods: ['google', 'github', 'email_password'], environment: 'local' });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expectNoCredentialedCors(response);
  });

  it('completes root OAuth enrollment and uses the enrolled key on a signed v2 route', async () => {
    const k = await key();
    const device = await startRootDevice(k);
    const login = await request(`/api/auth/login?device_id=${device.device_id}`);
    expect(login.status).toBe(303);
    const state = new URL(login.headers.get('Location')!).searchParams.get('state')!;
    const oauthCookie = login.headers.get('Set-Cookie')!.split(';')[0]!;
    expect(oauthCookie).toMatch(/^__Host-permahub_oauth=/);
    fetchMock.activate();
    fetchMock.disableNetConnect();
    fetchMock.get('https://api.workos.com').intercept({ path: '/user_management/authenticate', method: 'POST' }).reply(200, JSON.stringify({
      user: { id: 'user_rootfixture01', email: 'root@example.com', email_verified: true, first_name: 'Root', last_name: 'Fixture' },
    }));
    const callback = await request(`/api/auth/callback?state=${state}&code=fixture-code`, { headers: { Cookie: oauthCookie } });
    expect(callback.status, await callback.clone().text()).toBe(303);
    expect(callback.headers.get('Location')).toBe(`/api/auth/device/${device.device_id}`);
    fetchMock.assertNoPendingInterceptors();
    const cookie = callback.headers.getSetCookie().find(value => value.startsWith('__Host-permahub_session='))!.split(';')[0]!;
    const session = await request('/api/auth/session', { headers: { Cookie: cookie, Origin: webOrigin } });
    expect(session.status).toBe(200);
    const enrollment = await session.json() as { csrf_token: string; device_id: string };
    expect(enrollment.device_id).toBe(device.device_id);
    const decision = await request('/api/auth/device/decision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Cookie: cookie, Origin: apiOrigin },
      body: JSON.stringify({ device_id: device.device_id, public_key: k.public_key, user_code: device.user_code, csrf_token: enrollment.csrf_token, decision: 'approve' }),
    });
    expect(decision.status, await decision.clone().text()).toBe(200);
    const approved = await decision.json() as { account_id: string; key_id: string };
    const poll = await request('/api/auth/device/poll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: device.device_id, polling_token: device.polling_token, signature: await sign(k, devicePollMessage('local', apiOrigin, device.device_id, device.polling_token)) }),
    });
    expect(await poll.json()).toMatchObject({ status: 'approved', account_id: approved.account_id, key_id: approved.key_id, public_key: k.public_key });
    const envelope = await signV2Envelope(k, {
      path: '/api/v2/workspaces/query', action: 'workspaces.query', environment: 'local', account_id: approved.account_id, key_id: approved.key_id,
    }, {});
    const workspaces = await request(envelope.path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: webOrigin }, body: JSON.stringify(envelope),
    });
    expect(workspaces.status, await workspaces.clone().text()).toBe(200);
    expect(await workspaces.json()).toMatchObject({ items: [expect.objectContaining({ status: 'active' })], next_cursor: null });
    expect(workspaces.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(workspaces.headers.get('Access-Control-Allow-Credentials')).toBeNull();
  });

  it('rejects provider redirects without following them or creating an enrollment session', async () => {
    const device = await startRootDevice(await key());
    const login = await request(`/api/auth/login?device_id=${device.device_id}`);
    const state = new URL(login.headers.get('Location')!).searchParams.get('state')!;
    const cookie = login.headers.get('Set-Cookie')!.split(';')[0]!;
    fetchMock.activate();
    fetchMock.disableNetConnect();
    fetchMock.get('https://api.workos.com').intercept({ path: '/user_management/authenticate', method: 'POST' }).reply(302, '', {
      headers: { Location: 'https://attacker.invalid/capture' },
    });
    const callbackPath = `/api/auth/callback?state=${state}&code=fixture-code`;
    const callback = await request(callbackPath, { headers: { Cookie: cookie } });
    expect(callback.status).toBe(401);
    expect(await callback.json()).toMatchObject({ error: { code: 'AUTH_PROVIDER_REJECTED' } });
    fetchMock.assertNoPendingInterceptors();
    expect(await runtime.CONTROL_DB.prepare('SELECT 1 FROM account_auth_sessions').first()).toBeNull();
    const replay = await request(callbackPath, { headers: { Cookie: cookie } });
    expect(replay.status).toBe(401);
    expect(await replay.json()).toMatchObject({ error: { code: 'OAUTH_STATE_INVALID' } });
  });

  it('reports missing configuration and keeps the auth body limit and error format', async () => {
    const response = await request('/api/auth/config', undefined, { ...runtime, WORKOS_API_KEY: undefined });
    expect(await response.json()).toEqual({ configured: false, methods: [] });
    const oversized = await request('/api/auth/device/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: 'x'.repeat(10_000) }),
    });
    expect(oversized.status).toBe(413);
    expect(await oversized.json()).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE' } });
    expectNoCredentialedCors(oversized);
  });
});

describe('root credentialed CORS boundary', () => {
  it.each([webOrigin, apiOrigin])('accepts exact %s on auth GET and preflight', async (origin) => {
    const response = await request('/api/auth/config', { headers: { Origin: origin } });
    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    expect(response.headers.get('Vary')).toBe('Origin');
    const preflight = await request('/api/auth/device/decision', {
      method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-csrf-token' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    expect(preflight.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type,X-CSRF-Token');
    expect(preflight.headers.get('Cache-Control')).toBe('no-store');
    expect(preflight.headers.get('Vary')).toBe('Origin');
  });

  it.each([
    'https://dashboard.permahub.click.attacker.invalid',
    'https://attacker.dashboard.permahub.click',
    'http://dashboard.permahub.click',
    'https://dashboard.permahub.click:444',
    'https://dashboard.permahub.click/path',
    'https://api.permahub.click.attacker.invalid',
    'https://api.permahub.click:444',
    'null',
  ])('rejects non-allowlisted Origin %s before auth and preflight', async (origin) => {
    for (const method of ['GET', 'OPTIONS']) {
      const response = await request('/api/auth/config', { method, headers: { Origin: origin } });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: 'ORIGIN_FORBIDDEN' } });
      expectNoCredentialedCors(response);
    }
  });

  it.each(['/api/auth', '/api/auth/', '/api/auth/missing'])('reserves auth CORS at %s', async (path) => {
    const response = await request(path, { method: 'OPTIONS', headers: { Origin: 'https://attacker.invalid' } });
    expect(response.status).toBe(403);
    expectNoCredentialedCors(response);
  });

  it('does not grant credentialed CORS without an Origin or valid auth configuration', async () => {
    for (const path of ['/api/auth/config', '/api/auth/session']) expectNoCredentialedCors(await request(path));
    const unconfigured = await request('/api/auth/config', { method: 'OPTIONS', headers: { Origin: webOrigin } }, { ...runtime, WORKOS_API_KEY: undefined });
    expect(unconfigured.status).toBe(503);
    expectNoCredentialedCors(unconfigured);
  });

  it('allows configured local loopback origins with their exact ports', async () => {
    const origin = 'http://127.0.0.1:8787';
    const bindings = { ...runtime, WORKOS_REDIRECT_URI: `${origin}/api/auth/callback`, AUTH_WEB_ORIGIN: 'http://localhost:4321' };
    for (const allowed of [origin, bindings.AUTH_WEB_ORIGIN]) {
      const response = await request('/api/auth/config', { method: 'OPTIONS', headers: { Origin: allowed } }, bindings, origin);
      expect(response.status).toBe(204);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(allowed);
      expect(response.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    }
    const blocked = await request('/api/auth/config', { method: 'OPTIONS', headers: { Origin: 'http://localhost:4322' } }, bindings, origin);
    expect(blocked.status).toBe(403);
    expectNoCredentialedCors(blocked);
  });

  it('keeps public and signed APIs non-credentialed with bookmark preflight support', async () => {
    const response = await request('/', { headers: { Origin: 'https://attacker.invalid' } });
    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    const preflight = await request('/api/v2/workspaces/query', {
      method: 'OPTIONS', headers: { Origin: webOrigin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-d1-bookmark' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(preflight.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type,X-D1-Bookmark');
  });
});

describe('root account-auth maintenance cron', () => {
  it('cleans only temporary auth state older than a day and preserves enrolled identities and audit events', async () => {
    const now = Math.floor(Date.now() / 1000);
    vi.spyOn(Date, 'now').mockReturnValue(now * 1000);
    const cutoff = now - 86_400;
    const db = runtime.CONTROL_DB;
    await db.batch([
      db.prepare("INSERT INTO accounts(id,status,auth_version,created_at) VALUES('cron-account','active',1,?)").bind(now),
      db.prepare("INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES('cron-key','cron-account',?,'owner','active',?)").bind('c2'.repeat(32), now),
      db.prepare("INSERT INTO account_profiles VALUES('cron-account','user_cron_fixture','cron@example.com',1,'Cron fixture',?)").bind(now),
      db.prepare("INSERT INTO account_auth_events VALUES('cron-event','cron-account','user_cron_fixture','cron-key','device.enrolled',?)").bind(now),
    ]);
    for (const [id, expiry] of [['old', cutoff - 1], ['boundary', cutoff], ['active', now + 600]] as const) {
      await db.batch([
        db.prepare("INSERT INTO account_auth_devices(id,public_key,polling_hash,client_nonce,client_type,device_name,user_code,status,created_at,expires_at) VALUES(?,?,?,?,'browser','Cron fixture','CODE','pending',?,?)").bind(id, 'c2'.repeat(32), `poll-${id}`, `nonce-${id}`, expiry - 600, expiry),
        db.prepare('INSERT INTO account_auth_states VALUES(?,?,?,?,?,NULL)').bind(`state-${id}`, `browser-${id}`, id, 'verifier', expiry),
        db.prepare("INSERT INTO account_auth_sessions VALUES(?,?, 'user_cron_fixture','cron@example.com','Cron fixture',?,?,NULL)").bind(`session-${id}`, id, expiry - 600, expiry),
        db.prepare('INSERT INTO account_auth_rate_limits VALUES(?,?,1)').bind(`rate-${id}`, expiry),
      ]);
    }
    await db.prepare("INSERT INTO account_auth_guards VALUES('finished-guard',1)").run();
    const ctx = createExecutionContext();
    worker.scheduled({} as ScheduledController, runtime, ctx);
    await waitOnExecutionContext(ctx);
    for (const table of ['account_auth_devices', 'account_auth_states', 'account_auth_sessions', 'account_auth_rate_limits']) {
      const rows = await db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>();
      expect(rows, table).toEqual({ n: 2 });
    }
    expect(await db.prepare('SELECT id FROM account_auth_devices ORDER BY id').all()).toMatchObject({ results: [{ id: 'active' }, { id: 'boundary' }] });
    expect(await db.prepare('SELECT count(*) AS n FROM account_auth_guards').first()).toEqual({ n: 0 });
    for (const table of ['accounts', 'account_keys', 'account_profiles', 'account_auth_events']) {
      expect(await db.prepare(`SELECT count(*) AS n FROM ${table}`).first(), table).toEqual({ n: 1 });
    }
  });

  it('isolates auth cleanup failures so the other scheduled consumers continue', async () => {
    const failure = new Error('fixture auth cleanup unavailable');
    let renewalScans = 0;
    const statement = {
      bind() { return this; },
      all: async () => ({ results: [] }),
      first: async () => null,
      run: async () => ({ meta: { changes: 0 } }),
    };
    const db = { withSession: () => ({
      prepare(sql: string) { if (sql.includes('product_generations')) renewalScans++; return statement; },
      batch: async () => { throw failure; },
    }) };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ctx = createExecutionContext();
    worker.scheduled({} as ScheduledController, { ...runtime, CONTROL_DB: db, STORAGE_RENEWAL: { network: 'irys-devnet' } } as unknown as Env, ctx);
    await waitOnExecutionContext(ctx);
    expect(errors).toHaveBeenCalledWith({
      event: 'scheduler.consumer', consumer: 'account-auth-cleanup', status: 'failed', alert: true,
    });
    expect(errors.mock.calls.flat()).not.toContain(failure);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(failure.message);
    expect(renewalScans).toBe(1);
  });

  it('skips maintenance when CONTROL_DB is not configured', async () => {
    const ctx = createExecutionContext();
    worker.scheduled({} as ScheduledController, { ...runtime, CONTROL_DB: undefined }, ctx);
    await waitOnExecutionContext(ctx);
  });
});
