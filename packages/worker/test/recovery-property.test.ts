import { env } from 'cloudflare:test';
import fc from 'fast-check';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { fromBase64, hex, privateKey, type KeyFile } from '@permahub/shared';
import { signV2Envelope, type CommandResult, type V2Envelope } from '@permahub/shared/contracts/v2';
import type { Env } from '../src/core';
import { v2Router } from '../src/modules/control-plane/router';

const db = env.CONTROL_DB;
const runtime = { ...env, CONTROL_ENVIRONMENT: 'local' as const } as unknown as Env;
const app = new Hono().route('/api/v2', v2Router);
const keyId = (key: KeyFile) => `key_${key.public_key}`;
async function key(): Promise<KeyFile> {
  const seed = hex(crypto.getRandomValues(new Uint8Array(32)));
  const jwk = await crypto.subtle.exportKey('jwk', await privateKey(seed));
  return { version: 1, algorithm: 'ed25519', private_key: seed, public_key: hex(fromBase64(jwk.x!)) };
}
async function signed(
  key: KeyFile,
  accountId: string,
  suffix: string,
  payload: Record<string, unknown>,
  nonce?: string,
) {
  return signV2Envelope(
    key,
    {
      path: `/api/v2/accounts/${accountId}/recovery/${suffix}`,
      action: `accounts.recovery.${suffix}`,
      environment: 'local',
      account_id: accountId,
      key_id: keyId(key),
    },
    payload,
    nonce ? { nonce } : {},
  );
}
async function post(e: V2Envelope, rt = runtime) {
  return app.request(
    `http://localhost${e.path}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(e) },
    rt,
  );
}
async function fixture(active: number, revoked = 0, flagged = false) {
  const owner = await key(),
    recovery = await key(),
    accountId = `acct_${owner.public_key}`;
  const now = Math.floor(Date.now() / 1000);
  const oldIds: string[] = [];
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES(?,'active',1,?)").bind(accountId, now),
    db
      .prepare("INSERT INTO account_keys VALUES(?,?,?,'owner',?, ?,?)")
      .bind(keyId(owner), accountId, owner.public_key, active ? 'active' : 'revoked', now, active ? null : 17),
    db
      .prepare("INSERT INTO account_keys VALUES(?,?,?,'owner','revoked',?,NULL)")
      .bind(keyId(recovery), accountId, recovery.public_key, now),
    db
      .prepare('INSERT INTO recovery_policies VALUES(?,?,?,?)')
      .bind(accountId, recovery.public_key, new Date().toISOString(), new Date().toISOString()),
  ]);
  if (active) oldIds.push(keyId(owner));
  for (let i = 1; i < active; i++) {
    const publicKey = hex(crypto.getRandomValues(new Uint8Array(32)));
    oldIds.push(`key_${publicKey}`);
    await db
      .prepare("INSERT INTO account_keys VALUES(?,?,?,'owner','active',?,NULL)")
      .bind(`key_${publicKey}`, accountId, publicKey, now)
      .run();
  }
  for (let i = 0; i < revoked; i++) {
    const publicKey = hex(crypto.getRandomValues(new Uint8Array(32)));
    await db
      .prepare("INSERT INTO account_keys VALUES(?,?,?,'owner','revoked',?,17)")
      .bind(`key_${publicKey}`, accountId, publicKey, now)
      .run();
  }
  if (flagged)
    await db
      .prepare('INSERT INTO recovery_admin_flags VALUES(?,?,?,?)')
      .bind(accountId, 'fixture', 'review required', new Date().toISOString())
      .run();
  const started = await post(await signed(recovery, accountId, 'request', { expected_version: 1 }));
  expect(started.status, await started.clone().text()).toBe(202);
  const pending = (await started.json()) as CommandResult;
  await db
    .prepare("UPDATE recovery_requests SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?")
    .bind(pending.resource_id)
    .run();
  return {
    owner,
    recovery,
    accountId,
    oldIds,
    pending,
    envelope: await signed(recovery, accountId, 'finalize', { expected_version: 1 }),
  };
}
async function snapshot(accountId: string) {
  const result = await db.batch([
    db.prepare('SELECT id,status,revoked_at FROM account_keys WHERE account_id=? ORDER BY id').bind(accountId),
    db.prepare('SELECT auth_version FROM accounts WHERE id=?').bind(accountId),
    db.prepare('SELECT * FROM recovery_requests WHERE account_id=?').bind(accountId),
    db.prepare('SELECT * FROM recovery_policies WHERE account_id=?').bind(accountId),
    db.prepare('SELECT id,request_hash,result FROM commands WHERE account_id=? ORDER BY id').bind(accountId),
    db.prepare('SELECT id FROM audit_events WHERE account_id=? ORDER BY id').bind(accountId),
    db.prepare('SELECT event_id FROM outbox WHERE account_id=? ORDER BY event_id').bind(accountId),
    db
      .prepare(
        'SELECT key_id,nonce FROM auth_nonces WHERE key_id IN(SELECT id FROM account_keys WHERE account_id=?) ORDER BY key_id,nonce',
      )
      .bind(accountId),
  ]);
  return result.map(({ results }) => results);
}
function interceptBatch(
  before: (statements: D1PreparedStatement[], session: D1DatabaseSession) => Promise<D1PreparedStatement[] | void>,
): Env {
  return {
    ...runtime,
    CONTROL_DB: new Proxy(db, {
      get(target, property) {
        if (property !== 'withSession') {
          const member = Reflect.get(target, property);
          return typeof member === 'function' ? member.bind(target) : member;
        }
        return (...args: Parameters<D1Database['withSession']>) => {
          const session = target.withSession(...args);
          return {
            prepare: session.prepare.bind(session),
            getBookmark: session.getBookmark.bind(session),
            batch: async (statements: D1PreparedStatement[]) =>
              session.batch((await before(statements, session)) ?? statements),
          } as D1DatabaseSession;
        };
      },
    }),
  };
}

describe('PH-DATA-002 / PH-SEC-004 recovery authority properties', () => {
  it('revokes exactly every old active owner for 0/1/2/n keys and preserves already-revoked history', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({ active: fc.integer({ min: 0, max: 16 }), revoked: fc.integer({ min: 0, max: 5 }) }),
        async ({ active, revoked }) => {
          const f = await fixture(active, revoked);
          const old = (
            await db
              .prepare('SELECT id,status,revoked_at FROM account_keys WHERE account_id=? AND id<>? ORDER BY id')
              .bind(f.accountId, keyId(f.recovery))
              .all<{ id: string; status: string; revoked_at: number | null }>()
          ).results;
          const response = await post(f.envelope);
          expect(response.status, await response.clone().text()).toBe(201);
          const completed = (await response.json()) as CommandResult;
          expect(completed).toMatchObject({
            status: 'succeeded',
            resource_id: f.pending.resource_id,
            resource_version: 2,
          });
          const keys = (
            await db
              .prepare('SELECT id,status,revoked_at FROM account_keys WHERE account_id=? ORDER BY id')
              .bind(f.accountId)
              .all<{ id: string; status: string; revoked_at: number | null }>()
          ).results;
          expect(keys.filter((k) => k.status === 'active').map((k) => k.id)).toEqual([keyId(f.recovery)]);
          for (const row of old) {
            const current = keys.find((k) => k.id === row.id)!;
            expect(current.status).toBe('revoked');
            if (row.status === 'revoked') expect(current.revoked_at).toBe(row.revoked_at);
            else expect(current.revoked_at).toBeGreaterThan(17);
          }
          expect(await db.prepare('SELECT auth_version FROM accounts WHERE id=?').bind(f.accountId).first()).toEqual({
            auth_version: 2,
          });
          expect(
            await db.prepare('SELECT state FROM recovery_requests WHERE id=?').bind(f.pending.resource_id).first(),
          ).toEqual({ state: 'finalized' });
          expect(
            await db.prepare('SELECT 1 FROM recovery_policies WHERE account_id=?').bind(f.accountId).first(),
          ).toBeNull();
          expect(
            await db
              .prepare("SELECT COUNT(*) AS n FROM commands WHERE account_id=? AND type='accounts.recovery.finalize'")
              .bind(f.accountId)
              .first(),
          ).toEqual({ n: 1 });
          const before = await snapshot(f.accountId);
          const replay = await post(f.envelope);
          expect(replay.status, await replay.clone().text()).toBe(201);
          expect(await replay.json()).toEqual(completed);
          expect(await snapshot(f.accountId)).toEqual(before);
        },
      ),
      {
        seed: 240602,
        numRuns: 20,
        examples: [
          [{ active: 0, revoked: 0 }],
          [{ active: 1, revoked: 0 }],
          [{ active: 2, revoked: 2 }],
          [{ active: 16, revoked: 5 }],
        ],
      },
    );
  }, 30_000);

  it('finalizes once under concurrent same-nonce requests and rejects changed content or fresh attempts', async () => {
    const f = await fixture(3);
    const results = await Promise.all(Array.from({ length: 4 }, () => post(f.envelope)));
    for (const response of results) expect(response.status, await response.clone().text()).toBe(201);
    const bodies = await Promise.all(results.map((response) => response.json()));
    for (const body of bodies) expect(body).toEqual(bodies[0]);
    const before = await snapshot(f.accountId);
    const changed = await post(
      await signed(f.recovery, f.accountId, 'finalize', { expected_version: 2 }, f.envelope.nonce),
    );
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ error: { code: 'IDEMPOTENCY_CONFLICT' } });
    const fresh = await post(await signed(f.recovery, f.accountId, 'finalize', { expected_version: 1 }));
    expect(fresh.status).toBe(401);
    expect(await snapshot(f.accountId)).toEqual(before);
    await db.prepare("UPDATE accounts SET status='suspended' WHERE id=?").bind(f.accountId).run();
    expect((await post(f.envelope)).status).toBe(403);
    await db.prepare("UPDATE accounts SET status='active' WHERE id=?").bind(f.accountId).run();
    await db.prepare("UPDATE account_keys SET status='revoked',revoked_at=31 WHERE id=?").bind(keyId(f.recovery)).run();
    expect((await post(f.envelope)).status).toBe(403);
    expect(await db.prepare('SELECT auth_version FROM accounts WHERE id=?').bind(f.accountId).first()).toEqual({
      auth_version: 2,
    });
  });

  it('allows at most one distinct concurrent finalize intent without duplicate audit or auth increments', async () => {
    const f = await fixture(2);
    const second = await signed(f.recovery, f.accountId, 'finalize', { expected_version: 1 });
    const results = await Promise.all([post(f.envelope), post(second)]);
    expect(results.filter((response) => response.status === 201)).toHaveLength(1);
    expect(results.filter((response) => response.status >= 400)).toHaveLength(1);
    expect(await db.prepare('SELECT auth_version FROM accounts WHERE id=?').bind(f.accountId).first()).toEqual({
      auth_version: 2,
    });
    expect(
      await db
        .prepare(
          "SELECT COUNT(*) AS n FROM audit_events WHERE account_id=? AND event_type='accounts.recovery.finalize'",
        )
        .bind(f.accountId)
        .first(),
    ).toEqual({ n: 1 });
    expect(
      await db
        .prepare("SELECT COUNT(*) AS n FROM outbox WHERE account_id=? AND type='accounts.recovery.finalize'")
        .bind(f.accountId)
        .first(),
    ).toEqual({ n: 1 });
  });

  it('fences an equal-cardinality owner replacement between planning and transaction admission', async () => {
    const f = await fixture(2);
    const replacement = hex(crypto.getRandomValues(new Uint8Array(32)));
    let swapped = false;
    const rt = interceptBatch(async () => {
      if (swapped) return;
      swapped = true;
      await db.batch([
        db.prepare("UPDATE account_keys SET status='revoked',revoked_at=19 WHERE id=?").bind(f.oldIds[1]),
        db
          .prepare("INSERT INTO account_keys VALUES(?,?,?,'owner','active',0,NULL)")
          .bind(`key_${replacement}`, f.accountId, replacement),
      ]);
    });
    const before = await snapshot(f.accountId);
    const response = await post(f.envelope, rt);
    expect(response.status, await response.clone().text()).toBe(409);
    const after = await snapshot(f.accountId);
    expect(after.slice(1)).toEqual(before.slice(1));
    expect(await db.prepare('SELECT status FROM account_keys WHERE id=?').bind(keyId(f.recovery)).first()).toEqual({
      status: 'revoked',
    });
    expect(await db.prepare('SELECT status FROM account_keys WHERE id=?').bind(`key_${replacement}`).first()).toEqual({
      status: 'active',
    });
  });

  it('rolls every mutation back on injected SQL failure at each transaction boundary and retries safely', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 18 }), async (boundary) => {
        const f = await fixture(4, 2);
        const before = await snapshot(f.accountId);
        const rt = interceptBatch(async (statements, session) => {
          expect(statements).toHaveLength(18);
          return [
            ...statements.slice(0, boundary),
            session.prepare('INSERT INTO command_guards VALUES(?,?,0)').bind('recovery-fault-fixture', 'injected'),
            ...statements.slice(boundary),
          ];
        });
        const failed = await post(f.envelope, rt);
        expect(failed.status, await failed.clone().text()).toBe(409);
        expect(await snapshot(f.accountId)).toEqual(before);
        expect((await post(f.envelope)).status).toBe(201);
      }),
      { seed: 240604, numRuns: 19, examples: Array.from({ length: 19 }, (_, boundary) => [boundary] as [number]) },
    );
    expect(await db.prepare('PRAGMA foreign_key_check').all()).toMatchObject({ results: [] });
  }, 30_000);

  it('rejects stale versions and reused nonces without partially revoking the owner set', async () => {
    const f = await fixture(2);
    const before = await snapshot(f.accountId);
    const stale = await post(await signed(f.recovery, f.accountId, 'finalize', { expected_version: 0 }));
    expect(stale.status).toBe(409);
    expect(await snapshot(f.accountId)).toEqual(before);
    const conflicting = await signed(f.recovery, f.accountId, 'finalize', { expected_version: 1 });
    await db
      .prepare('INSERT INTO auth_nonces VALUES(?,?,?)')
      .bind(keyId(f.recovery), conflicting.nonce, Math.floor(Date.now() / 1000) + 301)
      .run();
    const beforeNonce = await snapshot(f.accountId);
    const reused = await post(conflicting);
    expect(reused.status).toBe(409);
    expect(await reused.json()).toMatchObject({ error: { code: 'NONCE_REPLAY' } });
    expect(await snapshot(f.accountId)).toEqual(beforeNonce);
  });

  it('retains independent administrator review for recovery with zero old active owner keys', async () => {
    const f = await fixture(0, 1, true);
    expect((await post(f.envelope)).status).toBe(403);
    const admin = await key();
    const adminEnvelope = await signV2Envelope(
      admin,
      {
        path: `/api/v2/accounts/${f.accountId}/recovery/admin-review`,
        action: 'accounts.recovery.admin_review',
        environment: 'local',
        account_id: f.accountId,
        key_id: keyId(admin),
      },
      { request_id: f.pending.resource_id, approved: true, expected_version: 1 },
    );
    const approved = await post(adminEnvelope, { ...runtime, RECOVERY_ADMIN_PUBLIC_KEY: admin.public_key });
    expect(approved.status, await approved.clone().text()).toBe(201);
    expect(
      await db
        .prepare("SELECT actor FROM audit_events WHERE account_id=? AND event_type='accounts.recovery.admin_review'")
        .bind(f.accountId)
        .first(),
    ).toEqual({ actor: `admin:${admin.public_key}` });
    expect((await post(f.envelope)).status).toBe(201);
  });
});
