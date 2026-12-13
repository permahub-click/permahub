import { MAX_PENDING_DEVICES, DEVICE_STARTS_PER_MINUTE, cleanupAccountAuth } from '../src/modules/account-auth/service';
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { bytes, encoder, fromBase64, hex, privateKey, type KeyFile } from '@permahub/shared';
import { createAccountAuthRouter } from '../src/modules/account-auth';
import { approveDevice, authDatabase, beginOAuth, csrfToken, finishOAuth, getDevice, pollDevice, startDevice, type AccountAuthEnv, type WorkOSUser } from '../src/modules/account-auth/service';
import { devicePollMessage, deviceStartMessage } from '../src/modules/account-auth/protocol';

const runtime = { ...env, CONTROL_ENVIRONMENT: 'local', WORKOS_CLIENT_ID: 'client_fixture', WORKOS_API_KEY: 'sk_fixture_never_log', WORKOS_REDIRECT_URI: 'https://api.permahub.click/api/auth/callback', AUTH_WEB_ORIGIN: 'https://dashboard.permahub.click' } as unknown as AccountAuthEnv;
const origin = 'https://api.permahub.click';
const user = (id = 'user_fixture0001', email = 'Member@Example.com') => ({ id, email, email_verified: true, first_name: 'Test', last_name: 'Member' });
async function key(seed = 'a1'): Promise<KeyFile> { const seedHex = seed.repeat(32), jwk = await crypto.subtle.exportKey('jwk', await privateKey(seedHex)); return { version: 1, algorithm: 'ed25519', private_key: seedHex, public_key: hex(fromBase64(jwk.x!)) }; }
async function sign(k: KeyFile, message: string) { return hex(new Uint8Array(await crypto.subtle.sign('Ed25519', await privateKey(k.private_key), bytes(encoder.encode(message))))); }
async function start(k: KeyFile, now = Math.floor(Date.now() / 1000)) {
  const value = { public_key: k.public_key, client_nonce: hex(crypto.getRandomValues(new Uint8Array(32))), timestamp: now, client_type: 'browser' as const, device_name: 'Local browser' };
  const payload = { ...value, signature: await sign(k, deviceStartMessage('local', origin, value)) };
  return { device: await startDevice(runtime, payload, now), payload };
}
function provider(value: unknown = user(), observe?: (request: Record<string, unknown>) => void): typeof fetch {
  return (async (url: RequestInfo | URL, options?: RequestInit) => {
    expect(String(url)).toBe('https://api.workos.com/user_management/authenticate'); expect(options!.redirect).toBe('manual');
    const payload = JSON.parse(String(options!.body)); observe?.(payload);
    expect(payload).toMatchObject({ client_id: 'client_fixture', client_secret: 'sk_fixture_never_log', grant_type: 'authorization_code' });
    expect(payload.code_verifier).toMatch(/^[a-f0-9]{64}$/);
    return Response.json({ user: value, access_token: 'provider_token_not_persisted', refresh_token: 'provider_refresh_not_persisted' });
  }) as typeof fetch;
}
async function login(id: string, workos = user(), now = Math.floor(Date.now() / 1000)) {
  const oauth = await beginOAuth(runtime, id, now), url = new URL(oauth.url);
  expect(url.searchParams.get('provider')).toBe('authkit'); expect(url.searchParams.get('code_challenge_method')).toBe('S256'); expect(url.searchParams.get('max_age')).toBe('0');
  return finishOAuth(runtime, url.searchParams.get('state')!, oauth.browser, 'provider-code', provider(workos), now);
}
async function approve(k: KeyFile, device: Awaited<ReturnType<typeof start>>['device'], workos = user(), now = Math.floor(Date.now() / 1000)) {
  const session = await login(device.device_id, workos, now);
  const input = { device_id: device.device_id, public_key: k.public_key, user_code: device.user_code, csrf_token: await csrfToken(session.session), decision: 'approve' };
  return { result: await approveDevice(runtime, session.session, input, now), session: session.session, input };
}
async function poll(k: KeyFile, device: Awaited<ReturnType<typeof start>>['device'], now = Math.floor(Date.now() / 1000)) {
  return pollDevice(runtime, { device_id: device.device_id, polling_token: device.polling_token, signature: await sign(k, devicePollMessage('local', origin, device.device_id, device.polling_token)) }, now);
}
async function legacyAccount(k: KeyFile, accountId: string) {
  const db = authDatabase(runtime);
  await db.batch([
    db.prepare("INSERT INTO accounts(id,status,auth_version,created_at) VALUES(?,'active',1,1)").bind(accountId),
    db.prepare("INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','active',1)").bind(`key_${k.public_key}`, accountId, k.public_key),
  ]);
}
function enrollmentRaceRuntime(): AccountAuthEnv {
  let arrivals = 0, release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  const database = runtime.CONTROL_DB!;
  return { ...runtime, CONTROL_DB: new Proxy(database, { get(target, property) {
    if (property === 'withSession') return (...args: Parameters<D1Database['withSession']>) => {
      const session = target.withSession(...args);
      return {
        prepare: session.prepare.bind(session),
        getBookmark: session.getBookmark.bind(session),
        batch: async (statements: D1PreparedStatement[]) => {
          // Both approvals finish their account/key reads before real D1 commits either batch.
          if (++arrivals === 2) release();
          await ready;
          return session.batch(statements);
        },
      } as D1DatabaseSession;
    };
    const value = Reflect.get(target, property, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } }) };
}
async function pendingApproval(k: KeyFile) {
  const { device } = await start(k), session = await login(device.device_id);
  return { key: k, device, session: session.session, input: {
    device_id: device.device_id, public_key: k.public_key, user_code: device.user_code,
    csrf_token: await csrfToken(session.session), decision: 'approve',
  } };
}
describe('WorkOS account identity and device enrollment', () => {
  it('requires explicit consent and enrolls local keys into one stable WorkOS account', async () => {
    const k = await key(), { device } = await start(k);
    expect(await poll(k, device)).toMatchObject({ status: 'pending', interval: 5 });
    const { result, session, input } = await approve(k, device);
    expect(result).toMatchObject({ status: 'approved', key_id: `key_${k.public_key}`, public_key: k.public_key, environment: 'local' });
    expect(await poll(k, device)).toMatchObject({ status: 'approved', public_key: k.public_key, account_id: result.status === 'approved' && result.account_id });
    expect(await poll(k, device)).toMatchObject({ status: 'approved', account_id: result.status === 'approved' && result.account_id });
    await expect(approveDevice(runtime, session, input)).rejects.toMatchObject({ code: 'DEVICE_FINISHED' });
    const k2 = await key('a2'), second = (await start(k2)).device, approved2 = await approve(k2, second);
    expect(approved2.result.status === 'approved' && approved2.result.account_id).toBe(result.status === 'approved' && result.account_id);
    const db = authDatabase(runtime);
    expect(await db.prepare('SELECT email,email_verified,workos_user_id FROM account_profiles').first()).toMatchObject({ email: 'member@example.com', email_verified: 1, workos_user_id: 'user_fixture0001' });
    expect((await db.prepare('SELECT count(*) AS n FROM accounts').first<{ n: number }>())!.n).toBe(1);
    expect((await db.prepare('SELECT count(*) AS n FROM account_keys').first<{ n: number }>())!.n).toBe(2);
    expect((await db.prepare('SELECT count(*) AS n FROM workspaces').first<{ n: number }>())!.n).toBe(1);
    expect((await db.prepare('SELECT count(*) AS n FROM account_auth_events').first<{ n: number }>())!.n).toBe(2);
  });
  it('uses single-use OAuth state, S256 verifier, original browser cookie and exact expiry', async () => {
    const { device } = await start(await key()), oauth = await beginOAuth(runtime, device.device_id), state = new URL(oauth.url).searchParams.get('state')!;
    let exchanges = 0;
    const fetcher = provider(user(), () => { exchanges++; });
    await expect(finishOAuth(runtime, state, '0'.repeat(64), 'code', fetcher)).rejects.toMatchObject({ code: 'OAUTH_STATE_INVALID' });
    expect(exchanges).toBe(0);
    const [first, second] = await Promise.allSettled([finishOAuth(runtime, state, oauth.browser, 'code', fetcher), finishOAuth(runtime, state, oauth.browser, 'code', fetcher)]);
    expect([first, second].filter(x => x.status === 'fulfilled')).toHaveLength(1); expect(exchanges).toBe(1);
    await expect(finishOAuth(runtime, state, oauth.browser, 'code', fetcher)).rejects.toMatchObject({ code: 'OAUTH_STATE_INVALID' });
    const late = await start(await key('a3'), 1_000), flow = await beginOAuth(runtime, late.device.device_id, 1_000);
    await expect(finishOAuth(runtime, new URL(flow.url).searchParams.get('state')!, flow.browser, 'code', fetcher, 1_600)).rejects.toMatchObject({ code: 'OAUTH_STATE_INVALID' });
    await expect(getDevice(authDatabase(runtime), late.device.device_id, 1_600)).rejects.toMatchObject({ code: 'DEVICE_EXPIRED' });
  });
  it('rejects replayed, expired, modified and wrong-key possession proofs', async () => {
    const k = await key(), { device, payload } = await start(k);
    await expect(startDevice(runtime, payload)).rejects.toMatchObject({ code: 'DEVICE_REPLAY' });
    await expect(startDevice(runtime, { ...payload, client_nonce: 'b'.repeat(64) })).rejects.toMatchObject({ code: 'INVALID_PROOF' });
    await expect(startDevice(runtime, payload, payload.timestamp + 121)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(pollDevice(runtime, { device_id: device.device_id, polling_token: device.polling_token, signature: await sign(await key('a4'), devicePollMessage('local', origin, device.device_id, device.polling_token)) })).rejects.toMatchObject({ code: 'INVALID_PROOF' });
    await expect(pollDevice(runtime, { device_id: device.device_id, polling_token: '0'.repeat(64), signature: await sign(k, devicePollMessage('local', origin, device.device_id, '0'.repeat(64))) })).rejects.toMatchObject({ code: 'INVALID_PROOF' });
    expect(await poll(k, device)).toMatchObject({ status: 'pending' });
    await expect(poll(k, device)).rejects.toMatchObject({ code: 'SLOW_DOWN' });
  });
  it('binds CSRF and consent to the original immutable key/device and allows declining', async () => {
    const k = await key(), { device } = await start(k), session = await login(device.device_id);
    const input = { device_id: device.device_id, public_key: k.public_key, user_code: device.user_code, csrf_token: await csrfToken(session.session), decision: 'approve' };
    await expect(approveDevice(runtime, session.session, { ...input, csrf_token: 'forged' })).rejects.toMatchObject({ code: 'CSRF_INVALID' });
    await expect(approveDevice(runtime, session.session, { ...input, public_key: (await key('a5')).public_key })).rejects.toMatchObject({ code: 'DEVICE_MISMATCH' });
    await expect(approveDevice(runtime, session.session, { ...input, device_id: crypto.randomUUID() })).rejects.toMatchObject({ code: 'CSRF_INVALID' });
    await approveDevice(runtime, session.session, { ...input, decision: 'deny' });
    await expect(poll(k, device)).rejects.toMatchObject({ code: 'DEVICE_DENIED' });
    expect(await authDatabase(runtime).prepare('SELECT 1 FROM account_keys').first()).toBeNull();
  });
  it('requires a verified WorkOS user and consumes failed exchange state without persisting tokens', async () => {
    const { device } = await start(await key()), flow = await beginOAuth(runtime, device.device_id), state = new URL(flow.url).searchParams.get('state')!;
    await expect(finishOAuth(runtime, state, flow.browser, 'code', provider({ ...user(), email_verified: false }))).rejects.toMatchObject({ code: 'EMAIL_UNVERIFIED' });
    await expect(finishOAuth(runtime, state, flow.browser, 'code', provider())).rejects.toMatchObject({ code: 'OAUTH_STATE_INVALID' });
    expect(await authDatabase(runtime).prepare('SELECT 1 FROM account_auth_sessions').first()).toBeNull();
  });
  it('links an existing account only with possession, never by email, and rejects conflicting accounts', async () => {
    const old = await key(), other = await key('a6'); await legacyAccount(old, 'legacy-account'); await legacyAccount(other, 'other-account');
    const approved = await approve(old, (await start(old)).device);
    expect(approved.result).toMatchObject({ account_id: 'legacy-account' });
    await expect(approve(other, (await start(other)).device)).rejects.toMatchObject({ code: 'ACCOUNT_LINK_CONFLICT' });
    await expect(approve(old, (await start(old)).device, user('user_fixture0002'))).rejects.toMatchObject({ code: 'ACCOUNT_LINK_CONFLICT' });
    const independent = await key('a7'), own = await approve(independent, (await start(independent)).device, user('user_fixture0003'));
    expect(own.result.status === 'approved' && own.result.account_id).not.toBe('legacy-account');
    expect((await authDatabase(runtime).prepare('SELECT count(*) AS n FROM account_profiles WHERE email=?').bind('member@example.com').first<{ n: number }>())!.n).toBe(2);
  });
  it('rolls back competing first enrollments for the same WorkOS user without orphaning keys', async () => {
    const flows = await Promise.all([key('a8'), key('a9')].map(async value => pendingApproval(await value)));
    const racing = enrollmentRaceRuntime();
    const results = await Promise.allSettled(flows.map(flow => approveDevice(racing, flow.session, flow.input)));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const winnerIndex = results.findIndex(result => result.status === 'fulfilled');
    const winner = flows[winnerIndex]!, loser = flows[1 - winnerIndex]!;
    expect(results[1 - winnerIndex]).toMatchObject({ status: 'rejected', reason: { status: 409, code: 'ACCOUNT_LINK_CONFLICT' } });
    const db = authDatabase(runtime);
    const profile = await db.prepare('SELECT account_id FROM account_profiles WHERE workos_user_id=?').bind('user_fixture0001').first<{ account_id: string }>();
    expect(profile).not.toBeNull();
    for (const table of ['accounts', 'workspaces', 'legacy_owners', 'account_profiles', 'account_keys', 'account_auth_events']) {
      expect(await db.prepare(`SELECT count(*) AS n FROM ${table}`).first(), table).toEqual({ n: 1 });
    }
    expect((await db.prepare('SELECT account_id,public_key FROM account_keys').all()).results).toEqual([{ account_id: profile!.account_id, public_key: winner.key.public_key }]);
    expect(await getDevice(db, loser.device.device_id)).toMatchObject({ status: 'pending', account_id: null, key_id: null });
    expect(await poll(winner.key, winner.device)).toMatchObject({ status: 'approved', account_id: profile!.account_id });
    // A fresh login retries against the winning identity instead of preserving a split account.
    expect((await approve(loser.key, (await start(loser.key)).device)).result).toMatchObject({ status: 'approved', account_id: profile!.account_id });
    expect(await db.prepare('SELECT count(*) AS n FROM accounts').first()).toEqual({ n: 1 });
    expect(await db.prepare('SELECT count(*) AS n FROM workspaces').first()).toEqual({ n: 1 });
    expect(await db.prepare('SELECT count(*) AS n FROM account_keys').first()).toEqual({ n: 2 });
    expect((await db.prepare('SELECT DISTINCT account_id FROM account_keys').all()).results).toEqual([{ account_id: profile!.account_id }]);
  });
  it('does not merge existing accounts racing to claim the same WorkOS user', async () => {
    const first = await key('aa'), second = await key('ab');
    await legacyAccount(first, 'legacy-first'); await legacyAccount(second, 'legacy-second');
    const db = authDatabase(runtime);
    const accountsBefore = (await db.prepare('SELECT * FROM accounts ORDER BY id').all()).results;
    const keysBefore = (await db.prepare('SELECT * FROM account_keys ORDER BY id').all()).results;
    const flows = await Promise.all([first, second].map(pendingApproval)), racing = enrollmentRaceRuntime();
    const results = await Promise.allSettled(flows.map(flow => approveDevice(racing, flow.session, flow.input)));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const winnerIndex = results.findIndex(result => result.status === 'fulfilled');
    const winner = flows[winnerIndex]!, loser = flows[1 - winnerIndex]!;
    expect(results[1 - winnerIndex]).toMatchObject({ status: 'rejected', reason: { status: 409, code: 'ACCOUNT_LINK_CONFLICT' } });
    expect(await db.prepare('SELECT account_id FROM account_profiles WHERE workos_user_id=?').bind('user_fixture0001').first()).toEqual({ account_id: winnerIndex === 0 ? 'legacy-first' : 'legacy-second' });
    expect(await poll(winner.key, winner.device)).toMatchObject({ status: 'approved', account_id: winnerIndex === 0 ? 'legacy-first' : 'legacy-second' });
    expect(await getDevice(db, loser.device.device_id)).toMatchObject({ status: 'pending', account_id: null, key_id: null });
    await expect(approve(loser.key, (await start(loser.key)).device)).rejects.toMatchObject({ status: 409, code: 'ACCOUNT_LINK_CONFLICT' });
    expect((await db.prepare('SELECT * FROM accounts ORDER BY id').all()).results).toEqual(accountsBefore);
    expect((await db.prepare('SELECT * FROM account_keys ORDER BY id').all()).results).toEqual(keysBefore);
    expect(await db.prepare('SELECT count(*) AS n FROM account_profiles').first()).toEqual({ n: 1 });
    expect(await db.prepare('SELECT count(*) AS n FROM account_auth_events').first()).toEqual({ n: 1 });
    expect(await db.prepare('SELECT count(*) AS n FROM workspaces').first()).toEqual({ n: 0 });
    expect(await db.prepare('SELECT count(*) AS n FROM legacy_owners').first()).toEqual({ n: 0 });
  });
  it('rolls back concurrent enrollment, rechecks revoked keys, and preserves the original ownership', async () => {
    const k = await key(), { device } = await start(k), session = await login(device.device_id);
    const input = { device_id: device.device_id, public_key: k.public_key, user_code: device.user_code, csrf_token: await csrfToken(session.session), decision: 'approve' };
    const results = await Promise.allSettled([approveDevice(runtime, session.session, input), approveDevice(runtime, session.session, input)]);
    expect(results.filter(x => x.status === 'fulfilled')).toHaveLength(1);
    const db = authDatabase(runtime); expect((await db.prepare('SELECT count(*) AS n FROM accounts').first<{ n: number }>())!.n).toBe(1);
    await db.prepare("UPDATE account_keys SET status='revoked',revoked_at=1 WHERE public_key=?").bind(k.public_key).run();
    await expect(poll(k, device)).rejects.toMatchObject({ code: 'KEY_REVOKED' });
    await expect(approve(k, (await start(k)).device)).rejects.toMatchObject({ code: 'KEY_REVOKED' });
  });
});
describe('account authorization HTTP boundary', () => {
  it('requires allowlisted Origin, HttpOnly cookies and explicit post-auth consent', async () => {
    const k = await key(), { device } = await start(k), app = new Hono<{ Bindings: AccountAuthEnv }>();
    app.route('/api/auth', createAccountAuthRouter(provider()));
    const request = (path: string, init?: RequestInit) => app.fetch(new Request(origin + '/api/auth' + path, init), runtime);
    expect((await request('/device/start', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://attacker.invalid' }, body: '{}' })).status).toBe(403);
    const initial = await request(`/device/${device.device_id}`); expect(await initial.text()).toContain('Sign in with WorkOS');
    const redirect = await request(`/login?device_id=${device.device_id}`), oauthCookie = redirect.headers.get('Set-Cookie')!;
    expect(oauthCookie).toContain('HttpOnly'); expect(oauthCookie).toContain('Secure'); expect(oauthCookie).toContain('SameSite=Lax'); expect(oauthCookie).toContain('__Host-permahub_oauth=');
    const state = new URL(redirect.headers.get('Location')!).searchParams.get('state')!;
    const noCookie = await request(`/callback?state=${state}&code=provider-code`); expect(noCookie.status).toBe(401);
    const callback = await request(`/callback?state=${state}&code=provider-code`, { headers: { Cookie: oauthCookie.split(';')[0]! } });
    expect(callback.status).toBe(303); expect(callback.headers.get('Location')).toBe(`/api/auth/device/${device.device_id}`);
    expect(await authDatabase(runtime).prepare('SELECT 1 FROM account_keys').first()).toBeNull();
    const cookie = callback.headers.getSetCookie().find(x => x.startsWith('__Host-permahub_session='))!.split(';')[0]!;
    const consent = await request(`/device/${device.device_id}`, { headers: { Cookie: cookie } }); const html = await consent.text(); expect(html).toContain('Authorize this device'); expect(html).toContain(device.user_code);
    expect(consent.headers.get('Referrer-Policy')).toBe('same-origin');
    expect(consent.headers.get('Content-Security-Policy')).toContain("form-action 'self'");
    const csrf = /name="csrf_token" value="([a-f0-9]{64})"/.exec(html)![1]!;
    const payload = { device_id: device.device_id, public_key: k.public_key, user_code: device.user_code, csrf_token: csrf, decision: 'approve' };
    expect((await request('/device/decision', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(payload) })).status).toBe(403);
    const opaqueOrigin = await request('/device/decision', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'null' }, body: JSON.stringify(payload) });
    expect(opaqueOrigin.status).toBe(403); expect(await opaqueOrigin.json()).toMatchObject({ error: { code: 'ORIGIN_FORBIDDEN' } });
    const forgedCsrf = await request('/device/decision', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie, Origin: origin }, body: new URLSearchParams({ ...payload, csrf_token: 'forged' }).toString() });
    expect(forgedCsrf.status).toBe(403); expect(await forgedCsrf.json()).toMatchObject({ error: { code: 'CSRF_INVALID' } });
    expect(await authDatabase(runtime).prepare('SELECT 1 FROM account_keys').first()).toBeNull();
    const confirmed = await request('/device/decision', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie, Origin: origin }, body: new URLSearchParams(payload).toString() });
    expect(confirmed.status).toBe(303); expect(confirmed.headers.get('Location')).toBe('https://dashboard.permahub.click/overview?account_auth=complete');
    expect(await poll(k, device)).toMatchObject({ status: 'approved' });
  });
});

