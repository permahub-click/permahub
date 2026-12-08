import { env } from 'cloudflare:test';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { fromBase64, hex, privateKey, type KeyFile } from '@permahub/shared';
import { signV2Envelope, type CommandResult } from '@permahub/shared/contracts/v2';
import { buildRequestSchema, encode, hashJSON, OCI_MANIFEST, provenanceSigningBytes, sha256, validateTarArchive, type BuildFetch, type BuildRequest, type Digest, type Provenance, type PublisherTrust } from '@permahub/builds';
import { policy, sourceLimits, tar } from '../../builds/test/fixtures';
import { applyTrustedBuildObservation, createBuildsRouter, dispatchBuildEvent, reconcileBuild, type BuildPipeline } from '../src/modules/builds';
import { v2Router } from '../src/modules/control-plane/router';
import { claimOutbox, type OutboxEvent } from '../src/modules/control-plane/delivery';
import { dispatchPendingBuilds, type ConsumerEnv } from '../src/modules/control-plane/consumers';
import type { Env } from '../src/core';

const runtime = { ...env, CONTROL_ENVIRONMENT: 'local' as const } as Env & { CONTROL_DB: D1Database };
const db = runtime.CONTROL_DB;
const session = () => db.withSession('first-primary');
const makeApp = (pipeline?: BuildPipeline) => new Hono<{ Bindings: Env }>().route('/api/v2', createBuildsRouter({ pipeline })).route('/api/v2', v2Router);
type App = ReturnType<typeof makeApp>;
const fields = (version: number) => ({ expected_version: version, idempotency_key: crypto.randomUUID() });
const account = (key: KeyFile) => `acct_${key.public_key}`;
const seconds = () => Math.floor(Date.now() / 1000);
async function key(seed = '61'): Promise<KeyFile> {
  const private_key = seed.repeat(32); const jwk = await crypto.subtle.exportKey('jwk', await privateKey(private_key));
  return { version: 1, algorithm: 'ed25519', private_key, public_key: hex(fromBase64(jwk.x!)) };
}
async function envelope(k: KeyFile, path: string, action: string, payload: Record<string, unknown>) {
  return signV2Envelope(k, { path: `/api/v2${path}`, action, environment: 'local', account_id: account(k), key_id: `key_${k.public_key}` }, payload);
}
async function post(app: App, k: KeyFile, path: string, action: string, payload: Record<string, unknown>) {
  const signed = await envelope(k, path, action, payload);
  return app.request(`https://api.permahub.click${signed.path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(signed) }, runtime);
}
async function result(response: Response, status = 201): Promise<CommandResult> { expect(response.status, await response.clone().text()).toBe(status); return response.json(); }
async function count(table: string) { return (await db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())!.n; }
async function setup(app = makeApp(), seed = '61') {
  const k = await key(seed);
  const claim = await result(await post(app, k, '/accounts/claim', 'accounts.claim', { ...fields(0), legacy_owner: `ed25519:${k.public_key}`, workspace_name: 'Build fixture' }));
  const project = await result(await post(app, k, '/projects', 'projects.create', { ...fields(1), workspace_id: claim.resource_id, slug: 'builds', kind: 'fullstack' }));
  const bytes = tar([{ path: 'Dockerfile', content: 'FROM scratch' }, { path: 'bun.lock', content: 'locked' }]);
  const archive = await validateTarArchive(bytes, sourceLimits);
  const sourcePayload = { ...fields(1), project_id: project.resource_id, archive_ref: 'owned-source-fixture', content_sha256: archive.archive_sha256, archive_bytes: archive.archive_bytes, expanded_bytes: archive.expanded_bytes, entries_sha256: archive.entries_sha256, commit_sha: 'a'.repeat(40) };
  const source = await result(await post(app, k, '/sources', 'sources.create', sourcePayload));
  const config = { context_path: '.', definition_path: 'Dockerfile', definition_sha256: await sha256(encode('FROM scratch')), lockfile_path: 'bun.lock', lockfile_sha256: await sha256(encode('locked')), platform: 'linux/amd64' };
  const configPayload = { ...fields(2), project_id: project.resource_id, config, recipe_version: 'reviewed1', recipe_sha256: `sha256:${'b'.repeat(64)}`, builder_image_sha256: `sha256:${'c'.repeat(64)}` };
  const configuration = await result(await post(app, k, '/build-configs', 'builds.configs.create', configPayload));
  return { app, k, project: project.resource_id, source: source.resource_id, config: configuration.resource_id, sourcePayload, configPayload, bytes };
}
type Setup = Awaited<ReturnType<typeof setup>>;
function buildPayload(f: Setup, version = 3) { return { ...fields(version), project_id: f.project, source_snapshot_id: f.source, config_id: f.config, deadline_at: new Date(Date.now() + 50_000).toISOString() }; }
async function query(app: App, k: KeyFile, path: string, action: string, payload: Record<string, unknown> = {}) {
  const response = await post(app, k, path, action, payload); expect(response.status, await response.clone().text()).toBe(200);
  return response.json() as Promise<{ items: Record<string, unknown>[]; next_cursor: string | null }>;
}
async function approve(k: KeyFile, maxAccount = 2, maxGlobal = 5) {
  await db.prepare("INSERT INTO build_policies(account_id,version,policy_json,policy_sha256,approved_by,approved_at,max_account_concurrency,max_global_concurrency,status) VALUES(?,?,?,?,?,?,?,?,'active')").bind(account(k), policy.version, JSON.stringify(policy), await hashJSON(policy), policy.approved_by, seconds(), maxAccount, maxGlobal).run();
  await db.prepare("INSERT INTO meter_policies VALUES(?,'build_wall_ms','isolated-builder','COMPUTE_CREDIT',1,1000000,'test-fixture',?)").bind(account(k), seconds()).run();
}
async function event(buildId: string, type = 'builds.submit'): Promise<OutboxEvent> {
  const events = await claimOutbox(session(), `fixture-${crypto.randomUUID()}`, 60, 100);
  const found = events.find(item => item.resource_id === buildId && item.type === type); expect(found).toBeDefined(); return found!;
}
async function request(buildId: string): Promise<BuildRequest> {
  const row = await db.prepare('SELECT request_json FROM source_builds WHERE id=?').bind(buildId).first<{ request_json: string }>(); return buildRequestSchema.parse(JSON.parse(row!.request_json));
}
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
async function fixturePipeline() {
  const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']) as CryptoKeyPair;
  const blobs = new Map<Digest, Uint8Array>(); const actions: string[] = [];
  const trust: PublisherTrust = { publisher_id: 'fixture-publisher', key_id: 'fixture-provenance', public_key: pair.publicKey, registry_repository: 'registry.example/project', scanner_versions: ['fixture-scanner'], required_retention_until: new Date(Date.now() + 3_600_000).toISOString() };
  let handler: ((action: string, request: BuildRequest, payload: Record<string, unknown>) => Promise<Response>) | null = null;
  const observation = async (r: BuildRequest, state = 'queued') => ({ schema_version: 1, build_id: r.build_id, operation_id: r.operation_id, request_sha256: await hashJSON(r), observed_at: new Date().toISOString(), state, reason_code: state === 'unknown' ? 'OUTCOME_UNKNOWN' : null });
  const pipeline: BuildPipeline = { configuration: { policy, builder: { endpoint: 'https://builder.fixture.invalid', audience: 'fixture-builder', isolation_review_ref: 'fixture-isolation-review', recipes: [{ version: 'reviewed1', recipe_sha256: `sha256:${'b'.repeat(64)}`, builder_image_sha256: `sha256:${'c'.repeat(64)}` }], async credential(scope) { expect(scope.account_id).toMatch(/^acct_/); return 'scoped-fixture-token'; } }, publisher: trust,
    registry: { async readByDigest(repository, digest, options) { expect(repository).toBe(trust.registry_repository); const bytes = blobs.get(digest); if (!bytes || bytes.length > options.maxBytes) throw new Error('Fixture content unavailable'); return bytes.slice(); } },
    fetch: (async (_url, init) => {
      expect(init?.redirect).toBe('error'); expect((init?.headers as Record<string, string>).authorization).toBe('Bearer scoped-fixture-token');
      const payload = JSON.parse(String(init?.body)) as Record<string, unknown>; const r = buildRequestSchema.parse(payload.request); const action = String(payload.action); actions.push(action);
      if (handler) return handler(action, r, payload);
      return json(await observation(r, action === 'cancel' ? 'cancelled' : 'queued'));
    }) as BuildFetch },
    async authorizeBuild() { return 'owned-build-capability-fixture'; },
    async verifySource(input) { return { evidence_ref: 'owned-source-verified-fixture', source_sha256: input.source.content_sha256, entries_sha256: input.source.entries_sha256, config_sha256: input.config_sha256, archive_bytes: input.source.archive_bytes, expanded_bytes: input.source.expanded_bytes, verified_at: new Date().toISOString() }; },
  };
  const store = async (bytes: Uint8Array) => { const digest = await sha256(bytes); blobs.set(digest, bytes); return { digest, size: bytes.length }; };
  async function sign(provenance: Provenance) { return { schema_version: 1, state: 'completed', provenance, key_id: trust.key_id, signature: btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, provenanceSigningBytes(provenance).slice())))) }; }
  async function completed(r: BuildRequest) {
    const layer = await store(encode('fixture-opaque-layer'));
    const config = await store(encode(JSON.stringify({ os: 'linux', architecture: 'amd64', rootfs: { type: 'layers', diff_ids: [layer.digest] } })));
    const manifest = await store(encode(JSON.stringify({ schemaVersion: 2, mediaType: OCI_MANIFEST, config: { ...config, mediaType: 'application/vnd.oci.image.config.v1+json' }, layers: [{ ...layer, mediaType: 'application/vnd.oci.image.layer.v1.tar' }] })));
    const provenance: Provenance = { schema_version: 1, build_id: r.build_id, operation_id: r.operation_id, account_id: r.account_id, project_id: r.project_id, request_sha256: await hashJSON(r), source_sha256: r.source.content_sha256, source_commit_sha: r.source.commit_sha, config_sha256: r.config_sha256, definition_sha256: r.config.definition_sha256, lockfile_sha256: r.config.lockfile_sha256, recipe_sha256: r.recipe_sha256, builder_image_sha256: r.builder_image_sha256, platform: r.config.platform, output_sha256: manifest.digest, manifest_sha256: manifest.digest, registry_ref: `${trust.registry_repository}@${manifest.digest}`, media_type: OCI_MANIFEST, publisher_id: trust.publisher_id, scanner_version: trust.scanner_versions[0]!, scan_result: 'passed', policy_version: policy.version, started_at: r.created_at, finished_at: new Date().toISOString(), pull_verified_at: new Date().toISOString(), retention_until: new Date(Date.now() + 86_400_000).toISOString() };
    return { provenance, response: await sign(provenance), layer };
  }
  return { pipeline, actions, blobs, trust, observation, completed, sign, setHandler(value: typeof handler) { handler = value; } };
}
async function admitted() {
  const fixture = await fixturePipeline(); const f = await setup(makeApp(fixture.pipeline)); await approve(f.k);
  const payload = buildPayload(f); const build = await result(await post(f.app, f.k, '/builds', 'builds.create', payload), 202);
  return { ...fixture, ...f, payload, build, request: await request(build.resource_id) };
}

describe('Worker owned source/build integration with D1 and signed commands', () => {
  it('dispatches delegated builds with actor authorization and storage-owner billing, then rejects revoked readiness', async () => {
    const pipeline = await fixturePipeline();
    const f = await setup(makeApp(pipeline.pipeline));
    const delegate = await setup(f.app, '64');
    await approve(f.k);
    const project = await db
      .prepare('SELECT workspace_id FROM projects WHERE id=?')
      .bind(f.project)
      .first<{ workspace_id: string }>();
    await db
      .prepare(
        "INSERT INTO access_members(scope,resource_id,account_id,role,role_since,version) VALUES('workspace',?,?,'collaborator',?,1)",
      )
      .bind(project!.workspace_id, account(delegate.k), seconds())
      .run();
    const build = await result(await post(f.app, delegate.k, '/builds', 'builds.create', buildPayload(f)), 202);
    expect(
      await db.prepare('SELECT account_id FROM commands WHERE id=?').bind(build.operation_id).first(),
    ).toMatchObject({ account_id: account(delegate.k) });
    expect(
      await db.prepare('SELECT account_id FROM source_builds WHERE id=?').bind(build.resource_id).first(),
    ).toMatchObject({ account_id: account(f.k) });
    const dispatched = await dispatchBuildEvent(session(), await event(build.resource_id), pipeline.pipeline);
    expect(dispatched.dispatch_state).toBe('submitted');
    expect(pipeline.actions).toEqual(['submit']);
    await db
      .prepare('UPDATE access_members SET removed_at=?,version=version+1 WHERE resource_id=? AND account_id=?')
      .bind(seconds(), project!.workspace_id, account(delegate.k))
      .run();
    const completed = await pipeline.completed(await request(build.resource_id));
    await expect(
      applyTrustedBuildObservation(session(), build.resource_id, 2, completed.response, pipeline.pipeline),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await count('build_artifacts')).toBe(0);
  });
  it('fences deleted workspace builds before remote submission', async () => {
    const f = await admitted();
    const project = await db
      .prepare('SELECT workspace_id FROM projects WHERE id=?')
      .bind(f.project)
      .first<{ workspace_id: string }>();
    await db
      .prepare(
        "INSERT INTO resource_deletions(kind,resource_id,deletion_id,deleted_at,restore_until,deleted_by,restore_owner,status,version) VALUES('workspace',?,?,?,?,?,?,'deleted',1)",
      )
      .bind(project!.workspace_id, 'deleted-workspace', seconds(), seconds() + 28 * 86400, account(f.k), account(f.k))
      .run();
    await expect(dispatchBuildEvent(session(), await event(f.build.resource_id), f.pipeline)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(f.actions).toEqual([]);
  });
  it('persists useful immutable metadata without configured providers or approved limits', async () => {
    const f = await setup();
    const sources = await query(f.app, f.k, '/sources/query', 'sources.query'); const configs = await query(f.app, f.k, '/build-configs/query', 'builds.configs.query');
    expect(sources.items[0]).toMatchObject({ id: f.source, verification_state: 'unverified', version: 1, archive_ref: 'owned-source-fixture' });
    expect(configs.items[0]).toMatchObject({ id: f.config, config: f.configPayload.config, config_sha256: await hashJSON(f.configPayload.config) });
    await expect(db.prepare("UPDATE build_source_snapshots SET archive_ref='other' WHERE id=?").bind(f.source).run()).rejects.toThrow();
    await expect(db.prepare("UPDATE build_configurations SET config_json='{}' WHERE id=?").bind(f.config).run()).rejects.toThrow();
    expect(await count('source_builds')).toBe(0); expect(await count('reservations')).toBe(0);
    expect(await count('audit_events')).toBe(4); expect(await count('outbox')).toBe(4);
    expect((await post(f.app, f.k, '/sources', 'sources.create', { ...f.sourcePayload, ...fields(3), url: 'https://arbitrary.internal/source' })).status).toBe(400);
    expect((await post(f.app, f.k, '/build-configs', 'builds.configs.create', { ...f.configPayload, ...fields(3), config: { ...f.configPayload.config, definition_path: '../escape' } })).status).toBe(422);
  });
  it('fails build admission clearly without policy/provider and leaves commands, quotas and outbox unchanged', async () => {
    const f = await setup(); const before = await count('commands'); const p = buildPayload(f);
    expect(await (await post(f.app, f.k, '/builds', 'builds.create', p)).json()).toMatchObject({ error: { code: 'POLICY_UNCONFIGURED' } });
    await approve(f.k);
    expect(await (await post(f.app, f.k, '/builds', 'builds.create', p)).json()).toMatchObject({ error: { code: 'DEPENDENCY_UNAVAILABLE' } });
    expect(await count('commands')).toBe(before); expect(await count('outbox')).toBe(before); expect(await count('source_builds')).toBe(0); expect(await count('reservations')).toBe(0);
  });
  it('admits only approved pipeline work, reserves atomically and dispatches through authenticated client', async () => {
    const f = await admitted(); expect(f.actions).toEqual([]);
    expect(await count('source_builds')).toBe(1); expect(await count('reservations')).toBe(1); expect(await count('reconcile_jobs')).toBe(1);
    expect(await (await post(f.app, f.k, '/builds', 'builds.create', f.payload)).json()).toEqual(f.build);
    const rows = await query(f.app, f.k, '/builds/query', 'builds.query');
    expect(rows.items[0]).toMatchObject({ id: f.build.resource_id, state: 'queued', dispatch_state: 'created', cancel_requested: false, image: null });
    expect(JSON.stringify(rows)).not.toContain('owned-build-capability-fixture'); expect(JSON.stringify(rows)).not.toContain('scoped-fixture-token');
    const row = await dispatchBuildEvent(session(), await event(f.build.resource_id), f.pipeline);
    expect(row.state).toBe('queued'); expect(row.dispatch_state).toBe('submitted'); expect(row.observation_sequence).toBe(1); expect(f.actions).toEqual(['submit']);
    expect((await db.prepare('SELECT reserved FROM usage_counters').first<{ reserved: number }>())!.reserved).toBeGreaterThan(0);
    expect(await count('inbox')).toBe(1);
  });
  it('scheduled build consumer submits an authorized D1 build and persists the builder phase', async () => {
    const f = await admitted();
    const dispatched = await dispatchPendingBuilds(session(), { BUILD_PIPELINE: f.pipeline } as ConsumerEnv, { limit: 10, now: seconds() });
    expect(dispatched).toMatchObject({ claimed: 1, submitted: 1, running: 0 });
    expect(f.actions).toEqual(['submit']);
    expect(await db.prepare('SELECT dispatch_state,state FROM source_builds WHERE id=?').bind(f.build.resource_id).first())
      .toMatchObject({ dispatch_state: 'submitted', state: 'queued' });
    expect(await db.prepare("SELECT delivered_at FROM outbox WHERE command_id=? AND type='builds.submit'").bind(f.build.operation_id).first())
      .toMatchObject({ delivered_at: expect.any(Number) });
  });
  it('PH-21 persists created, authorized, submitted, running and completed dispatch phases', async () => {
    const f = await admitted();
    f.setHandler(async () => {
      expect((await db.prepare('SELECT dispatch_state FROM source_builds WHERE id=?').bind(f.build.resource_id).first<{ dispatch_state: string }>())!.dispatch_state).toBe('authorized');
      return json(await f.observation(f.request));
    });
    expect((await db.prepare('SELECT dispatch_state FROM source_builds WHERE id=?').bind(f.build.resource_id).first<{ dispatch_state: string }>())!.dispatch_state).toBe('created');
    let row = await dispatchBuildEvent(session(), await event(f.build.resource_id), f.pipeline);
    expect(row.dispatch_state).toBe('submitted');
    row = await applyTrustedBuildObservation(session(), f.build.resource_id, 2, await f.observation(f.request, 'building'), f.pipeline);
    expect(row.dispatch_state).toBe('running');
    row = await applyTrustedBuildObservation(session(), f.build.resource_id, 3, await f.observation(f.request, 'failed'), f.pipeline);
    expect(row.dispatch_state).toBe('completed');
  });
  it('rejects missing source, cross-tenant source/config, unknown fields, replay and pagination errors', async () => {
    const f = await setup(); const other = await setup(f.app, '62');
    expect((await query(f.app, other.k, '/sources/query', 'sources.query', { resource_id: f.source })).items).toEqual([]);
    expect((await post(f.app, other.k, '/builds', 'builds.create', { ...buildPayload(other), source_snapshot_id: f.source })).status).toBe(404);
    const signed = await envelope(f.k, '/sources/query', 'sources.query', {});
    const send = () => f.app.request(`https://api.permahub.click${signed.path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(signed) }, runtime);
    expect((await send()).status).toBe(200); expect((await send()).status).toBe(409);
    expect((await post(f.app, f.k, '/sources/query', 'sources.query', { limit: 101 })).status).toBe(400);
    expect((await post(f.app, f.k, '/sources/query', 'sources.query', { cursor: btoa('../bad') })).status).toBe(400);
    for (let i = 0; i < 2; i++) await result(await post(f.app, f.k, '/sources', 'sources.create', { ...f.sourcePayload, ...fields(3 + i), archive_ref: `source-${i}` }));
    const first = await query(f.app, f.k, '/sources/query', 'sources.query', { limit: 2 });
    const next = await query(f.app, f.k, '/sources/query', 'sources.query', { limit: 2, cursor: first.next_cursor });
    expect(first.items).toHaveLength(2); expect(next.items).toHaveLength(1); expect(new Set([...first.items, ...next.items].map(item => item.id)).size).toBe(3);
  });
  it('rejects mismatched source verification and unreviewed recipes before any build reservation', async () => {
    const fixture = await fixturePipeline(); const f = await setup(makeApp(fixture.pipeline)); await approve(f.k); const before = await count('commands');
    const verify = fixture.pipeline.verifySource;
    fixture.pipeline.verifySource = async input => ({ ...await verify(input), source_sha256: `sha256:${'0'.repeat(64)}` });
    expect((await post(f.app, f.k, '/builds', 'builds.create', buildPayload(f))).status).toBe(422);
    fixture.pipeline.verifySource = verify; fixture.pipeline.configuration.builder!.recipes = [];
    expect(await (await post(f.app, f.k, '/builds', 'builds.create', buildPayload(f))).json()).toMatchObject({ error: { code: 'POLICY_REJECTED' } });
    expect(await count('commands')).toBe(before); expect(await count('reservations')).toBe(0); expect(fixture.actions).toEqual([]);
  });
  it('rolls back policy revocation and authorization changes between verification and admission', async () => {
    const fixture = await fixturePipeline(); const f = await setup(makeApp(fixture.pipeline)); await approve(f.k); const verify = fixture.pipeline.verifySource; const before = await count('commands');
    fixture.pipeline.verifySource = async input => { const e = await verify(input); await db.prepare("UPDATE build_policies SET status='disabled' WHERE account_id=?").bind(account(f.k)).run(); return e; };
    expect(await (await post(f.app, f.k, '/builds', 'builds.create', buildPayload(f))).json()).toMatchObject({ error: { code: 'POLICY_UNCONFIGURED' } });
    await db.prepare("UPDATE build_policies SET status='active' WHERE account_id=?").bind(account(f.k)).run();
    fixture.pipeline.verifySource = async input => { const e = await verify(input); await db.prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=?').bind(account(f.k)).run(); return e; };
    expect((await post(f.app, f.k, '/builds', 'builds.create', buildPayload(f))).status).toBe(403);
    expect(await count('commands')).toBe(before); expect(await count('reservations')).toBe(0);
  });
  it('enforces concurrent CAS and approved account/global capacity inside command admission', async () => {
    const fixture = await fixturePipeline(); const f = await setup(makeApp(fixture.pipeline)); await approve(f.k, 1, 1);
    const responses = await Promise.all([post(f.app, f.k, '/builds', 'builds.create', buildPayload(f)), post(f.app, f.k, '/builds', 'builds.create', buildPayload(f))]);
    expect(responses.map(response => response.status).sort()).toEqual([202, 409]);
    const denied = await post(f.app, f.k, '/builds', 'builds.create', buildPayload(f, 4)); expect(denied.status).toBe(429);
    expect(await count('source_builds')).toBe(1); expect(await count('reservations')).toBe(1);
  });
  it('cannot dispatch a revoked command and never executes user source in the Worker', async () => {
    const f = await admitted(); await db.prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=?').bind(account(f.k)).run();
    await expect(dispatchBuildEvent(session(), await event(f.build.resource_id), f.pipeline)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(f.actions).toEqual([]); expect(await count('reservations')).toBe(1);
  });
  it('applies the active global concurrency ceiling across independently owned projects', async () => {
    const fixture = await fixturePipeline(); const app = makeApp(fixture.pipeline);
    const first = await setup(app); const second = await setup(app, '64'); await approve(first.k, 2, 1); await approve(second.k, 2, 5);
    await result(await post(app, first.k, '/builds', 'builds.create', buildPayload(first)), 202);
    const denied = await post(app, second.k, '/builds', 'builds.create', buildPayload(second)); expect(denied.status).toBe(429);
    expect(await count('source_builds')).toBe(1); expect(await count('reservations')).toBe(1);
  });
  it('verifies real publisher signatures and all registry bytes before persistent ready', async () => {
    const f = await admitted(); const completed = await f.completed(f.request);
    const row = await applyTrustedBuildObservation(session(), f.build.resource_id, 1, completed.response, f.pipeline);
    expect(row.state).toBe('ready'); expect(row.provenance_sha256).toBe(await hashJSON(completed.provenance));
    expect(JSON.parse(row.image_json!)).toMatchObject({ registry_ref: completed.provenance.registry_ref, digest: completed.provenance.output_sha256 });
    expect((await db.prepare('SELECT status FROM commands WHERE id=?').bind(f.build.operation_id).first<{ status: string }>())!.status).toBe('succeeded');
    expect(await applyTrustedBuildObservation(session(), f.build.resource_id, 1, completed.response, f.pipeline)).toEqual(row);
    expect(await count('reservations')).toBe(1); // Completion does not fabricate metered usage/refunds.
    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
  });
  it('rejects forged ready, wrong signed provenance, changed registry bytes and stale callbacks', async () => {
    const f = await admitted(); const completed = await f.completed(f.request);
    await expect(applyTrustedBuildObservation(session(), f.build.resource_id, 1, { state: 'ready' }, f.pipeline)).rejects.toThrow();
    await expect(applyTrustedBuildObservation(session(), f.build.resource_id, 1, await f.sign({ ...completed.provenance, source_sha256: `sha256:${'0'.repeat(64)}` }), f.pipeline)).rejects.toThrow();
    const original = f.blobs.get(completed.layer.digest)!; f.blobs.set(completed.layer.digest, encode('corrupt'));
    await expect(applyTrustedBuildObservation(session(), f.build.resource_id, 1, completed.response, f.pipeline)).rejects.toThrow(); f.blobs.set(completed.layer.digest, original);
    const building = await f.observation(f.request, 'building'); await applyTrustedBuildObservation(session(), f.build.resource_id, 2, building, f.pipeline);
    await expect(applyTrustedBuildObservation(session(), f.build.resource_id, 1, await f.observation(f.request), f.pipeline)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    await expect(applyTrustedBuildObservation(session(), f.build.resource_id, 3, await f.observation(f.request), f.pipeline)).rejects.toThrow();
    expect((await query(f.app, f.k, '/builds/query', 'builds.query')).items[0]!.state).toBe('building');
  });
  it('fences late completion before remote cancellation even after spending policy is disabled', async () => {
    const f = await admitted(); const completed = await f.completed(f.request);
    await db.prepare("UPDATE build_policies SET status='disabled' WHERE account_id=?").bind(account(f.k)).run();
    const cancel = await result(await post(f.app, f.k, `/builds/${f.build.resource_id}/cancel`, 'builds.cancel', fields(1)), 202);
    expect((await query(f.app, f.k, '/builds/query', 'builds.query')).items[0]).toMatchObject({ cancel_requested: true, state: 'queued', version: 2 });
    await expect(applyTrustedBuildObservation(session(), f.build.resource_id, 1, completed.response, f.pipeline)).rejects.toMatchObject({ code: 'CONFLICT' });
    const row = await dispatchBuildEvent(session(), await event(f.build.resource_id, 'builds.cancel'), f.pipeline);
    expect(row.state).toBe('cancelled'); expect(f.actions).toEqual(['cancel']);
    expect((await db.prepare('SELECT status FROM commands WHERE id=?').bind(cancel.operation_id).first<{ status: string }>())!.status).toBe('succeeded');
    expect((await db.prepare("SELECT state FROM operation_steps WHERE command_id=? AND step='cancel'").bind(cancel.operation_id).first<{ state: string }>())!.state).toBe('succeeded');
    expect(await count('reservations')).toBe(1);
    await expect(db.prepare('UPDATE source_builds SET cancel_requested=0 WHERE id=?').bind(f.build.resource_id).run()).rejects.toThrow();
  });
  it.each(['failed', 'expired'] as const)('PH-22 cancel returns %s terminal builds without dispatching', async (state) => {
      const f = await admitted();
      await applyTrustedBuildObservation(session(), f.build.resource_id, 1, await f.observation(f.request, state), f.pipeline);
      const before = await db.prepare('SELECT version,cancel_requested FROM source_builds WHERE id=?').bind(f.build.resource_id).first<{ version: number; cancel_requested: number }>();
      const response = await post(f.app, f.k, `/builds/${f.build.resource_id}/cancel`, 'builds.cancel', fields(before!.version));
      expect(response.status, await response.clone().text()).toBe(201);
      expect(await response.json()).toMatchObject({ status: 'succeeded', build_state: state, resource_version: before!.version, outcome: 'already_terminated' });
      expect(await db.prepare('SELECT version,cancel_requested FROM source_builds WHERE id=?').bind(f.build.resource_id).first()).toEqual(before);
      expect(await db.prepare("SELECT 1 FROM operation_steps WHERE command_id IN (SELECT id FROM commands WHERE resource_id=?) AND step='cancel'").bind(f.build.resource_id).first()).toBeNull();
      expect(f.actions).toEqual([]);
  });
  it('PH-22 completes and audits a pending cancel when the build fails first', async () => {
    const f = await admitted();
    await applyTrustedBuildObservation(session(), f.build.resource_id, 1, await f.observation(f.request, 'building'), f.pipeline);
    const cancel = await result(await post(f.app, f.k, '/builds/' + f.build.resource_id + '/cancel', 'builds.cancel', fields(2)), 202);
    const row = await applyTrustedBuildObservation(session(), f.build.resource_id, 2, await f.observation(f.request, 'failed'), f.pipeline);
    expect(row.dispatch_state).toBe('completed');
    const command = await db.prepare('SELECT status,result FROM commands WHERE id=?').bind(cancel.operation_id).first<{ status: string; result: string }>();
    expect(command?.status).toBe('succeeded');
    expect(JSON.parse(command!.result)).toMatchObject({ status: 'succeeded', outcome: 'already_terminated' });
    expect(await db.prepare("SELECT state FROM operation_steps WHERE command_id=? AND step='cancel'").bind(cancel.operation_id).first()).toMatchObject({ state: 'succeeded' });
    const audit = await db.prepare("SELECT event_type,redacted_detail FROM audit_events WHERE operation_id=? AND event_type='build.cancel.auto_completed'").bind(cancel.operation_id).first<{ event_type: string; redacted_detail: string }>();
    expect(audit?.event_type).toBe('build.cancel.auto_completed');
    expect(JSON.parse(audit!.redacted_detail)).toMatchObject({ outcome: 'already_terminated', terminal_status: 'failed' });
  });
  it('PH-21 retries a proven pre-submit verification failure by submitting once', async () => {
    const f = await admitted(); const claimed = await event(f.build.resource_id);
    const verify = f.pipeline.verifySource;
    f.pipeline.verifySource = async () => { throw new Error('fixture verifier unavailable'); };
    await expect(dispatchBuildEvent(session(), claimed, f.pipeline)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(f.actions).toEqual([]);
    f.pipeline.verifySource = verify;
    await dispatchBuildEvent(session(), claimed, f.pipeline);
    expect(f.actions).toEqual(['submit']);
    expect(await db.prepare("SELECT receipt_ref FROM operation_steps WHERE command_id=? AND step='submit-dispatch'").bind(f.build.operation_id).first()).toMatchObject({ receipt_ref: 'attempted' });
  });
  it('PH-21 never resubmits after a transport may have accepted the job', async () => {
    const f = await admitted(); const claimed = await event(f.build.resource_id);
    f.setHandler(async () => json({ state: 'invalid-after-remote-accept' }));
    await dispatchBuildEvent(session(), claimed, f.pipeline).catch(() => undefined);
    expect(await db.prepare("SELECT receipt_ref FROM operation_steps WHERE command_id=? AND step='submit-dispatch'").bind(f.build.operation_id).first()).toMatchObject({ receipt_ref: 'attempted' });
    f.setHandler(null);
    await dispatchBuildEvent(session(), claimed, f.pipeline);
    expect(f.actions).toEqual(['submit', 'query']);
  });
  it('keeps ambiguous submit outcomes unknown and reconciles without automatic resubmission/refund', async () => {
    const f = await admitted(); f.setHandler(async () => new Response('unavailable', { status: 503 }));
    const row = await dispatchBuildEvent(session(), await event(f.build.resource_id), f.pipeline); expect(row.state).toBe('unknown');
    expect((await reconcileBuild(session(), f.build.resource_id, f.pipeline)).state).toBe('unknown'); expect(f.actions).toEqual(['submit', 'query']);
    expect((await db.prepare('SELECT state FROM reservations').first<{ state: string }>())!.state).toBe('held');
    expect((await db.prepare('SELECT state FROM reconcile_jobs').first<{ state: string }>())!.state).toBe('outcome_unknown');
  });
  it('blocks late ready if key authorization or approved policy changed after admission', async () => {
    const f = await admitted(); const completed = await f.completed(f.request);
    await db.prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=?').bind(account(f.k)).run();
    await expect(applyTrustedBuildObservation(session(), f.build.resource_id, 1, completed.response, f.pipeline)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await db.prepare('SELECT state FROM source_builds').first<{ state: string }>())!.state).toBe('queued');
    await db.prepare('UPDATE accounts SET auth_version=auth_version-1 WHERE id=?').bind(account(f.k)).run();
    await db.prepare("UPDATE build_policies SET status='disabled' WHERE account_id=?").bind(account(f.k)).run();
    await expect(applyTrustedBuildObservation(session(), f.build.resource_id, 1, completed.response, f.pipeline)).rejects.toMatchObject({ code: 'POLICY_UNCONFIGURED' });
  });
  it('authenticates private bounded build logs, checks digests, hides other tenants and stops revoked reads', async () => {
    const f = await admitted();
    const other = await setup(f.app, '63');
    const path = `/builds/${f.build.resource_id}/logs/query`;
    const readLogs = (app = f.app, k = f.k) => post(app, k, path, 'builds.logs.query', { cursor: null });
    expect((await readLogs(f.app, other.k)).status).toBe(404);
    expect(f.actions).toEqual([]);

    const lineDigest = await sha256(encode('line\n'));
    const logPage = async (request: BuildRequest, text?: string) => {
      // The chunk must be visible at the page's observation time.
      const observedAt = request.created_at;
      return json({
        schema_version: 1,
        build_id: request.build_id,
        operation_id: request.operation_id,
        request_sha256: await hashJSON(request),
        kind: 'build',
        observed_at: observedAt,
        retention_until: new Date(Date.parse(observedAt) + 60_000).toISOString(),
        state: text === undefined ? 'unavailable' : 'available',
        cursor: null,
        next_cursor: null,
        truncated: false,
        gapped: false,
        chunks: text === undefined ? [] : [{ sequence: 0, timestamp: observedAt, text, sha256: lineDigest }],
      });
    };

    f.setHandler((_action, request) => logPage(request, 'line\n'));
    const response = await readLogs();
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ kind: 'build', chunks: [{ text: 'line\n' }] });

    f.setHandler((_action, request) => logPage(request, 'changed'));
    const corrupt = await readLogs();
    expect(corrupt.status, await corrupt.clone().text()).toBe(422);
    expect(await corrupt.json()).toMatchObject({ error: { code: 'INTEGRITY_MISMATCH', message: 'Log content mismatch' } });
    expect((await readLogs(makeApp())).status).toBe(503);

    f.setHandler(async (_action, request) => {
      await db.prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=?').bind(account(f.k)).run();
      return logPage(request);
    });
    expect((await readLogs()).status).toBe(403);
  });
});
