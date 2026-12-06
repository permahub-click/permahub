import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { privateKey, fromBase64, hex, type KeyFile } from '@permahub/shared';
import { signV2Envelope } from '@permahub/shared/contracts/v2';
import { Hono } from 'hono';
import { v2Router } from '../src/modules/control-plane/router';
import type { Env } from '../src/core';

const bindings = env as unknown as Env & { CONTROL_DB: D1Database };
const runtime = { ...bindings, CONTROL_ENVIRONMENT: 'local' as const } as Env;
const app = new Hono().route('/api/v2', v2Router);
async function key(seed: string): Promise<KeyFile> {
  const private_key = seed.repeat(32);
  const jwk = await crypto.subtle.exportKey('jwk', await privateKey(private_key));
  return { version: 1, algorithm: 'ed25519', private_key, public_key: hex(fromBase64(jwk.x!)) };
}
const account = (k: KeyFile) => 'acct_' + k.public_key;
const keyId = (k: KeyFile) => 'key_' + k.public_key;
async function request(k: KeyFile, path: string, action: string, payload: Record<string, unknown>, acct = account(k), id = keyId(k), rt = runtime) {
  const e = await signV2Envelope(k, { path, action, environment: 'local', account_id: acct, key_id: id }, payload);
  return app.request('http://localhost' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(e) }, rt);
}
async function claim(owner: KeyFile) {
  const response = await request(owner, '/api/v2/accounts/claim', 'accounts.claim', {
    idempotency_key: 'claim', expected_version: 0, legacy_owner: 'ed25519:' + owner.public_key, workspace_name: 'Main',
  });
  expect(response.status, await response.clone().text()).toBe(201);
}
async function configure(owner: KeyFile, recovery: KeyFile) {
  const acct = account(owner), path = '/api/v2/accounts/' + acct + '/recovery/configure';
  const response = await request(owner, path, 'accounts.recovery.configure', { recovery_public_key: recovery.public_key, expected_version: 1 });
  expect(response.status, await response.clone().text()).toBe(201);
}
async function beginRecovery(owner: KeyFile, recovery: KeyFile) {
  const acct = account(owner), path = '/api/v2/accounts/' + acct + '/recovery/request';
  const response = await request(recovery, path, 'accounts.recovery.request', { expected_version: 1 }, acct, keyId(recovery));
  expect(response.status, await response.clone().text()).toBe(202);
  return response.json() as Promise<{ resource_id: string }>;
}
async function countAudit(acct: string) {
  return (await bindings.CONTROL_DB.prepare('SELECT count(*) AS count FROM audit_events WHERE account_id=?').bind(acct).first<{ count: number }>())!.count;
}