it('admits only one final slot across concurrent device starts, then frees expired capacity before cleanup',async()=>{
 const db=authDatabase(runtime), now=Math.floor(Date.now()/1000);
 await db.prepare(`WITH RECURSIVE fixtures(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM fixtures WHERE n<?)
 INSERT INTO account_auth_devices(id,public_key,polling_hash,client_nonce,client_type,device_name,user_code,status,created_at,expires_at)
 SELECT 'fixture_'||n,'fixture','fixture','nonce_'||n,'cli','fixture','fixture','pending',?,? FROM fixtures`)
 .bind(MAX_PENDING_DEVICES-1,now-599,now+1).run();
 const keys=await Promise.all([key('b1'),key('b2')]);
 const results=await Promise.allSettled(keys.map(k=>start(k,now)));
 expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
 expect(results.find(r=>r.status==='rejected')).toMatchObject({reason:{status:429,code:'RATE_LIMITED'}});
 const total=async()=>await db.prepare('SELECT count(*) FROM account_auth_devices').first('count(*)');
 expect(await total()).toBe(MAX_PENDING_DEVICES);
 await start(await key('b3'),now+1);
 expect(await total()).toBe(MAX_PENDING_DEVICES+1);
 await cleanupAccountAuth(db,now+86402);
 expect(await total()).toBe(2);
});
it('applies the shared device rate window independently of key and releases it on rollover',async()=>{
 const db=authDatabase(runtime), now=1800000000;
 await db.prepare("INSERT INTO account_auth_rate_limits VALUES('device-start:global',?,?)").bind(now,DEVICE_STARTS_PER_MINUTE).run();
 await expect(start(await key('b4'),now)).rejects.toMatchObject({status:429,code:'RATE_LIMITED'});
 expect(await start(await key('b5'),now+60)).toHaveProperty('device');
});
