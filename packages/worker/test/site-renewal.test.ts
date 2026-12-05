import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { sha256, canonicalize } from '@permahub/shared';
import { renewStorageGenerations } from '../src/modules/products/reconciliation';
import { resolveActiveGeneration } from '../src/modules/products/serving';
import { Hono } from 'hono';
import { privateKey, fromBase64, hex, type KeyFile } from '@permahub/shared';
import { signV2Envelope, type CommandResult } from '@permahub/shared/contracts/v2';
import { createProductsRouter } from '../src/modules/products/router';
import { v2Router } from '../src/modules/control-plane/router';
import { createExecutionContext, waitOnExecutionContext, fetchMock } from 'cloudflare:test';
import worker from '../src/index';
import type { Env } from '../src/core';
const db = env.CONTROL_DB.withSession('first-primary');
const runtime = { ...env, CONTROL_ENVIRONMENT: 'local' as const } as Env & { CONTROL_DB: D1Database };
const makeApp = () =>
  new Hono<{ Bindings: Env }>()
    .route(
      '/api/v2',
      createProductsRouter({
        verifyGeneration: async (input) => ({
          manifestSha256: input.manifestSha256,
          evidenceRef: 'fixture',
          verifiedAt: Math.floor(Date.now() / 1000),
        }),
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

async function fixture() {
  const f = await setup('sites');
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
  it('rollback after renewal restores original generation', async () => {
    const f = await fixture(),
      g2 = await f.create('B'.repeat(43), 3);
    await result(await f.renew(g2));
    await result(
      await post(f.app, f.k, '/sites/' + f.id + '/rollback', 'sites.rollback', {
        ...fields(1),
        branch: 'main',
        release_id: f.release,
      }),
    );
    expect(await f.read()).toBe('A'.repeat(43));
    expect(
      await db
        .prepare('SELECT generation_id FROM site_release_active_generations WHERE release_id=?')
        .bind(f.release)
        .first(),
    ).toEqual({ generation_id: f.g1 });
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
it.each([false, true])(
  'Site renewal (PH-23): scheduler claims active release (existing pointer: %s)',
  async (withPointer) => {
    const contents = [{ path: 'index.html', locator: 'x'.repeat(43), sha256: 'c'.repeat(64), size: 2 }];
    const manifest = await sha256(new TextEncoder().encode(canonicalize(contents)));
    await db.batch([
      db.prepare("INSERT INTO accounts VALUES('site-account','active',1,1)"),
      db
        .prepare("INSERT INTO account_keys VALUES('site-key','site-account',?,'owner','active',1,NULL)")
        .bind('e'.repeat(64)),
      db.prepare("INSERT INTO workspaces VALUES('site-workspace','site-account','Test','active',1,1)"),
      db.prepare(
        "INSERT INTO projects VALUES('site-project','site-account','site-workspace','test','sites','active',1,1)",
      ),
      db.prepare(
        "INSERT INTO product_resources VALUES('site-resource','site-account','site-project','site','Test',1,1)",
      ),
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
        .bind(manifest),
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
        "INSERT INTO site_channels(site_id,account_id,branch,active_release_id,version,route_state) VALUES('site-resource','site-account','main','site-release',1,'active')",
      ),
    ]);
    if (withPointer)
      await db.prepare("INSERT INTO site_release_active_generations VALUES('site-release','site-old',1,'1')").run();
    await db
      .prepare(
        "INSERT INTO site_channels(site_id,account_id,branch,active_release_id,version,route_state) VALUES('site-resource','site-account','preview','site-release',1,'active')",
      )
      .run();
    const next = contents.map((c) => ({ ...c, locator: 'y'.repeat(43) }));
    const port = {
      network: 'irys-devnet' as const,
      prepare: async () => ({
        contents: next,
        manifestSha256: await sha256(new TextEncoder().encode(canonicalize(next))),
      }),
      writeReceipt: async () => ({ receiptRef: 'fixture-receipt' }),
      readback: async () => ({ evidenceRef: 'fixture-readback' }),
      verify: async () => {},
    };
    expect(await renewStorageGenerations(db, port, { owner: 'fixture', now: 100 })).toEqual({
      claimed: 1,
      activated: 1,
      failed: 0,
    });
    const resolved = await resolveActiveGeneration(env, 'site-resource', 'site-account', 'site-release');
    expect(resolved?.assets[0]?.locator).toBe('y'.repeat(43));
    expect(
      await db.prepare("SELECT active_release_id,version FROM site_channels WHERE site_id='site-resource'").all(),
    ).toMatchObject({
      results: [
        { active_release_id: 'site-release', version: 1 },
        { active_release_id: 'site-release', version: 1 },
      ],
    });
    expect(
      await db
        .prepare("SELECT generation_id,version FROM site_release_active_generations WHERE release_id='site-release'")
        .first(),
    ).toEqual({ generation_id: resolved!.id, version: withPointer ? 2 : 1 });
    expect(
      await db.prepare("SELECT state FROM storage_renewal_jobs WHERE source_generation_id='site-old'").first(),
    ).toEqual({ state: 'verified' });
    expect(await db.prepare("SELECT generation_id FROM site_releases WHERE id='site-release'").first()).toEqual({
      generation_id: 'site-old',
    });
  },
);
