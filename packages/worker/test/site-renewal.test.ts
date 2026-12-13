import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { sha256, canonicalize } from '@permahub/shared';
import { renewStorageGenerations, type StorageRenewalPort } from '../src/modules/products/reconciliation';
import { resolveActiveGeneration } from '../src/modules/products/serving';
import { Hono } from 'hono';
import { privateKey, fromBase64, hex, type KeyFile } from '@permahub/shared';
import { signV2Envelope, type CommandResult } from '@permahub/shared/contracts/v2';
import { createProductsRouter } from '../src/modules/products/router';
import type { ProductPorts } from '../src/modules/products/domain';
import { v2Router } from '../src/modules/control-plane/router';
import { createExecutionContext, waitOnExecutionContext, fetchMock } from 'cloudflare:test';
import worker from '../src/index';
import type { Env } from '../src/core';
const db = env.CONTROL_DB.withSession('first-primary');
const runtime = { ...env, CONTROL_ENVIRONMENT: 'local' as const } as Env & { CONTROL_DB: D1Database };
const makeApp = (ports: ProductPorts = {}) =>
  new Hono<{ Bindings: Env }>()
    .route(
      '/api/v2',
      createProductsRouter({
        verifyGeneration: async (input) => ({
          manifestSha256: input.manifestSha256,
          evidenceRef: 'fixture',
          verifiedAt: Math.floor(Date.now() / 1000),
        }),
        ...ports,
      }),
    )
    .route('/api/v2', v2Router);
type App = ReturnType<typeof makeApp>;

