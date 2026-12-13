import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { canonicalize, sha256, privateKey, fromBase64, hex, type KeyFile } from '@permahub/shared';
import { signV2Envelope, type CommandResult } from '@permahub/shared/contracts/v2';
import type { Env } from '../src/core';
import { v2Router } from '../src/modules/control-plane/router';
import { createProductsRouter } from '../src/modules/products/router';
import type { StorageUsage } from '../src/modules/products/storage';
import { renewStorageGenerations, type StorageRenewalPort } from '../src/modules/products/reconciliation';

const db = env.CONTROL_DB.withSession('first-primary');
const runtime = { ...env, CONTROL_ENVIRONMENT: 'local' as const } as Env;
const app = new Hono<{ Bindings: Env }>()
  .route(
    '/api/v2',
    createProductsRouter({
      verifyGeneration: async (input) => ({
        manifestSha256: input.manifestSha256,
        evidenceRef: 'fixture-readback',
        verifiedAt: Math.floor(Date.now() / 1000),
      }),
      verifyForge: async (input) => ({
        manifestSha256: input.manifestSha256,
        evidenceRef: 'fixture-forge',
        verifiedAt: Math.floor(Date.now() / 1000),
      }),
      backupReservationSeconds: 300,
      backupForge: async () => {
        throw new Error('Admission must not invoke the publisher');
      },
    }),
  )
  .route('/api/v2', v2Router);
const account = (key: KeyFile) => 'acct_' + key.public_key;
const fields = (expected_version: number) => ({ expected_version, idempotency_key: crypto.randomUUID() });
type Kind = 'bucket' | 'sites' | 'appforge';
interface Resource {
  id: string;
  kind: Kind;
  key: KeyFile;
  workspace: string;
}

async function key(seed: string): Promise<KeyFile> {
  const private_key = seed.repeat(32);
  const jwk = await crypto.subtle.exportKey('jwk', await privateKey(private_key));
  return { version: 1, algorithm: 'ed25519', private_key, public_key: hex(fromBase64(jwk.x!)) };
}
async function post(
  k: KeyFile,
  path: string,
  action: string,
  payload: Record<string, unknown>,
  accountId = account(k),
) {
  const envelope = await signV2Envelope(
    k,
    {
      path: '/api/v2' + path,
      action,
      environment: 'local',
      account_id: accountId,
      key_id: 'key_' + k.public_key,
    },
    payload,
  );
  return app.request(
    'https://api.permahub.click/api/v2' + path,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope),
    },
    runtime,
  );
}
async function command(response: Response, status = 201): Promise<CommandResult> {
  expect(response.status, await response.clone().text()).toBe(status);
  return response.json() as Promise<CommandResult>;
}
async function fixture(seed = '61') {
  const k = await key(seed);
  const claim = await command(
    await post(k, '/accounts/claim', 'accounts.claim', {
      ...fields(0),
      legacy_owner: 'ed25519:' + k.public_key,
      workspace_name: 'Main',
    }),
  );
  return { key: k, workspace: claim.resource_id };
}
async function resource(k: KeyFile, workspace: string, kind: Kind): Promise<Resource> {
  const version = await db
    .prepare('SELECT version FROM workspaces WHERE id=?')
    .bind(workspace)
    .first<{ version: number }>();
  const project = await command(
    await post(k, '/projects', 'projects.create', {
      ...fields(version!.version),
      workspace_id: workspace,
      slug: crypto.randomUUID(),
      kind,
    }),
  );
  const route = { bucket: '/bucket', sites: '/sites', appforge: '/appforge/apps' }[kind];
  const action = { bucket: 'bucket.create', sites: 'sites.create', appforge: 'appforge.apps.create' }[kind];
  const result = await command(
    await post(k, route, action, {
      ...fields(1),
      project_id: project.resource_id,
      name: 'Storage fixture',
    }),
  );
  return { id: result.resource_id, kind, key: k, workspace };
}
async function generationPayload(r: Resource, sizes: number[]) {
  const version = await db
    .prepare('SELECT version FROM product_resources WHERE id=?')
    .bind(r.id)
    .first<{ version: number }>();
  return {
    ...fields(version!.version),
    network: 'irys-devnet',
    contents: sizes.map((size, i) => ({
      path: i === 0 ? 'index.html' : 'copy-' + i,
      locator: 'shared-content-fixture',
      sha256: 'a'.repeat(64),
      size,
    })),
  };
}
function create(r: Resource, payload: Record<string, unknown>, k = r.key) {
  const route = { bucket: '/bucket', sites: '/sites', appforge: '/appforge/apps' }[r.kind];
  const action = {
    bucket: 'bucket.generations.create',
    sites: 'sites.generations.create',
    appforge: 'appforge.generations.create',
  }[r.kind];
  return post(k, route + '/' + r.id + '/generations', action, payload);
}
async function generation(r: Resource, sizes: number[]) {
  return command(await create(r, await generationPayload(r, sizes)));
}
async function usage(k: KeyFile): Promise<StorageUsage> {
  const response = await post(k, '/usage/query', 'usage.query', {});
  expect(response.status, await response.clone().text()).toBe(200);
  return ((await response.json()) as { storage: StorageUsage }).storage;
}
async function workspace(k: KeyFile) {
  return (await command(await post(k, '/workspaces', 'workspaces.create', { ...fields(0), name: 'Second' })))
    .resource_id;
}
async function audit(operationId: string) {
  return db
    .prepare('SELECT account_id,resource_id,redacted_detail FROM audit_events WHERE operation_id=?')
    .bind(operationId)
    .first<{ account_id: string; resource_id: string; redacted_detail: string }>();
}