describe('recovery API on D1', () => {
  it('enrolls, requests, and lets the owner veto atomically', async () => {
    const owner = await key('31'), recovery = await key('32'), acct = account(owner);
    await claim(owner); await configure(owner, recovery);
    const pending = await beginRecovery(owner, recovery);
    const row = await bindings.CONTROL_DB.prepare('SELECT state,expires_at FROM recovery_requests WHERE id=?').bind(pending.resource_id).first<{ state: string; expires_at: string }>();
    expect(row?.state).toBe('pending'); expect(Date.parse(row!.expires_at) - Date.now()).toBeGreaterThan(13 * 86400_000);
    const before = await countAudit(acct), path = '/api/v2/accounts/' + acct + '/recovery/cancel';
    const cancelled = await request(owner, path, 'accounts.recovery.cancel', { expected_version: 1 });
    expect(cancelled.status, await cancelled.clone().text()).toBe(201);
    expect(await bindings.CONTROL_DB.prepare('SELECT state FROM recovery_requests WHERE id=?').bind(pending.resource_id).first()).toMatchObject({ state: 'cancelled' });
    expect(await countAudit(acct)).toBe(before + 1);
    expect((await request(owner, path, 'accounts.recovery.cancel', { expected_version: 1 })).status).toBe(404);
    expect(await countAudit(acct)).toBe(before + 1);
  });

  it('finalizes after the time-lock and rotates the owner key', async () => {
    const owner = await key('33'), recovery = await key('34'), acct = account(owner);
    await claim(owner); await configure(owner, recovery);
    const pending = await beginRecovery(owner, recovery), before = await countAudit(acct);
    expect((await request(recovery, '/api/v2/accounts/' + acct + '/recovery/finalize', 'accounts.recovery.finalize', { expected_version: 1 }, acct, keyId(recovery))).status).toBe(409);
    expect(await countAudit(acct)).toBe(before);
    await bindings.CONTROL_DB.prepare("UPDATE recovery_requests SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").bind(pending.resource_id).run();
    const finalized = await request(recovery, '/api/v2/accounts/' + acct + '/recovery/finalize', 'accounts.recovery.finalize', { expected_version: 1 }, acct, keyId(recovery));
    expect(finalized.status, await finalized.clone().text()).toBe(201);
    expect(await bindings.CONTROL_DB.prepare('SELECT auth_version FROM accounts WHERE id=?').bind(acct).first()).toMatchObject({ auth_version: 2 });
    expect(await bindings.CONTROL_DB.prepare('SELECT status FROM account_keys WHERE id=?').bind(keyId(recovery)).first()).toMatchObject({ status: 'active' });
    expect(await bindings.CONTROL_DB.prepare('SELECT status FROM account_keys WHERE id=?').bind(keyId(owner)).first()).toMatchObject({ status: 'revoked' });
    expect(await bindings.CONTROL_DB.prepare('SELECT 1 FROM recovery_policies WHERE account_id=?').bind(acct).first()).toBeNull();
    expect(await countAudit(acct)).toBe(before + 1);
  });

  it('gates flagged accounts on admin review and rejects cross-account recovery', async () => {
    const owner = await key('35'), recovery = await key('36'), other = await key('37'), admin = await key('38'), acct = account(owner);
    await claim(owner); await claim(other); await configure(owner, recovery);
    await bindings.CONTROL_DB.prepare('INSERT INTO recovery_admin_flags(account_id,flagged_by,reason,flagged_at) VALUES(?,?,?,?)')
      .bind(acct, 'test-admin', 'high value fixture', new Date().toISOString()).run();
    const pending = await beginRecovery(owner, recovery);
    expect(await bindings.CONTROL_DB.prepare('SELECT admin_review_required FROM recovery_requests WHERE id=?').bind(pending.resource_id).first()).toMatchObject({ admin_review_required: 1 });
    const cross = await request(recovery, '/api/v2/accounts/' + account(other) + '/recovery/request', 'accounts.recovery.request', { expected_version: 1 }, account(other), keyId(recovery));
    expect(cross.status).toBe(401);
    const reviewPath = '/api/v2/accounts/' + acct + '/recovery/admin-review';
    const reviewed = await request(admin, reviewPath, 'accounts.recovery.admin_review', { request_id: pending.resource_id, approved: true, expected_version: 1 }, acct, keyId(admin), { ...runtime, RECOVERY_ADMIN_PUBLIC_KEY: admin.public_key });
    expect(reviewed.status, await reviewed.clone().text()).toBe(201);
    expect(await bindings.CONTROL_DB.prepare('SELECT admin_reviewed_by FROM recovery_requests WHERE id=?').bind(pending.resource_id).first()).toMatchObject({ admin_reviewed_by: admin.public_key });
    await bindings.CONTROL_DB.prepare("UPDATE recovery_requests SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").bind(pending.resource_id).run();
    const finalized = await request(recovery, '/api/v2/accounts/' + acct + '/recovery/finalize', 'accounts.recovery.finalize', { expected_version: 1 }, acct, keyId(recovery));
    expect(finalized.status, await finalized.clone().text()).toBe(201);
  });
});