async function key(seed = '31'): Promise<KeyFile> {
  const private_key = seed.repeat(32),
    jwk = await crypto.subtle.exportKey('jwk', await privateKey(private_key));
  return { version: 1, algorithm: 'ed25519', private_key, public_key: hex(fromBase64(jwk.x!)) };
}
const acct = (k: KeyFile) => `acct_${k.public_key}`;
async function post(app: App, k: KeyFile, path: string, action: string, payload: Record<string, unknown>) {
  const e = await signV2Envelope(
    k,
    { path: `/api/v2${path}`, action, environment: 'local', account_id: acct(k), key_id: `key_${k.public_key}` },
    payload,
  );
  return app.request(
    `https://api.permahub.click${e.path}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(e) },
    runtime,
  );
}
const fields = (expected_version: number) => ({ expected_version, idempotency_key: crypto.randomUUID() });
async function result(response: Response, status = 201): Promise<CommandResult> {
  expect(response.status, await response.clone().text()).toBe(status);
  return response.json() as Promise<CommandResult>;
}
async function setup(kind: 'bucket' | 'sites' | 'fullstack' | 'appforge', app = makeApp(), seed = '31') {
  const k = await key(seed),
    claim = await result(
      await post(app, k, '/accounts/claim', 'accounts.claim', {
        ...fields(0),
        legacy_owner: `ed25519:${k.public_key}`,
        workspace_name: 'Test',
      }),
    );
  const project = await result(
    await post(app, k, '/projects', 'projects.create', {
      ...fields(1),
      workspace_id: claim.resource_id,
      slug: 'test',
      kind,
    }),
  );
  const path = { bucket: '/bucket', sites: '/sites', fullstack: '/services', appforge: '/appforge/apps' }[kind],
    action = {
      bucket: 'bucket.create',
      sites: 'sites.create',
      fullstack: 'services.create',
      appforge: 'appforge.apps.create',
    }[kind];
  const resource = await result(
    await post(app, k, path, action, { ...fields(1), project_id: project.resource_id, name: 'Test resource' }),
  );
  return { k, app, id: resource.resource_id, project: project.resource_id };
}

async function fixture(app = makeApp()) {
  const f = await setup('sites', app);
  const create = async (locator: string, version: number, verify = true) => {
    const g = await result(
      await post(f.app, f.k, '/sites/' + f.id + '/generations', 'sites.generations.create', {
        ...fields(version),
        network: 'irys-devnet',
        contents: [
          {
            path: 'index.html',
            locator,
            sha256: await sha256(new TextEncoder().encode(locator)),
            size: locator.length,
          },
        ],
      }),
    );
    if (verify)
      await result(
        await post(f.app, f.k, '/generations/' + g.resource_id + '/verify', 'generations.verify', fields(1)),
      );
    return g.resource_id;
  };
  const g1 = await create('A'.repeat(43), 1);
  const release = (
    await result(
      await post(f.app, f.k, '/sites/' + f.id + '/releases', 'sites.releases.create', {
        ...fields(2),
        label: 'v1',
        generation_id: g1,
      }),
    )
  ).resource_id;
  await result(
    await post(f.app, f.k, '/sites/' + f.id + '/activate', 'sites.activate', {
      ...fields(0),
      branch: 'main',
      release_id: release,
    }),
  );
  await db
    .prepare('UPDATE site_channels SET fqdn=? WHERE site_id=?')
    .bind('renewal-fixture.permahub.click', f.id)
    .run();
  const channel = await db.prepare('SELECT * FROM site_channels WHERE site_id=?').bind(f.id).first();
  const path = '/sites/' + f.id + '/releases/' + release + '/renew';
  const renew = (g: string, version = 1, k = f.k) =>
    post(f.app, k, path, 'sites.renew', { ...fields(version), new_generation_id: g });
  const read = async () => {
    const gateway = 'https://renewal-assets.fixture';
    fetchMock.activate();
    fetchMock.disableNetConnect();
    for (const letter of ['A', 'B'])
      fetchMock
        .get(gateway)
        .intercept({ path: '/' + letter.repeat(43) })
        .reply(200, letter.repeat(43))
        .persist();
    const ctx = createExecutionContext();
    const response = await worker.fetch(
      new Request('https://renewal-fixture.permahub.click/'),
      { ...runtime, IRYS_DEVNET_GATEWAY: gateway },
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(200);
    return response.text();
  };
  return { ...f, g1, release, create, renew, read, channel, path };
}

describe('Site renewal (PH-23)', () => {
  it('backward compatibility: serving works without pointer', async () => {
    const f = await fixture();
    await db.prepare('DELETE FROM site_release_active_generations WHERE release_id=?').bind(f.release).run();
    expect(await f.read()).toBe('A'.repeat(43));
  });
  it('renewal changes bytes and preserves release identity and binding', async () => {
    const f = await fixture();
    expect(await f.read()).toBe('A'.repeat(43));
    const g2 = await f.create('B'.repeat(43), 3);
    const payload = { ...fields(1), new_generation_id: g2 };
    const renewed = await result(await post(f.app, f.k, f.path, 'sites.renew', payload));
    expect(await result(await post(f.app, f.k, f.path, 'sites.renew', payload))).toEqual(renewed);
    expect(await db.prepare('SELECT generation_id FROM site_releases WHERE id=?').bind(f.release).first()).toEqual({
      generation_id: f.g1,
    });
    expect(
      await db
        .prepare('SELECT generation_id,version FROM site_release_active_generations WHERE release_id=?')
        .bind(f.release)
        .first(),
    ).toEqual({ generation_id: g2, version: 2 });
    expect(await f.read()).toBe('B'.repeat(43));
    expect(await db.prepare('SELECT * FROM site_channels WHERE site_id=?').bind(f.id).first()).toEqual(f.channel);
    const audit = await db
      .prepare("SELECT redacted_detail FROM audit_events WHERE operation_id=? AND event_type='site.renewal.activated'")
      .bind(renewed.operation_id)
      .first<{ redacted_detail: string }>();
    expect(JSON.parse(audit!.redacted_detail)).toEqual({ old_generation_id: f.g1, new_generation_id: g2 });
    expect((await f.renew(f.g1, 1)).status).toBe(409);
  });
  it('logical rollback preserves the renewed physical generation', async () => {
    const f = await fixture(),
      g2 = await f.create('B'.repeat(43), 3);
    await result(await f.renew(g2));
    await db
      .prepare(
        "INSERT INTO storage_renewal_jobs(source_generation_id,generation_id,owner,state,created_at) VALUES(?,?,?,'verified',1)",
      )
      .bind(f.g1, g2, 'fixture')
      .run();
    await result(
      await post(f.app, f.k, '/sites/' + f.id + '/rollback', 'sites.rollback', {
        ...fields(1),
        branch: 'main',
        release_id: f.release,
      }),
    );
    expect(await f.read()).toBe('B'.repeat(43));
    expect(
      await db
        .prepare('SELECT generation_id,version FROM site_release_active_generations WHERE release_id=?')
        .bind(f.release)
        .first(),
    ).toEqual({ generation_id: g2, version: 2 });
  });
  it('reactivates a logical release using its renewed physical generation', async () => {
    const f = await fixture(),
      g2 = await f.create('B'.repeat(43), 3);
    await result(await f.renew(g2));
    await result(
      await post(f.app, f.k, '/sites/' + f.id + '/activate', 'sites.activate', {
        ...fields(1),
        branch: 'main',
        release_id: f.release,
      }),
    );
    expect(await f.read()).toBe('B'.repeat(43));
    expect(
      await db
        .prepare('SELECT generation_id,version FROM site_release_active_generations WHERE release_id=?')
        .bind(f.release)
        .first(),
    ).toEqual({ generation_id: g2, version: 2 });
    expect(
      await db.prepare('SELECT active_release_id,fqdn,version FROM site_channels WHERE site_id=?').bind(f.id).first(),
    ).toEqual({ active_release_id: f.release, fqdn: 'renewal-fixture.permahub.click', version: 2 });
  });
  it('queries lifetime and active pointer fields from the renewed generation', async () => {
    const oldAt = Math.floor(Date.now() / 1000) - 120;
    let verifiedAt = oldAt;
    const f = await fixture(
      makeApp({
        verifyGeneration: async (input) => ({
          manifestSha256: input.manifestSha256,
          evidenceRef: 'generation-' + input.generationId,
          verifiedAt,
        }),
      }),
    );
    verifiedAt = oldAt + 60;
    const g2 = await f.create('B'.repeat(43), 3);
    await result(await f.renew(g2));
    const response = await post(f.app, f.k, '/sites/releases/query', 'sites.releases.query', { resource_id: f.id });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({
      items: [
        {
          id: f.release,
          generation_id: f.g1,
          active_generation_id: g2,
          active_generation_version: 2,
          verified_at: verifiedAt,
          evidence_ref: 'generation-' + g2,
          prepare_due_at: verifiedAt + 52 * 86400,
          cycle_due_at: verifiedAt + 56 * 86400,
        },
      ],
    });
  });
  it.each(['activate', 'rollback'] as const)('fences physical renewal during trusted %s readback', async (action) => {
    let race: (() => Promise<void>) | undefined;
    const app = makeApp({
      verifyGeneration: async (input) => {
        await race?.();
        return {
          manifestSha256: input.manifestSha256,
          evidenceRef: 'activation-race',
          verifiedAt: Math.floor(Date.now() / 1000),
        };
      },
    });
    const f = await fixture(app),
      g2 = await f.create('B'.repeat(43), 3);
    race = async () => {
      await result(await f.renew(g2));
    };
    const response = await post(f.app, f.k, '/sites/' + f.id + '/' + action, 'sites.' + action, {
      ...fields(1),
      branch: 'main',
      release_id: f.release,
    });
    expect(response.status, await response.clone().text()).toBe(409);
    expect(await db.prepare('SELECT * FROM site_channels WHERE site_id=?').bind(f.id).first()).toEqual(f.channel);
    expect(await f.read()).toBe('B'.repeat(43));
    expect(
      await db
        .prepare('SELECT generation_id,version FROM site_release_active_generations WHERE release_id=?')
        .bind(f.release)
        .first(),
    ).toEqual({ generation_id: g2, version: 2 });
  });
  it('rejects new releases and activation using an already renewed source generation', async () => {
    const f = await fixture(),
      g2 = await f.create('B'.repeat(43), 3);
    const staleRelease = await result(
      await post(f.app, f.k, '/sites/' + f.id + '/releases', 'sites.releases.create', {
        ...fields(4),
        label: 'stale',
        generation_id: f.g1,
      }),
    );
    await result(await f.renew(g2));
    await db
      .prepare(
        "INSERT INTO storage_renewal_jobs(source_generation_id,generation_id,owner,state,created_at) VALUES(?,?,?,'verified',1)",
      )
      .bind(f.g1, g2, 'fixture')
      .run();
    const createResponse = await post(f.app, f.k, '/sites/' + f.id + '/releases', 'sites.releases.create', {
      ...fields(5),
      label: 'expired-source',
      generation_id: f.g1,
    });
    expect(createResponse.status, await createResponse.clone().text()).toBe(409);
    const activation = await post(f.app, f.k, '/sites/' + f.id + '/activate', 'sites.activate', {
      ...fields(1),
      branch: 'main',
      release_id: staleRelease.resource_id,
    });
    expect(activation.status, await activation.clone().text()).toBe(409);
    const restore = await f.renew(f.g1, 2);
    expect(restore.status, await restore.clone().text()).toBe(409);
    expect(await db.prepare('SELECT * FROM site_channels WHERE site_id=?').bind(f.id).first()).toEqual(f.channel);
    expect(await f.read()).toBe('B'.repeat(43));
  });
  it('renewal rejects unverified generation without changing pointer', async () => {
    const f = await fixture(),
      g3 = await f.create('C'.repeat(43), 3, false);
    expect((await f.renew(g3)).status).toBe(422);
    expect(
      await db
        .prepare('SELECT generation_id,version FROM site_release_active_generations WHERE release_id=?')
        .bind(f.release)
        .first(),
    ).toEqual({ generation_id: f.g1, version: 1 });
  });
  it('renewal rejects cross-account access', async () => {
    const f = await fixture(),
      other = await setup('sites', makeApp(), '32');
    expect((await f.renew(f.g1, 1, other.k)).status).toBe(404);
    expect(
      await db
        .prepare('SELECT generation_id,version FROM site_release_active_generations WHERE release_id=?')
        .bind(f.release)
        .first(),
    ).toEqual({ generation_id: f.g1, version: 1 });
  });
});
const schedulerContents = [{ path: 'index.html', locator: 'x'.repeat(43), sha256: 'c'.repeat(64), size: 2 }];
const schedulerNext = schedulerContents.map((c) => ({ ...c, locator: 'y'.repeat(43) }));
async function schedulerPrepared(contents = schedulerNext) {
  return { contents, manifestSha256: await sha256(new TextEncoder().encode(canonicalize(contents))) };
}
async function schedulerFixture(withPointer = true) {
  const { manifestSha256 } = await schedulerPrepared(schedulerContents);
  await db.batch([
    db.prepare("INSERT INTO accounts VALUES('site-account','active',1,1)"),
    db
      .prepare("INSERT INTO account_keys VALUES('site-key','site-account',?,'owner','active',1,NULL)")
      .bind('e'.repeat(64)),
    db.prepare("INSERT INTO workspaces VALUES('site-workspace','site-account','Test','active',1,1)"),
    db.prepare(
      "INSERT INTO projects VALUES('site-project','site-account','site-workspace','test','sites','active',1,1)",
    ),
    db.prepare("INSERT INTO product_resources VALUES('site-resource','site-account','site-project','site','Test',1,1)"),
    db.prepare(
      "INSERT INTO meter_policies VALUES('site-account','storage_bytes','irys-devnet','STORAGE_CREDIT',1,10,'fixture',1)",
    ),
    db.prepare(
      "INSERT INTO commands(id,account_id,key_id,auth_version,type,idempotency_key,request_hash,resource_id,resource_version,status,result,created_at) VALUES('site-command','site-account','site-key',1,'sites.generations.create','test','hash','site-old',1,'succeeded','{}',1)",
    ),
    db
      .prepare(
        "INSERT INTO product_generations VALUES('site-old','site-account','site-resource',NULL,'preparing','site-assets','irys-devnet',?,1,1,NULL,NULL,NULL,NULL)",
      )
      .bind(manifestSha256),
    db
      .prepare("INSERT INTO product_generation_contents VALUES('site-old','index.html',?,?,2)")
      .bind('x'.repeat(43), 'c'.repeat(64)),
    db.prepare(
      "UPDATE product_generations SET state='verified',version=2,verified_at=1,evidence_ref='old',prepare_due_at=200,cycle_due_at=100 WHERE id='site-old'",
    ),
    db.prepare(
      "INSERT INTO site_releases VALUES('site-release','site-account','site-resource','site-old','v1',1,'site-key')",
    ),
    db.prepare(
      "INSERT INTO site_channels(site_id,account_id,branch,active_release_id,version,route_state,fqdn) VALUES('site-resource','site-account','main','site-release',1,'active','renewal-fixture.permahub.click')",
    ),
    db.prepare(
      "INSERT INTO site_channels(site_id,account_id,branch,active_release_id,version,route_state) VALUES('site-resource','site-account','preview','site-release',1,'active')",
    ),
  ]);
  if (withPointer)
    await db.prepare("INSERT INTO site_release_active_generations VALUES('site-release','site-old',1,'1')").run();
}
function schedulerPort(overrides: Partial<StorageRenewalPort> = {}) {
  const calls: string[] = [];
  const port: StorageRenewalPort = {
    network: 'irys-devnet',
    prepare: async () => {
      calls.push('prepare');
      return schedulerPrepared();
    },
    writeReceipt: async () => {
      calls.push('writeReceipt');
      return { receiptRef: 'fixture-receipt' };
    },
    readback: async () => {
      calls.push('readback');
      return { evidenceRef: 'fixture-readback' };
    },
    verify: async () => {
      calls.push('verify');
    },
    ...overrides,
  };
  return { port, calls };
}
const scheduledRenewal = (port: StorageRenewalPort, now = 100, owner = 'fixture') =>
  renewStorageGenerations(db, port, { owner, now });
async function schedulerPointers() {
  return (
    await db
      .prepare('SELECT release_id,generation_id,version FROM site_release_active_generations ORDER BY release_id')
      .all<{ release_id: string; generation_id: string; version: number }>()
  ).results;
}
async function schedulerChannels() {
  return (await db.prepare('SELECT * FROM site_channels ORDER BY branch').all()).results;
}
async function schedulerJob() {
  return db
    .prepare(
      "SELECT generation_id,state,owner,receipt_ref FROM storage_renewal_jobs WHERE source_generation_id='site-old'",
    )
    .first<{ generation_id: string; state: string; owner: string; receipt_ref: string | null }>();
}
async function addSchedulerRelease() {
  await db.batch([
    db.prepare(
      "INSERT INTO site_releases VALUES('site-release-2','site-account','site-resource','site-old','v2',2,'site-key')",
    ),
    db.prepare("INSERT INTO site_release_active_generations VALUES('site-release-2','site-old',1,'2')"),
    db.prepare(
      "INSERT INTO site_channels(site_id,account_id,branch,active_release_id,version,route_state) VALUES('site-resource','site-account','second','site-release-2',1,'active')",
    ),
  ]);
}
async function expectNoSchedulerActivation(expectedPointers: Awaited<ReturnType<typeof schedulerPointers>>) {
  expect(await schedulerPointers()).toEqual(expectedPointers);
  expect((await db.prepare('SELECT id FROM product_generations ORDER BY id').all()).results).toEqual([
    { id: 'site-old' },
  ]);
  expect(
    (await db.prepare("SELECT id FROM audit_events WHERE event_type='site.renewal.activated'").all()).results,
  ).toEqual([]);
}

describe('Site renewal scheduler (PH-23)', () => {
  it.each([false, true])(
    'renews all channels without changing releases or FQDNs (pointer: %s)',
    async (withPointer) => {
      await schedulerFixture(withPointer);
      await db
        .prepare(
          "UPDATE entitlement_versions SET storage_bytes_limit=4,storage_workspace_bytes_limit=4,storage_global_bytes_limit=4 WHERE policy_version='free-v1'",
        )
        .run();
      await addSchedulerRelease();
      const channels = await schedulerChannels();
      const releases = (await db.prepare('SELECT * FROM site_releases ORDER BY id').all()).results;
      const { port, calls } = schedulerPort();
      expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 1, failed: 0 });
      const resolved = await resolveActiveGeneration(env, 'site-resource', 'site-account', 'site-release');
      expect(resolved?.assets).toEqual(schedulerNext);
      expect(await schedulerChannels()).toEqual(channels);
      expect((await db.prepare('SELECT * FROM site_releases ORDER BY id').all()).results).toEqual(releases);
      expect(await schedulerPointers()).toEqual([
        { release_id: 'site-release', generation_id: resolved!.id, version: withPointer ? 2 : 1 },
        { release_id: 'site-release-2', generation_id: resolved!.id, version: 2 },
      ]);
      expect(await schedulerJob()).toMatchObject({ generation_id: resolved!.id, state: 'verified' });
      expect(calls).toEqual(['prepare', 'writeReceipt', 'readback', 'verify']);
      expect(await scheduledRenewal(port)).toEqual({ claimed: 0, activated: 0, failed: 0 });
      expect(
        await db.prepare("SELECT created_at,manifest_sha256 FROM product_generations WHERE id='site-old'").first(),
      ).toEqual({ created_at: 1, manifest_sha256: (await schedulerPrepared(schedulerContents)).manifestSha256 });
      expect(await db.prepare('SELECT used,reserved FROM usage_counters').first()).toEqual({ used: 2, reserved: 0 });
      expect(
        (
          await db
            .prepare('SELECT source_kind,SUM(bytes) AS bytes FROM storage_byte_attribution GROUP BY source_kind')
            .all()
        ).results,
      ).toEqual([{ source_kind: 'generation', bytes: 4 }]);
    },
  );

  it('renews resource and release pointers to one successor when they share a source', async () => {
    await schedulerFixture();
    await db
      .prepare("INSERT INTO product_active_generations VALUES('site-resource','site-account','site-old',1,NULL)")
      .run();
    // Both scheduler deadlines are due; one source must consume one publication.
    const { port, calls } = schedulerPort();
    expect(await scheduledRenewal(port, 200)).toEqual({ claimed: 1, activated: 1, failed: 0 });
    const job = await schedulerJob();
    expect(await db.prepare('SELECT generation_id,version FROM product_active_generations').first()).toEqual({
      generation_id: job!.generation_id,
      version: 2,
    });
    expect(await schedulerPointers()).toEqual([
      { release_id: 'site-release', generation_id: job!.generation_id, version: 2 },
    ]);
    expect(calls).toEqual(['prepare', 'writeReceipt', 'readback', 'verify']);
  });

  it('audits resource-only renewal once without activating inactive Site releases', async () => {
    await schedulerFixture();
    await db.batch([
      db.prepare("UPDATE site_channels SET route_state='inactive'"),
      db.prepare("INSERT INTO product_active_generations VALUES('site-resource','site-account','site-old',1,NULL)"),
    ]);
    const pointers = await schedulerPointers();
    expect(await scheduledRenewal(schedulerPort().port)).toEqual({ claimed: 1, activated: 1, failed: 0 });
    expect(await schedulerPointers()).toEqual(pointers);
    expect((await db.prepare('SELECT event_type,resource_id,redacted_detail FROM audit_events').all()).results).toEqual(
      [
        {
          event_type: 'storage.renew.activated',
          resource_id: 'site-resource',
          redacted_detail: canonicalize({
            old_generation_id: 'site-old',
            new_generation_id: (await schedulerJob())!.generation_id,
            storage_bytes: 2,
          }),
        },
      ],
    );
  });

  it.each(['prepare', 'verify'] as const)('fences an additional active release introduced during %s', async (stage) => {
    await schedulerFixture();
    const { port, calls } = schedulerPort(
      stage === 'prepare'
        ? {
            prepare: async () => {
              await addSchedulerRelease();
              return schedulerPrepared();
            },
          }
        : { verify: addSchedulerRelease },
    );
    expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 0, failed: 1 });
    expect(calls.includes('writeReceipt')).toBe(stage === 'verify');
    expect((await schedulerPointers()).map((p) => p.generation_id)).toEqual(['site-old', 'site-old']);
    expect(await schedulerJob()).toMatchObject({ state: stage === 'prepare' ? 'failed' : 'outcome_unknown' });
    if (stage === 'prepare') expect(await db.prepare('SELECT id FROM reservations').first()).toBeNull();
    else
      expect(await db.prepare('SELECT state,consumed FROM reservations').first()).toEqual({
        state: 'settled',
        consumed: 2,
      });
  });

  it.each(['prepare', 'verify'] as const)('fences a changed release pointer during %s atomically', async (stage) => {
    await schedulerFixture();
    await addSchedulerRelease();
    const pointers = await schedulerPointers();
    const race = async () => {
      await db
        .prepare("UPDATE site_release_active_generations SET version=version+1 WHERE release_id='site-release-2'")
        .run();
    };
    const { port, calls } = schedulerPort(
      stage === 'prepare'
        ? {
            prepare: async () => {
              await race();
              return schedulerPrepared();
            },
          }
        : { verify: race },
    );
    expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 0, failed: 1 });
    await expectNoSchedulerActivation(
      pointers.map((p) => ({ ...p, version: p.version + (p.release_id === 'site-release-2' ? 1 : 0) })),
    );
    expect(calls.includes('writeReceipt')).toBe(stage === 'verify');
    expect(await schedulerJob()).toMatchObject({ state: stage === 'prepare' ? 'failed' : 'outcome_unknown' });
  });

  it.each(['prepare', 'verify'] as const)('fences deactivated channels during %s', async (stage) => {
    await schedulerFixture();
    const pointers = await schedulerPointers();
    const deactivate = async () => {
      await db.prepare("UPDATE site_channels SET route_state='inactive'").run();
    };
    const { port, calls } = schedulerPort(
      stage === 'prepare'
        ? {
            prepare: async () => {
              await deactivate();
              return schedulerPrepared();
            },
          }
        : { verify: deactivate },
    );
    expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 0, failed: 1 });
    await expectNoSchedulerActivation(pointers);
    expect(calls.includes('writeReceipt')).toBe(stage === 'verify');
  });

  it.each(['storage_bytes_limit', 'storage_workspace_bytes_limit', 'storage_global_bytes_limit'] as const)(
    'enforces %s before publication and at activation',
    async (column) => {
      await schedulerFixture();
      const pointers = await schedulerPointers();
      const { port, calls } = schedulerPort();
      await db.prepare(`UPDATE entitlement_versions SET ${column}=3 WHERE policy_version='free-v1'`).run();
      expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 0, failed: 1 });
      expect(calls).toEqual(['prepare']);
      await expectNoSchedulerActivation(pointers);
      expect(await db.prepare('SELECT id FROM reservations').first()).toBeNull();
    },
  );
  it.each(['storage_bytes_limit', 'storage_workspace_bytes_limit', 'storage_global_bytes_limit'] as const)(
    'rolls back activation when %s changes after publication',
    async (column) => {
      await schedulerFixture();
      const pointers = await schedulerPointers();
      const { port } = schedulerPort({
        verify: async () => {
          await db.prepare(`UPDATE entitlement_versions SET ${column}=3 WHERE policy_version='free-v1'`).run();
        },
      });
      expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 0, failed: 1 });
      await expectNoSchedulerActivation(pointers);
      expect(await schedulerJob()).toMatchObject({ state: 'outcome_unknown', receipt_ref: 'fixture-receipt' });
      expect(await db.prepare('SELECT used,reserved FROM usage_counters').first()).toEqual({ used: 2, reserved: 0 });
    },
  );

  it.each(['prepare', 'writeReceipt', 'readback', 'verify'] as const)(
    'preserves serving and publication liability when %s fails',
    async (stage) => {
      await schedulerFixture();
      const pointers = await schedulerPointers(),
        channels = await schedulerChannels();
      const failure = async (): Promise<never> => {
        throw new Error('fixture failure');
      };
      const { port, calls } = schedulerPort({ [stage]: failure });
      expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 0, failed: 1 });
      await expectNoSchedulerActivation(pointers);
      expect(await schedulerChannels()).toEqual(channels);
      expect(await schedulerJob()).toMatchObject({ state: stage === 'prepare' ? 'failed' : 'outcome_unknown' });
      const reservation = await db.prepare('SELECT state,consumed FROM reservations').first();
      expect(reservation).toEqual(stage === 'prepare' ? null : { state: 'held', consumed: null });
      const attribution = (
        await db
          .prepare(
            "SELECT source_id,account_id,workspace_id,project_id,resource_id,bytes FROM storage_byte_attribution WHERE source_kind='renewal'",
          )
          .all()
      ).results;
      expect(attribution).toEqual(
        stage === 'prepare'
          ? []
          : [
              {
                source_id: (await schedulerJob())!.generation_id,
                account_id: 'site-account',
                workspace_id: 'site-workspace',
                project_id: 'site-project',
                resource_id: 'site-resource',
                bytes: 2,
              },
            ],
      );
      const publicationsBeforeRetry = calls.filter((call) => call === 'writeReceipt').length;
      // Only a lost write acknowledgement without a lookup capability is held
      // for manual reconciliation. Preparation/readback failures remain due.
      expect(await scheduledRenewal(port, 300, 'retry')).toEqual(
        stage === 'writeReceipt'
          ? { claimed: 0, activated: 0, failed: 0 }
          : { claimed: 1, activated: 0, failed: 1 },
      );
      expect(calls.filter((call) => call === 'writeReceipt')).toHaveLength(publicationsBeforeRetry);
      await expectNoSchedulerActivation(pointers);
    },
  );

  it.each(['writeReceipt', 'verify'] as const)(
    'fences a claim lost during %s without overwriting its new owner',
    async (stage) => {
      await schedulerFixture();
      const pointers = await schedulerPointers();
      const loseClaim = async () => {
        await db.prepare("UPDATE storage_renewal_jobs SET owner='other' WHERE source_generation_id='site-old'").run();
      };
      const { port, calls } = schedulerPort(
        stage === 'writeReceipt'
          ? {
              writeReceipt: async () => {
                await loseClaim();
                return { receiptRef: 'stale-receipt' };
              },
            }
          : { verify: loseClaim },
      );
      expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 0, failed: 1 });
      await expectNoSchedulerActivation(pointers);
      expect(await schedulerJob()).toMatchObject({
        owner: 'other',
        state: 'publishing',
        receipt_ref: stage === 'writeReceipt' ? null : 'fixture-receipt',
      });
      expect(calls.includes('readback')).toBe(stage === 'verify');
    },
  );

  it.each(['prepare', 'verify'] as const)('fences policy revocation during %s', async (stage) => {
    await schedulerFixture();
    const pointers = await schedulerPointers();
    const revoke = async () => {
      await db.prepare("UPDATE meter_policies SET approved_by=NULL WHERE account_id='site-account'").run();
    };
    const { port, calls } = schedulerPort(
      stage === 'prepare'
        ? {
            prepare: async () => {
              await revoke();
              return schedulerPrepared();
            },
          }
        : { verify: revoke },
    );
    expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 0, failed: 1 });
    expect(calls.includes('writeReceipt')).toBe(stage === 'verify');
    await expectNoSchedulerActivation(pointers);
  });

  it('cannot claim the same source twice while another scheduler is preparing', async () => {
    await schedulerFixture();
    const { port } = schedulerPort({
      prepare: async () => {
        const other = schedulerPort();
        expect(await scheduledRenewal(other.port, 100, 'other')).toEqual({ claimed: 0, activated: 0, failed: 0 });
        expect(other.calls).toEqual([]);
        return schedulerPrepared();
      },
    });
    expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 1, failed: 0 });
    expect(await db.prepare('SELECT COUNT(*) AS count FROM storage_renewal_jobs').first()).toEqual({ count: 1 });
  });

  it('renews the next physical generation on a later cycle with the original release identity', async () => {
    await schedulerFixture();
    await db
      .prepare(
        "UPDATE entitlement_versions SET storage_bytes_limit=6,storage_workspace_bytes_limit=6,storage_global_bytes_limit=6 WHERE policy_version='free-v1'",
      )
      .run();
    const channels = await schedulerChannels();
    const sources: string[] = [];
    const { port } = schedulerPort({
      prepare: async ({ id }) => {
        sources.push(id);
        return schedulerPrepared(
          schedulerNext.map((c) => ({ ...c, locator: (sources.length === 1 ? 'y' : 'z').repeat(43) })),
        );
      },
    });
    expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 1, failed: 0 });
    const first = (await schedulerJob())!.generation_id;
    const nextCycle = 100 + 52 * 86400;
    expect(await scheduledRenewal(port, nextCycle)).toEqual({ claimed: 1, activated: 1, failed: 0 });
    const pointer = (await schedulerPointers())[0]!;
    expect(pointer.version).toBe(3);
    expect(pointer.generation_id).not.toBe(first);
    expect(sources).toEqual(['site-old', first]);
    expect(
      await db
        .prepare('SELECT predecessor_id,created_at,prepare_due_at,cycle_due_at FROM product_generations WHERE id=?')
        .bind(pointer.generation_id)
        .first(),
    ).toEqual({
      predecessor_id: first,
      created_at: nextCycle,
      prepare_due_at: nextCycle + 52 * 86400,
      cycle_due_at: nextCycle + 56 * 86400,
    });
    expect(await schedulerChannels()).toEqual(channels);
    expect(await db.prepare("SELECT generation_id FROM site_releases WHERE id='site-release'").first()).toEqual({
      generation_id: 'site-old',
    });
    expect(await db.prepare('SELECT used,reserved FROM usage_counters').first()).toEqual({ used: 4, reserved: 0 });
    expect(
      (await db.prepare("SELECT key_id,auth_version,status FROM commands WHERE type='storage.renew'").all()).results,
    ).toEqual([
      { key_id: 'site-key', auth_version: 1, status: 'succeeded' },
      { key_id: 'site-key', auth_version: 1, status: 'succeeded' },
    ]);
  });

  it('leaves inactive releases sharing a source untouched', async () => {
    await schedulerFixture();
    await db.batch([
      db.prepare(
        "INSERT INTO site_releases VALUES('site-inactive','site-account','site-resource','site-old','inactive',2,'site-key')",
      ),
      db.prepare("INSERT INTO site_release_active_generations VALUES('site-inactive','site-old',7,'1')"),
      db.prepare(
        "INSERT INTO site_channels(site_id,account_id,branch,active_release_id,version,route_state) VALUES('site-resource','site-account','inactive','site-inactive',1,'inactive')",
      ),
    ]);
    const channels = await schedulerChannels();
    expect(await scheduledRenewal(schedulerPort().port)).toEqual({ claimed: 1, activated: 1, failed: 0 });
    expect(
      await db
        .prepare("SELECT generation_id,version FROM site_release_active_generations WHERE release_id='site-inactive'")
        .first(),
    ).toEqual({ generation_id: 'site-old', version: 7 });
    expect(await schedulerChannels()).toEqual(channels);
    expect(
      (
        await db
          .prepare("SELECT resource_id,redacted_detail FROM audit_events WHERE event_type='site.renewal.activated'")
          .all()
      ).results,
    ).toEqual([
      {
        resource_id: 'site-release',
        redacted_detail: canonicalize({
          old_generation_id: 'site-old',
          new_generation_id: (await schedulerJob())!.generation_id,
          storage_bytes: 2,
        }),
      },
    ]);
  });

  it.each(['missing-path', 'digest-changed', 'duplicate-path', 'manifest-mismatch'] as const)(
    'rejects invalid prepared contents (%s) before publication',
    async (failure) => {
      await schedulerFixture();
      const pointers = await schedulerPointers();
      const contents =
        failure === 'missing-path'
          ? []
          : failure === 'digest-changed'
            ? schedulerNext.map((c) => ({ ...c, sha256: 'd'.repeat(64) }))
            : failure === 'duplicate-path'
              ? [...schedulerNext, ...schedulerNext]
              : schedulerNext;
      const { port, calls } = schedulerPort({
        prepare: async () => {
          const prepared = await schedulerPrepared(contents);
          return failure === 'manifest-mismatch' ? { ...prepared, manifestSha256: 'f'.repeat(64) } : prepared;
        },
      });
      expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 0, failed: 1 });
      expect(calls).toEqual([]);
      await expectNoSchedulerActivation(pointers);
      expect(await db.prepare('SELECT id FROM reservations').first()).toBeNull();
      expect(await schedulerJob()).toMatchObject({ state: 'failed', receipt_ref: null });
    },
  );

  it.each(['receipt', 'readback'] as const)('holds liability when %s evidence is missing', async (missing) => {
    await schedulerFixture();
    const pointers = await schedulerPointers();
    const { port } = schedulerPort(
      missing === 'receipt'
        ? { writeReceipt: async () => ({ receiptRef: '' }) }
        : { readback: async () => ({ evidenceRef: '' }) },
    );
    expect(await scheduledRenewal(port)).toEqual({ claimed: 1, activated: 0, failed: 1 });
    await expectNoSchedulerActivation(pointers);
    expect(await schedulerJob()).toMatchObject({ state: 'outcome_unknown' });
    expect(await db.prepare('SELECT state,consumed FROM reservations').first()).toEqual({
      state: 'held',
      consumed: null,
    });
  });

  it('selects no inactive or not-yet-due Site generations', async () => {
    await schedulerFixture();
    const { port, calls } = schedulerPort();
    expect(await scheduledRenewal(port, 99)).toEqual({ claimed: 0, activated: 0, failed: 0 });
    await db.prepare("UPDATE site_channels SET route_state='inactive'").run();
    expect(await scheduledRenewal(port, 200)).toEqual({ claimed: 0, activated: 0, failed: 0 });
    expect(calls).toEqual([]);
  });
});