async function backupFixture() {
  const f = await fixture();
  const r = await resource(f.key, f.workspace, 'appforge');
  await command(
    await post(f.key, '/appforge/apps/' + r.id + '/drafts', 'appforge.drafts.save', {
      ...fields(0),
      metadata: { name: 'Scoped document' },
      manifest: {
        schema_version: 1,
        artifacts: [
          {
            kind: 'document',
            path: 'external.txt',
            backend: 'irys',
            network: 'irys-devnet',
            locator: 'external-reference',
            sha256: 'b'.repeat(64),
            size: 1_000_000,
          },
        ],
      },
    }),
  );
  const release = await command(
    await post(f.key, '/appforge/apps/' + r.id + '/releases', 'appforge.releases.create', {
      ...fields(1),
      label: 'v1',
      draft_version: 1,
    }),
  );
  await db
    .prepare(
      "INSERT INTO meter_policies VALUES(?,'storage_bytes','irys-devnet','STORAGE_CREDIT',1,10000000,'fixture',1)",
    )
    .bind(account(f.key))
    .run();
  const payload = fields(1);
  const result = await command(
    await post(f.key, '/appforge/releases/' + release.resource_id + '/backup', 'appforge.backup', payload),
    202,
  );
  const job = await db
    .prepare('SELECT size FROM forge_backup_jobs WHERE command_id=?')
    .bind(result.operation_id)
    .first<{ size: number }>();
  return { ...f, r, release, payload, result, size: job!.size };
}

