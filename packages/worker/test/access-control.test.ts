import { env } from 'cloudflare:test';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Hono } from 'hono';
import { fromBase64, hex, privateKey, type KeyFile } from '@permahub/shared';
import { signV2Envelope, type CommandResult } from '@permahub/shared/contracts/v2';
import type { Env } from '../src/core';
import { accessRouter } from '../src/modules/access/router';
import { createProductsRouter } from '../src/modules/products/router';
import { v2Router } from '../src/modules/control-plane/router';
import { ADMIN_DELETE_INTERVAL, BUCKET_RESTORE_WINDOW, DAY, liveResourcePredicate } from '../src/modules/access/policy';
import { authenticateRequest, executeDomainCommand } from '../src/modules/control-plane/commands';
import { attachResourceAuthority } from '../src/modules/access/policy';
const runtime = { ...env, CONTROL_ENVIRONMENT: 'local' as const } as unknown as Env;
const db = env.CONTROL_DB;
const app = new Hono<{ Bindings: Env }>()
  .route('/api/v2', accessRouter)
  .route('/api/v2', createProductsRouter())
  .route('/api/v2', v2Router);
const now = () => Math.floor(Date.now() / 1000);
interface Identity {
  key: KeyFile;
  account: string;
  keyId: string;
}
async function identity(seed: string): Promise<Identity> {
  const seedHex = seed.repeat(32),
    jwk = await crypto.subtle.exportKey('jwk', await privateKey(seedHex)),
    key: KeyFile = { version: 1, algorithm: 'ed25519', private_key: seedHex, public_key: hex(fromBase64(jwk.x!)) },
    account = `acct_${key.public_key}`,
    keyId = `key_${key.public_key}`;
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES(?,'active',1,?)").bind(account, now()),
    db
      .prepare(
        "INSERT INTO account_keys(id,account_id,public_key,role,status,created_at) VALUES(?,?,?,'owner','active',?)",
      )
      .bind(keyId, account, key.public_key, now()),
  ]);
  return { key, account, keyId };
}
async function request(actor: Identity, path: string, action: string, payload: Record<string, unknown>) {
  const e = await signV2Envelope(
    actor.key,
    { path: `/api/v2${path}`, action, environment: 'local', account_id: actor.account, key_id: actor.keyId },
    payload,
  );
  return app.fetch(
    new Request(`https://api.permahub.click${e.path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(e),
    }),
    runtime,
  );
}
async function command(actor: Identity, path: string, action: string, payload: Record<string, unknown>) {
  const r = await request(actor, path, action, payload);
  expect(r.status, await r.clone().text()).toBe(201);
  return r.json() as Promise<CommandResult>;
}
async function workspace(owner: Identity, id = 'workspace') {
  await db.prepare("INSERT INTO workspaces VALUES(?,?,'Team','active',1,?)").bind(id, owner.account, now()).run();
  return id;
}
async function bucket(owner: Identity, ws: string, id = 'bucket') {
  const p = `project-${id}`;
  await db.batch([
    db.prepare("INSERT INTO projects VALUES(?,?,?,?,'bucket','active',1,?)").bind(p, owner.account, ws, p, now()),
    db.prepare("INSERT INTO product_resources VALUES(?,?,?,'bucket',?,1,?)").bind(id, owner.account, p, id, now()),
  ]);
  return id;
}
async function member(ws: string, actor: Identity, role: string, days = 0) {
  await db
    .prepare(
      "INSERT INTO access_members(scope,resource_id,account_id,role,role_since,version) VALUES('workspace',?,?,?,?,1)",
    )
    .bind(ws, actor.account, role, now() - days * DAY)
    .run();
}
const fields = (id: string, version = 1) => ({ idempotency_key: id, expected_version: version });
async function profile(actor: Identity, email: string) {
  await db
    .prepare(
      'INSERT INTO account_profiles(account_id,workos_user_id,email,email_verified,display_name,updated_at) VALUES(?,?,?,1,?,?)',
    )
    .bind(actor.account, `user_${actor.account}`, email, 'Test', now())
    .run();
}

describe('resource ACL and lifecycle', () => {
  it('does not retain owner batch privileges when ownership transfers between planning and commit', async () => {
    const a = await identity('4f'),
      b = await identity('50'),
      w = await workspace(a);
    await bucket(a, w, 'first');
    await bucket(a, w, 'second');
    await member(w, b, 'admin', 8);
    const payload = { ...fields('owner-race', 0), resource_ids: ['first', 'second'] };
    const e = await signV2Envelope(
        a.key,
        {
          path: '/api/v2/bucket/delete',
          action: 'bucket.delete',
          environment: 'local',
          account_id: a.account,
          key_id: a.keyId,
        },
        payload,
      ),
      ctx = await authenticateRequest(runtime, e, e.path, e.action),
      original = ctx.db;
    let raced = false;
    ctx.db = {
      prepare: original.prepare.bind(original),
      getBookmark: original.getBookmark.bind(original),
      batch: async (statements: D1PreparedStatement[]) => {
        if (!raced) {
          raced = true;
          await db.batch([
            db
              .prepare('UPDATE workspace_access SET owner_account_id=?,version=version+1 WHERE workspace_id=?')
              .bind(b.account, w),
            db
              .prepare(
                "UPDATE access_members SET role='admin',role_since=unixepoch(),version=version+1 WHERE resource_id=? AND account_id=?",
              )
              .bind(w, a.account),
            db
              .prepare(
                "UPDATE access_members SET role='owner',role_since=unixepoch(),version=version+1 WHERE resource_id=? AND account_id=?",
              )
              .bind(w, b.account),
          ]);
        }
        return original.batch(statements);
      },
    } as D1DatabaseSession;
    const { deleteBuckets } = await import('../src/modules/access/domain');
    await expect(deleteBuckets(ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM resource_deletions').first()).toMatchObject({ n: 0 });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM delete_cooldowns').first()).toMatchObject({ n: 0 });
  });
  it('filters manager-only invitation details again when an admin is demoted during a query', async () => {
    const a = await identity('51'),
      b = await identity('52'),
      w = await workspace(a);
    await member(w, b, 'admin', 8);
    await command(a, '/access/invitations', 'access.invitations.create', {
      ...fields('invite'),
      scope: 'workspace',
      resource_id: w,
      email: 'private@example.com',
    });
    const e = await signV2Envelope(
        b.key,
        {
          path: '/api/v2/access/query',
          action: 'access.query',
          environment: 'local',
          account_id: b.account,
          key_id: b.keyId,
        },
        { scope: 'workspace', resource_id: w },
      ),
      ctx = await authenticateRequest(runtime, e, e.path, e.action),
      original = ctx.db;
    let raced = false;
    ctx.db = {
      prepare: original.prepare.bind(original),
      getBookmark: original.getBookmark.bind(original),
      batch: async (statements: D1PreparedStatement[]) => {
        if (!raced) {
          raced = true;
          await db
            .prepare(
              "UPDATE access_members SET role='viewer',role_since=unixepoch(),version=version+1 WHERE resource_id=? AND account_id=?",
            )
            .bind(w, b.account)
            .run();
        }
        return original.batch(statements);
      },
    } as D1DatabaseSession;
    const { queryAccess } = await import('../src/modules/access/domain');
    const result = await queryAccess(ctx);
    expect(result.invitations).toEqual([]);
    expect(result.pending_promotions).toEqual([]);
  });

  it('uses database time so a stale application clock cannot bypass delete budgets or restore deadlines', async () => {
    const a = await identity('4b'),
      b = await identity('4c'),
      w = await workspace(a);
    await bucket(a, w, 'first');
    await bucket(a, w, 'second');
    await member(w, b, 'admin', 8);
    await command(b, '/bucket/delete', 'bucket.delete', { ...fields('first-delete', 0), resource_ids: ['first'] });
    const frozen = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(frozen + 26 * 3600 * 1000);
    const e = await signV2Envelope(
      b.key,
      {
        path: '/api/v2/bucket/delete',
        action: 'bucket.delete',
        environment: 'local',
        account_id: b.account,
        key_id: b.keyId,
      },
      { ...fields('forged-clock', 0), resource_ids: ['second'] },
    );
    const ctx = await authenticateRequest(runtime, e, e.path, e.action);
    const { deleteBuckets } = await import('../src/modules/access/domain');
    await expect(deleteBuckets(ctx)).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });
    vi.spyOn(Date, 'now').mockReturnValue(frozen);
    await db
      .prepare(
        "UPDATE resource_deletions SET deleted_at=unixepoch()-86400,restore_until=unixepoch() WHERE resource_id='first'",
      )
      .run();
    vi.spyOn(Date, 'now').mockReturnValue(frozen - 3600 * 1000);
    const r = await request(a, '/bucket/first/restore', 'bucket.restore', fields('clock-restore'));
    expect(r.status).toBe(404);
  });
  it('unlocks an admin delete exactly at the persisted25-hour budget boundary', async () => {
    const a = await identity('4d'),
      b = await identity('4e'),
      w = await workspace(a);
    await bucket(a, w, 'first');
    await bucket(a, w, 'second');
    await member(w, b, 'admin', 8);
    await command(b, '/bucket/delete', 'bucket.delete', { ...fields('first-delete', 0), resource_ids: ['first'] });
    await db.prepare('UPDATE delete_cooldowns SET next_delete_at=unixepoch()+60').run();
    expect(
      (await request(b, '/bucket/delete', 'bucket.delete', { ...fields('early', 0), resource_ids: ['second'] })).status,
    ).toBe(429);
    await db.prepare('UPDATE delete_cooldowns SET next_delete_at=unixepoch()').run();
    await command(b, '/bucket/delete', 'bucket.delete', { ...fields('boundary', 0), resource_ids: ['second'] });
    expect(
      await db.prepare('SELECT MIN(next_delete_at-unixepoch()) AS wait FROM delete_cooldowns').first(),
    ).toMatchObject({ wait: ADMIN_DELETE_INTERVAL });
  });

  beforeEach(() => {
    const time = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(Math.floor(time / 1000) * 1000);
  });
  afterEach(() => vi.restoreAllMocks());
  it('creates personal buckets for an account with no workspace and keeps its container hidden', async () => {
    const a = await identity('31');
    const created = await command(a, '/bucket/standalone', 'bucket.standalone.create', {
      ...fields('personal', 0),
      name: 'Personal',
    });
    const buckets = await request(a, '/bucket/query', 'bucket.query', {});
    expect(await buckets.json()).toMatchObject({
      items: [{ id: created.resource_id, scope: 'standalone', workspace_id: null, role: 'owner' }],
    });
    expect(await (await request(a, '/workspaces/query', 'workspaces.query', {})).json()).toMatchObject({ items: [] });
    const repo = await command(a, `/bucket/${created.resource_id}/repos`, 'bucket.repos.create', {
      ...fields('repo'),
      name: 'private',
      visibility: 'private',
      default_branch: 'main',
    });
    expect(repo.resource_version).toBe(1);
  });
  it('enforces personal bucket quota within the same transaction', async () => {
    const a = await identity('32');
    await command(a, '/bucket/standalone', 'bucket.standalone.create', { ...fields('personal', 0), name: 'Initial' });
    const c = await db
      .prepare('SELECT project_id FROM standalone_bucket_containers WHERE account_id=?')
      .bind(a.account)
      .first<{ project_id: string }>();
    for (let i = 1; i < 20; i++) {
      const id = `personal-${i}`;
      await db.batch([
        db
          .prepare("INSERT INTO product_resources VALUES(?,?,?,'bucket',?,1,?)")
          .bind(id, a.account, c!.project_id, id, now()),
        db.prepare("UPDATE bucket_access SET scope='standalone',workspace_id=NULL WHERE bucket_id=?").bind(id),
      ]);
    }
    expect(
      (await request(a, '/bucket/standalone', 'bucket.standalone.create', { ...fields('over', 0), name: 'Over' }))
        .status,
    ).toBe(429);
    expect((await db.prepare('SELECT COUNT(*) AS n FROM standalone_bucket_containers').first<{ n: number }>())!.n).toBe(
      1,
    );
  });
  it('isolates standalone shares from workspace membership and permits contributor write only', async () => {
    const a = await identity('33'),
      b = await identity('34'),
      c = await identity('35'),
      w = await workspace(a);
    await member(w, b, 'collaborator');
    const own = await command(a, '/bucket/standalone', 'bucket.standalone.create', {
      ...fields('personal', 0),
      name: 'Private',
    });
    expect(await (await request(b, '/bucket/query', 'bucket.query', {})).json()).toMatchObject({ items: [] });
    const invitation = await command(a, '/access/invitations', 'access.invitations.create', {
      ...fields('invite'),
      scope: 'bucket',
      resource_id: own.resource_id,
      account_id: b.account,
      role: 'collaborator',
    });
    await command(
      b,
      `/access/invitations/${invitation.resource_id}/accept`,
      'access.invitations.accept',
      fields('accept'),
    );
    await command(b, `/bucket/${own.resource_id}/repos`, 'bucket.repos.create', {
      ...fields('write'),
      name: 'review',
      visibility: 'private',
      default_branch: 'main',
    });
    expect(
      (await request(b, '/bucket/delete', 'bucket.delete', { ...fields('delete', 0), resource_ids: [own.resource_id] }))
        .status,
    ).toBe(403);
    expect(await (await request(c, '/bucket/query', 'bucket.query', {})).json()).toMatchObject({ items: [] });
    expect((await request(b, '/identity/query', 'identity.query', {})).status).toBe(200);
    const foreign = await request(b, `/accounts/${a.account}/keys/revoke`, 'keys.revoke', {
      ...fields('foreign'),
      key_id: a.keyId,
    });
    expect(foreign.status).toBe(404);
  });
  it('matches pending invitations to verified recipients and consumes them once', async () => {
    const a = await identity('36'),
      b = await identity('37'),
      stranger = await identity('38'),
      w = await workspace(a);
    const invitation = await command(a, '/access/invitations', 'access.invitations.create', {
      ...fields('invite'),
      scope: 'workspace',
      resource_id: w,
      email: 'Judge@Example.com',
      role: 'viewer',
    });
    expect(
      (
        await request(
          b,
          `/access/invitations/${invitation.resource_id}/accept`,
          'access.invitations.accept',
          fields('unverified'),
        )
      ).status,
    ).toBe(404);
    await profile(b, 'judge@example.com');
    await profile(stranger, 'other@example.com');
    expect(
      (
        await request(
          stranger,
          `/access/invitations/${invitation.resource_id}/accept`,
          'access.invitations.accept',
          fields('wrong'),
        )
      ).status,
    ).toBe(404);
    const responses = await Promise.all(
      ['first', 'second'].map((id) =>
        request(b, `/access/invitations/${invitation.resource_id}/accept`, 'access.invitations.accept', fields(id)),
      ),
    );
    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    expect(
      await db
        .prepare("SELECT role FROM access_members WHERE scope='workspace' AND resource_id=? AND account_id=?")
        .bind(w, b.account)
        .first(),
    ).toMatchObject({ role: 'viewer' });
    expect(
      (
        await request(b, '/projects', 'projects.create', {
          ...fields('denied'),
          workspace_id: w,
          slug: 'oops',
          kind: 'bucket',
        })
      ).status,
    ).toBe(404);
  });
  it('enforces exact 3/7/7-day continuous role tenure and atomic owner transfer', async () => {
    const a = await identity('39'),
      b = await identity('3a'),
      w = await workspace(a);
    await member(w, b, 'viewer');
    const change = (role: string, version: number, id: string) =>
      request(a, '/access/members/role', 'access.members.role', {
        ...fields(id, version),
        scope: 'workspace',
        resource_id: w,
        account_id: b.account,
        role,
      });
    await db
      .prepare('UPDATE access_members SET role_since=? WHERE account_id=? AND resource_id=?')
      .bind(now() - 3 * DAY + 1, b.account, w)
      .run();
    expect((await change('collaborator', 1, 'early-collab')).status).toBe(403);
    await db
      .prepare('UPDATE access_members SET role_since=? WHERE account_id=? AND resource_id=?')
      .bind(now() - 3 * DAY, b.account, w)
      .run();
    expect((await change('collaborator', 1, 'collab')).status).toBe(201);
    await db
      .prepare('UPDATE access_members SET role_since=? WHERE account_id=? AND resource_id=?')
      .bind(now() - 7 * DAY + 1, b.account, w)
      .run();
    expect((await change('admin', 2, 'early-admin')).status).toBe(403);
    await db
      .prepare('UPDATE access_members SET role_since=? WHERE account_id=? AND resource_id=?')
      .bind(now() - 7 * DAY, b.account, w)
      .run();
    expect((await change('admin', 2, 'admin')).status).toBe(201);
    const transfer = () =>
      request(a, `/workspaces/${w}/transfer`, 'workspaces.transfer', {
        ...fields('transfer', 3),
        account_id: b.account,
      });
    expect((await transfer()).status).toBe(403);
    await db
      .prepare('UPDATE access_members SET role_since=? WHERE account_id=? AND resource_id=?')
      .bind(now() - 7 * DAY, b.account, w)
      .run();
    expect((await transfer()).status).toBe(201);
    expect(
      await db.prepare('SELECT owner_account_id FROM workspace_access WHERE workspace_id=?').bind(w).first(),
    ).toMatchObject({ owner_account_id: b.account });
    expect(
      await db
        .prepare('SELECT role,role_since FROM access_members WHERE resource_id=? AND account_id=?')
        .bind(w, a.account)
        .first(),
    ).toMatchObject({ role: 'admin' });
    expect((await request(a, `/workspaces/${w}/delete`, 'workspaces.delete', fields('old-owner', 4))).status).toBe(403);
  });
  it('requires owner approval for an admin nomination and invalidates stale membership versions', async () => {
    const a = await identity('3b'),
      admin = await identity('3c'),
      b = await identity('3d'),
      w = await workspace(a);
    await member(w, admin, 'admin', 8);
    await member(w, b, 'collaborator', 8);
    const nomination = await command(admin, '/access/members/role', 'access.members.role', {
      ...fields('nominate'),
      scope: 'workspace',
      resource_id: w,
      account_id: b.account,
      role: 'admin',
    });
    expect(
      await db
        .prepare('SELECT role FROM access_members WHERE resource_id=? AND account_id=?')
        .bind(w, b.account)
        .first(),
    ).toMatchObject({ role: 'collaborator' });
    expect(
      (
        await request(
          admin,
          `/access/promotions/${nomination.resource_id}/approve`,
          'access.promotions.approve',
          fields('self-approve'),
        )
      ).status,
    ).toBe(403);
    await db
      .prepare('UPDATE access_members SET version=version+1 WHERE resource_id=? AND account_id=?')
      .bind(w, b.account)
      .run();
    expect(
      (
        await request(
          a,
          `/access/promotions/${nomination.resource_id}/approve`,
          'access.promotions.approve',
          fields('stale'),
        )
      ).status,
    ).toBe(409);
    const next = await command(admin, '/access/members/role', 'access.members.role', {
      ...fields('nominate-again', 2),
      scope: 'workspace',
      resource_id: w,
      account_id: b.account,
      role: 'admin',
    });
    await command(a, `/access/promotions/${next.resource_id}/approve`, 'access.promotions.approve', fields('approve'));
    expect(
      await db
        .prepare('SELECT role,role_since FROM access_members WHERE resource_id=? AND account_id=?')
        .bind(w, b.account)
        .first(),
    ).toMatchObject({ role: 'admin' });
  });
  it('prevents viewer removal/reinvitation bypass and direct viewer-to-admin promotion', async () => {
    const a = await identity('3e'),
      b = await identity('3f'),
      w = await workspace(a);
    await member(w, b, 'viewer', 10);
    expect(
      (
        await request(a, '/access/members/role', 'access.members.role', {
          ...fields('skip'),
          scope: 'workspace',
          resource_id: w,
          account_id: b.account,
          role: 'admin',
        })
      ).status,
    ).toBe(403);
    await command(a, '/access/members/remove', 'access.members.remove', {
      ...fields('remove'),
      scope: 'workspace',
      resource_id: w,
      account_id: b.account,
    });
    expect(
      (
        await request(a, '/access/invitations', 'access.invitations.create', {
          ...fields('bypass', 2),
          scope: 'workspace',
          resource_id: w,
          account_id: b.account,
          role: 'collaborator',
        })
      ).status,
    ).toBe(403);
    const invitation = await command(a, '/access/invitations', 'access.invitations.create', {
      ...fields('rejoin', 2),
      scope: 'workspace',
      resource_id: w,
      account_id: b.account,
      role: 'viewer',
    });
    await command(
      b,
      `/access/invitations/${invitation.resource_id}/accept`,
      'access.invitations.accept',
      fields('accept'),
    );
    expect(
      (
        await request(a, '/access/members/role', 'access.members.role', {
          ...fields('too-early', 4),
          scope: 'workspace',
          resource_id: w,
          account_id: b.account,
          role: 'collaborator',
        })
      ).status,
    ).toBe(403);
  });
  it('rechecks resource permission inside transaction after membership revocation', async () => {
    const a = await identity('40'),
      b = await identity('41'),
      w = await workspace(a),
      id = await bucket(a, w);
    await member(w, b, 'collaborator');
    const payload = fields('race', 0),
      e = await signV2Envelope(
        b.key,
        {
          path: '/api/v2/bucket/race',
          action: 'bucket.race',
          environment: 'local',
          account_id: b.account,
          key_id: b.keyId,
        },
        payload,
      ),
      ctx = await authenticateRequest(runtime, e, e.path, e.action);
    await attachResourceAuthority(ctx, id);
    await db
      .prepare('UPDATE access_members SET removed_at=? WHERE account_id=? AND resource_id=?')
      .bind(now(), b.account, w)
      .run();
    await expect(
      executeDomainCommand(ctx, payload, () => ({ resourceId: id, resourceVersion: 1 })),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await db.prepare('SELECT 1 FROM auth_nonces WHERE nonce=?').bind(e.nonce).first()).toBeNull();
  });
  it('admits at most one admin delete per workspace and actor, survives restore without resetting budgets', async () => {
    const a = await identity('42'),
      b = await identity('43'),
      c = await identity('44'),
      w = await workspace(a),
      one = await bucket(a, w, 'one'),
      two = await bucket(a, w, 'two');
    await member(w, b, 'admin', 8);
    await member(w, c, 'admin', 8);
    const responses = await Promise.all(
      [
        [b, one],
        [c, two],
      ].map(([actor, id], i) =>
        request(actor as Identity, '/bucket/delete', 'bucket.delete', {
          ...fields(`delete-${i}`, 0),
          resource_ids: [id],
        }),
      ),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([201, 429]);
    const deleted = await db
      .prepare("SELECT * FROM resource_deletions WHERE status='deleted'")
      .first<{ resource_id: string; deleted_at: number; restore_until: number; version: number }>();
    expect(deleted!.restore_until - deleted!.deleted_at).toBe(BUCKET_RESTORE_WINDOW);
    const cooldowns = await db.prepare('SELECT * FROM delete_cooldowns ORDER BY scope_key').all();
    await command(a, `/bucket/${deleted!.resource_id}/restore`, 'bucket.restore', fields('restore', deleted!.version));
    expect((await db.prepare('SELECT * FROM delete_cooldowns ORDER BY scope_key').all()).results).toEqual(
      cooldowns.results,
    );
    const other = deleted!.resource_id === one ? two : one;
    expect(
      (await request(c, '/bucket/delete', 'bucket.delete', { ...fields('rotate', 0), resource_ids: [other] })).status,
    ).toBe(429);
    expect(
      (
        await request(a, '/bucket/delete', 'bucket.delete', {
          ...fields('restore-bypass', 0),
          resource_ids: [deleted!.resource_id],
        })
      ).status,
    ).toBe(429);
    expect(
      await db
        .prepare(
          "SELECT locked_until=(SELECT restored_at FROM resource_deletions WHERE kind='bucket' AND resource_id=?)+? AS protected FROM bucket_restore_locks WHERE bucket_id=?",
        )
        .bind(deleted!.resource_id, ADMIN_DELETE_INTERVAL, deleted!.resource_id)
        .first(),
    ).toMatchObject({ protected: 1 });
  });
  it('blocks admin batch/workspace deletion and allows owner batch deletion atomically', async () => {
    const a = await identity('45'),
      b = await identity('46'),
      w = await workspace(a);
    await bucket(a, w, 'one');
    await bucket(a, w, 'two');
    await member(w, b, 'admin', 8);
    expect(
      (await request(b, '/bucket/delete', 'bucket.delete', { ...fields('batch', 0), resource_ids: ['one', 'two'] }))
        .status,
    ).toBe(403);
    expect((await request(b, `/workspaces/${w}/delete`, 'workspaces.delete', fields('workspace'))).status).toBe(403);
    await command(a, '/bucket/delete', 'bucket.delete', { ...fields('batch', 0), resource_ids: ['one', 'two'] });
    expect(
      (await db.prepare("SELECT COUNT(*) AS n FROM resource_deletions WHERE status='deleted'").first<{ n: number }>())!
        .n,
    ).toBe(2);
    expect(
      (await request(a, '/bucket/delete', 'bucket.delete', { ...fields('retry', 0), resource_ids: ['one'] })).status,
    ).toBe(404);
  });
  it('rejects bucket recovery at the exact deadline without extending it', async () => {
    const a = await identity('47'),
      w = await workspace(a),
      id = await bucket(a, w);
    await command(a, '/bucket/delete', 'bucket.delete', { ...fields('delete', 0), resource_ids: [id] });
    await db
      .prepare('UPDATE resource_deletions SET deleted_at=?,restore_until=? WHERE resource_id=?')
      .bind(now() - BUCKET_RESTORE_WINDOW, now(), id)
      .run();
    expect((await request(a, `/bucket/${id}/restore`, 'bucket.restore', fields('late'))).status).toBe(404);
    expect(
      await db.prepare('SELECT status,restore_until FROM resource_deletions WHERE resource_id=?').bind(id).first(),
    ).toMatchObject({ status: 'deleted', restore_until: now() });
  });
  it('restores workspace within28 days without reviving prior bucket tombstones or resetting their deadlines', async () => {
    const a = await identity('48'),
      w = await workspace(a),
      live = await bucket(a, w, 'live'),
      deleted = await bucket(a, w, 'deleted');
    const personal = await command(a, '/bucket/standalone', 'bucket.standalone.create', {
      ...fields('personal', 0),
      name: 'Personal',
    });
    await command(a, '/bucket/delete', 'bucket.delete', { ...fields('bucket-delete', 0), resource_ids: [deleted] });
    const before = await db
      .prepare('SELECT deletion_id,deleted_at,restore_until FROM resource_deletions WHERE resource_id=?')
      .bind(deleted)
      .first();
    await db.prepare('DELETE FROM delete_cooldowns').run();
    await command(a, `/workspaces/${w}/delete`, 'workspaces.delete', fields('workspace-delete'));
    expect(
      await db
        .prepare(`SELECT ${liveResourcePredicate('?')} AS live`)
        .bind(live)
        .first(),
    ).toMatchObject({ live: 0 });
    expect(
      await db
        .prepare(`SELECT ${liveResourcePredicate('?')} AS live`)
        .bind(personal.resource_id)
        .first(),
    ).toMatchObject({ live: 1 });
    const tombstone = await db
      .prepare("SELECT version,restore_until,deleted_at FROM resource_deletions WHERE kind='workspace'")
      .first<{ version: number; restore_until: number; deleted_at: number }>();
    expect(tombstone!.restore_until - tombstone!.deleted_at).toBe(28 * DAY);
    await command(a, `/workspaces/${w}/restore`, 'workspaces.restore', fields('restore', tombstone!.version));
    expect(
      await db
        .prepare(`SELECT ${liveResourcePredicate('?')} AS live`)
        .bind(live)
        .first(),
    ).toMatchObject({ live: 1 });
    expect(
      await db
        .prepare(`SELECT ${liveResourcePredicate('?')} AS live`)
        .bind(deleted)
        .first(),
    ).toMatchObject({ live: 0 });
    expect(
      await db
        .prepare('SELECT deletion_id,deleted_at,restore_until FROM resource_deletions WHERE resource_id=?')
        .bind(deleted)
        .first(),
    ).toEqual(before);
    expect((await request(a, `/workspaces/${w}/delete`, 'workspaces.delete', fields('delete-again', 2))).status).toBe(
      429,
    );
  });
  it('hides deleted resources from direct generation and evidence queries for former owners and members', async () => {
    const a = await identity('49'),
      b = await identity('4a'),
      w = await workspace(a),
      id = await bucket(a, w);
    await member(w, b, 'viewer');
    await db
      .prepare(
        "INSERT INTO product_generations(id,account_id,resource_id,state,content_scope,network,manifest_sha256,version,created_at) VALUES('gen',?,?,'preparing','objects','irys-devnet',?,1,?)",
      )
      .bind(a.account, id, 'a'.repeat(64), now())
      .run();
    expect(
      await (await request(b, '/generations/query', 'generations.query', { resource_id: id })).json(),
    ).toMatchObject({ items: [{ id: 'gen' }] });
    await command(a, '/bucket/delete', 'bucket.delete', { ...fields('delete', 0), resource_ids: [id] });
    for (const actor of [a, b]) {
      expect(await (await request(actor, '/bucket/query', 'bucket.query', { resource_id: id })).json()).toMatchObject({
        items: [],
      });
      expect(
        await (await request(actor, '/generations/query', 'generations.query', { resource_id: id })).json(),
      ).toMatchObject({ items: [] });
      expect(
        (
          await request(actor, `/bucket/${id}/repos`, 'bucket.repos.create', {
            ...fields('write'),
            name: 'blocked',
            visibility: 'private',
            default_branch: 'main',
          })
        ).status,
      ).toBe(404);
    }
  });
});