describe('storage bytes attribution (PH-21)', () => {
  it('attributes registered paths across product kinds and workspaces without cross-account deduplication', async () => {
    const f = await fixture(),
      second = await workspace(f.key),
      other = await fixture('62');
    const bucket = await resource(f.key, f.workspace, 'bucket');
    const site = await resource(f.key, f.workspace, 'sites');
    const forge = await resource(f.key, second, 'appforge');
    await generation(bucket, [4, 4]);
    const verified = await generation(site, [5]);
    await command(
      await post(f.key, '/generations/' + verified.resource_id + '/verify', 'generations.verify', fields(1)),
    );
    await generation(forge, [7]);
    await generation(await resource(other.key, other.workspace, 'bucket'), [4]);
    const own = await usage(f.key);
    expect(own).toMatchObject({
      account_id: account(f.key),
      unit: 'bytes',
      basis: 'registered-content',
      generation_policy: 'lifetime-verified',
      attributed_bytes: 20,
      preparing_bytes: 15,
      verified_bytes: 5,
    });
    expect(own.workspaces).toHaveLength(2);
    expect(own.workspaces).toEqual(
      expect.arrayContaining([
        { workspace_id: f.workspace, attributed_bytes: 13, preparing_bytes: 8, verified_bytes: 5 },
        { workspace_id: second, attributed_bytes: 7, preparing_bytes: 7, verified_bytes: 0 },
      ]),
    );
    expect(await usage(other.key)).toMatchObject({
      attributed_bytes: 4,
      workspaces: [{ workspace_id: other.workspace, attributed_bytes: 4 }],
    });
    expect(await db.prepare('SELECT SUM(bytes) AS bytes FROM storage_byte_attribution').first()).toEqual({ bytes: 24 });
  });

  it('tracks a generation once across semantic retries and records its byte attribution in the audit', async () => {
    const f = await fixture(),
      r = await resource(f.key, f.workspace, 'bucket');
    const payload = await generationPayload(r, [11, 3]);
    const created = await command(await create(r, payload));
    expect(await command(await create(r, payload))).toEqual(created);
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: 14, preparing_bytes: 14 });
    const event = await audit(created.operation_id);
    expect(event).toMatchObject({ account_id: account(f.key), resource_id: created.resource_id });
    expect(JSON.parse(event!.redacted_detail)).toEqual({ storage_bytes: 14 });
    expect(
      await db
        .prepare('SELECT COUNT(*) AS n FROM audit_events WHERE operation_id=?')
        .bind(created.operation_id)
        .first(),
    ).toEqual({ n: 1 });
  });

  it('does not count failed generations toward any quota or usage and preserves other workspaces', async () => {
    const f = await fixture(),
      second = await workspace(f.key);
    const r = await resource(f.key, f.workspace, 'sites');
    const failed = await generation(r, [90]);
    await db.prepare("UPDATE product_generations SET state='failed' WHERE id=?").bind(failed.resource_id).run();
    await db
      .prepare(
        "UPDATE entitlement_versions SET storage_bytes_limit=5,storage_workspace_bytes_limit=5,storage_global_bytes_limit=5 WHERE policy_version='free-v1'",
      )
      .run();
    await generation(r, [5]);
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: 5, preparing_bytes: 5, verified_bytes: 0 });
    expect((await usage(f.key)).workspaces).toContainEqual({
      workspace_id: second,
      attributed_bytes: 0,
      preparing_bytes: 0,
      verified_bytes: 0,
    });
  });

  it('keeps account quotas across workspaces and rolls back rejected bytes, version and audit together', async () => {
    const f = await fixture(),
      second = await workspace(f.key);
    const first = await resource(f.key, f.workspace, 'bucket'),
      target = await resource(f.key, second, 'sites');
    await generation(first, [6]);
    await db.prepare("UPDATE entitlement_versions SET storage_bytes_limit=10 WHERE policy_version='free-v1'").run();
    const payload = await generationPayload(target, [5]);
    const response = await create(target, payload);
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({
      error: { code: 'QUOTA_EXCEEDED', message: expect.stringContaining('account storage') },
    });
    expect(await db.prepare('SELECT version FROM product_resources WHERE id=?').bind(target.id).first()).toEqual({
      version: 1,
    });
    expect(
      await db
        .prepare('SELECT 1 FROM commands WHERE account_id=? AND idempotency_key=?')
        .bind(account(f.key), payload.idempotency_key)
        .first(),
    ).toBeNull();
    expect(
      await db.prepare('SELECT 1 FROM product_generations WHERE resource_id=?').bind(target.id).first(),
    ).toBeNull();
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: 6 });
  });

  it('enforces workspace bytes across projects without charging a different workspace', async () => {
    const f = await fixture(),
      second = await workspace(f.key);
    const a = await resource(f.key, f.workspace, 'bucket'),
      b = await resource(f.key, f.workspace, 'sites');
    const c = await resource(f.key, second, 'sites');
    await db
      .prepare("UPDATE entitlement_versions SET storage_workspace_bytes_limit=10 WHERE policy_version='free-v1'")
      .run();
    await generation(a, [6]);
    const response = await create(b, await generationPayload(b, [5]));
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: { message: expect.stringContaining('workspace storage') } });
    await generation(c, [5]);
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: 11 });
  });

  it('enforces global capacity across accounts without attributing their bytes to one another', async () => {
    const f = await fixture(),
      other = await fixture('62');
    const a = await resource(f.key, f.workspace, 'bucket'),
      b = await resource(other.key, other.workspace, 'bucket');
    await db
      .prepare("UPDATE entitlement_versions SET storage_global_bytes_limit=10 WHERE policy_version='free-v1'")
      .run();
    await generation(a, [6]);
    const response = await create(b, await generationPayload(b, [5]));
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: { message: expect.stringContaining('global limit') } });
    expect(await usage(other.key)).toMatchObject({ attributed_bytes: 0 });
  });

  it('rejects cross-account registration and queries without creating attribution', async () => {
    const f = await fixture(),
      other = await fixture('62');
    const r = await resource(f.key, f.workspace, 'bucket');
    expect((await create(r, await generationPayload(r, [10]), other.key)).status).toBe(404);
    expect((await post(other.key, '/usage/query', 'usage.query', {}, account(f.key))).status).toBe(401);
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: 0 });
    expect(await usage(other.key)).toMatchObject({ attributed_bytes: 0 });
  });

  it('retains verified history once per generation rather than counting Site channels', async () => {
    const f = await fixture(),
      r = await resource(f.key, f.workspace, 'sites');
    const g = await generation(r, [5]);
    await command(await post(f.key, '/generations/' + g.resource_id + '/verify', 'generations.verify', fields(1)));
    const release = await command(
      await post(f.key, '/sites/' + r.id + '/releases', 'sites.releases.create', {
        ...fields(2),
        label: 'v1',
        generation_id: g.resource_id,
      }),
    );
    for (const branch of ['main', 'preview'])
      await command(
        await post(f.key, '/sites/' + r.id + '/activate', 'sites.activate', {
          ...fields(0),
          branch,
          release_id: release.resource_id,
        }),
      );
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: 5, preparing_bytes: 0, verified_bytes: 5 });
    await generation(r, [7]);
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: 12, preparing_bytes: 7, verified_bytes: 5 });
  });

  it('counts the scoped AppForge backup document once, retaining unknown publication liability', async () => {
    const f = await backupFixture();
    expect(f.size).toBeLessThan(1_000_000);
    expect(
      await command(
        await post(f.key, '/appforge/releases/' + f.release.resource_id + '/backup', 'appforge.backup', f.payload),
        202,
      ),
    ).toEqual(f.result);
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: f.size, preparing_bytes: f.size, verified_bytes: 0 });
    expect(JSON.parse((await audit(f.result.operation_id))!.redacted_detail)).toEqual({ storage_bytes: f.size });
    await db.batch([
      db.prepare("UPDATE forge_backup_jobs SET phase='attempted' WHERE command_id=?").bind(f.result.operation_id),
      db.prepare("UPDATE commands SET status='failed' WHERE id=?").bind(f.result.operation_id),
    ]);
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: f.size, preparing_bytes: f.size });
    await db
      .prepare("UPDATE forge_backup_jobs SET phase='verified' WHERE command_id=?")
      .bind(f.result.operation_id)
      .run();
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: f.size, preparing_bytes: 0, verified_bytes: f.size });
    await db
      .prepare("UPDATE entitlement_versions SET storage_bytes_limit=? WHERE policy_version='free-v1'")
      .bind(f.size)
      .run();
    expect((await create(f.r, await generationPayload(f.r, [1]))).status).toBe(429);
    const rejectedBackup = await post(
      f.key,
      '/appforge/releases/' + f.release.resource_id + '/backup',
      'appforge.backup',
      fields(1),
    );
    expect(rejectedBackup.status).toBe(429);
    expect(
      await db.prepare('SELECT COUNT(*) AS n FROM forge_backup_jobs WHERE account_id=?').bind(account(f.key)).first(),
    ).toEqual({ n: 1 });
  });

  it('attributes collaborator backups to the storage owner through publication and quota checks', async () => {
    const f = await backupFixture(),
      collaborator = await fixture('62');
    await db
      .prepare(
        "INSERT INTO access_members(scope,resource_id,account_id,role,role_since,version) VALUES('workspace',?,?,'collaborator',unixepoch(),1)",
      )
      .bind(f.workspace, account(collaborator.key))
      .run();
    const delegated = await command(
      await post(
        collaborator.key,
        '/appforge/releases/' + f.release.resource_id + '/backup',
        'appforge.backup',
        fields(1),
      ),
      202,
    );
    expect(
      await db
        .prepare(
          'SELECT c.account_id AS actor_account,j.account_id AS storage_account FROM commands c JOIN forge_backup_jobs j ON j.command_id=c.id WHERE c.id=?',
        )
        .bind(delegated.operation_id)
        .first(),
    ).toEqual({ actor_account: account(collaborator.key), storage_account: account(f.key) });
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: 2 * f.size, preparing_bytes: 2 * f.size });
    expect(await usage(collaborator.key)).toMatchObject({ attributed_bytes: 0 });
    await db.batch([
      db.prepare("UPDATE forge_backup_jobs SET phase='attempted' WHERE command_id=?").bind(delegated.operation_id),
      db.prepare("UPDATE commands SET status='failed' WHERE id=?").bind(delegated.operation_id),
    ]);
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: 2 * f.size, preparing_bytes: 2 * f.size });
    await db
      .prepare("UPDATE forge_backup_jobs SET phase='verified' WHERE command_id=?")
      .bind(delegated.operation_id)
      .run();
    expect(await usage(f.key)).toMatchObject({
      attributed_bytes: 2 * f.size,
      preparing_bytes: f.size,
      verified_bytes: f.size,
      workspaces: [{ workspace_id: f.workspace, attributed_bytes: 2 * f.size }],
    });
    for (const [limit, message] of [
      ['storage_bytes_limit', 'account storage'],
      ['storage_workspace_bytes_limit', 'workspace storage'],
      ['storage_global_bytes_limit', 'global limit'],
    ]) {
      await db
        .prepare(`UPDATE entitlement_versions SET ${limit}=? WHERE policy_version='free-v1'`)
        .bind(2 * f.size)
        .run();
      const response = await post(
        collaborator.key,
        '/appforge/releases/' + f.release.resource_id + '/backup',
        'appforge.backup',
        fields(1),
      );
      expect(response.status).toBe(429);
      expect(await response.json()).toMatchObject({ error: { message: expect.stringContaining(message!) } });
      await db
        .prepare(`UPDATE entitlement_versions SET ${limit}=10000000 WHERE policy_version='free-v1'`)
        .run();
    }
    expect(await db.prepare('SELECT COUNT(*) AS n FROM forge_backup_jobs').first()).toEqual({ n: 2 });
  });

  it.each(['unknown', 'verified'] as const)(
    'attributes %s renewal publication to the storage owner of a collaborator generation',
    async (outcome) => {
      const f = await fixture(),
        collaborator = await fixture('62'),
        r = await resource(f.key, f.workspace, 'bucket');
      await db
        .prepare(
          "INSERT INTO access_members(scope,resource_id,account_id,role,role_since,version) VALUES('workspace',?,?,'collaborator',unixepoch(),1)",
        )
        .bind(f.workspace, account(collaborator.key))
        .run();
      const g = await command(await create(r, await generationPayload(r, [11]), collaborator.key));
      await command(
        await post(collaborator.key, '/generations/' + g.resource_id + '/verify', 'generations.verify', fields(1)),
      );
      await command(
        await post(collaborator.key, '/bucket/' + r.id + '/activate', 'bucket.activate', {
          ...fields(0),
          generation_id: g.resource_id,
        }),
      );
      await db
        .prepare(
          "INSERT INTO meter_policies VALUES(?,'storage_bytes','irys-devnet','STORAGE_CREDIT',1,10000000,'fixture',1)",
        )
        .bind(account(f.key))
        .run();
      const contents = [{ path: 'index.html', locator: 'renewed-content-fixture', sha256: 'a'.repeat(64), size: 11 }];
      const port: StorageRenewalPort = {
        network: 'irys-devnet',
        prepare: async () => ({
          contents,
          manifestSha256: await sha256(new TextEncoder().encode(canonicalize(contents))),
        }),
        writeReceipt: async () => {
          expect(await usage(f.key)).toMatchObject({ attributed_bytes: 22, preparing_bytes: 11, verified_bytes: 11 });
          expect(await usage(collaborator.key)).toMatchObject({ attributed_bytes: 0 });
          if (outcome === 'unknown') throw new Error('Publication may have succeeded; reconcile without a retry');
          return { receiptRef: 'fixture-renewal-receipt' };
        },
        readback: async () => ({ evidenceRef: 'fixture-renewal-readback' }),
        verify: async () => {},
      };
      const result = await renewStorageGenerations(db, port, {
        owner: 'storage-attribution-fixture',
        now: Math.floor(Date.now() / 1000) + 53 * 86400,
        limit: 1,
      });
      expect(result).toEqual({ claimed: 1, activated: outcome === 'verified' ? 1 : 0, failed: outcome === 'unknown' ? 1 : 0 });
      expect(
        await db
          .prepare(
            'SELECT c.account_id AS actor_account,v.account_id AS storage_account,j.state FROM storage_renewal_jobs j JOIN commands c ON c.id=j.generation_id JOIN reservations v ON v.command_id=c.id WHERE j.source_generation_id=?',
          )
          .bind(g.resource_id)
          .first(),
      ).toEqual({
        actor_account: account(collaborator.key),
        storage_account: account(f.key),
        state: outcome === 'unknown' ? 'outcome_unknown' : 'verified',
      });
      expect(await usage(f.key)).toMatchObject({
        attributed_bytes: 22,
        preparing_bytes: outcome === 'unknown' ? 11 : 0,
        verified_bytes: outcome === 'unknown' ? 11 : 22,
        workspaces: [{ workspace_id: f.workspace, attributed_bytes: 22 }],
      });
      expect(await usage(collaborator.key)).toMatchObject({ attributed_bytes: 0 });
      await db.prepare("UPDATE entitlement_versions SET storage_bytes_limit=22 WHERE policy_version='free-v1'").run();
      expect((await create(r, await generationPayload(r, [1]), collaborator.key)).status).toBe(429);
    },
  );

  it('releases attribution for a cancelled backup that never attempted publication', async () => {
    const f = await backupFixture();
    await db.prepare("UPDATE commands SET status='cancelled' WHERE id=?").bind(f.result.operation_id).run();
    expect(await usage(f.key)).toMatchObject({ attributed_bytes: 0 });
  });

  it('requires recovery review for Site storage even without a Bucket active-generation pointer', async () => {
    const f = await fixture(),
      recovery = await key('63'),
      r = await resource(f.key, f.workspace, 'sites');
    await generation(r, [100 * 1024 * 1024 + 1]);
    await command(
      await post(f.key, '/accounts/' + account(f.key) + '/recovery/configure', 'accounts.recovery.configure', {
        expected_version: 1,
        recovery_public_key: recovery.public_key,
      }),
    );
    const pending = await command(
      await post(
        recovery,
        '/accounts/' + account(f.key) + '/recovery/request',
        'accounts.recovery.request',
        {
          expected_version: 1,
        },
        account(f.key),
      ),
      202,
    );
    expect(
      await db
        .prepare('SELECT admin_review_required FROM recovery_requests WHERE id=?')
        .bind(pending.resource_id)
        .first(),
    ).toEqual({ admin_review_required: 1 });
    expect(await audit(pending.operation_id)).toMatchObject({ account_id: account(f.key) });
  });
});
