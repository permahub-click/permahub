import { canonicalize, sha256 } from '@permahub/shared';
import { catalog, rpc, type Env } from '../../core';
import {
  ContractError,
  strictObject,
  commandFields,
  opaqueId,
  type CommandResult,
} from '@permahub/shared/contracts/v2';
import {
  resourceAccount,
  changedOne,
  ControlError,
  executeDomainCommand,
  type ControlContext,
  type SqlGuard,
  type SqlValue,
  type ReservationRequest,
} from '../control-plane/commands';
import * as C from './contracts';
import { initializeBucketGit } from './bucket-git';
import { readbackEvidenceStatements, type ReadbackSummary } from './readback';
import {
  generationStorageGuards,
  previewEscrowGuard,
  previewQuotaGuards,
  productCountQuota,
  repositoryCountQuota,
} from './quota';

type Kind = 'bucket' | 'site' | 'service' | 'forge_app';
type Content = ReturnType<typeof C.content>;
interface Resource {
  id: string;
  account_id: string;
  project_id: string;
  kind: Kind;
  version: number;
}
interface Generation {
  id: string;
  resource_id: string;
  account_id: string;
  state: string;
  version: number;
  manifest_sha256: string;
  content_scope: string;
}
interface ServiceRelease {
  id: string;
  service_id: string;
  image: string;
  digest: string;
  spec_json: string;
  spec_sha256: string;
}
interface Workload {
  id: string;
  service_id: string;
  desired_release_id: string;
  desired_state: string;
  desired_generation: number;
  version: number;
  expires_at: number | null;
  chain_id: string | null;
}
interface ForgeRelease {
  id: string;
  app_id: string;
  metadata_json: string;
  manifest_json: string;
  manifest_sha256: string;
}
export interface VerificationEvidence {
  evidenceRef: string;
  manifestSha256: string;
  verifiedAt: number;
  readbackSummary?: ReadbackSummary;
}
export interface PreviewIntent {
  serviceId: string;
  releaseId: string;
  image: string;
  spec: C.WorkloadSpec;
  expiresAt: number;
  workloadId: string;
  desiredGeneration: number;
}
/** Trusted server ports, never populated from request fields. Admission MUST validate
 * sandbox chain identity, digest/provenance/pullability, finite resource/budget bounds,
 * global/account concurrency and sponsorship; all mutable policy predicates returned
 * as SQL guards are rechecked in the command transaction. No external effects here. */
export interface ProductPorts {
  verifyGeneration?: (input: {
    accountId: string;
    generationId: string;
    manifestSha256: string;
    contents: Content[];
    scope: string;
  }) => Promise<VerificationEvidence>;
  verifyForge?: (input: {
    accountId: string;
    releaseId: string;
    metadata: ReturnType<typeof C.metadata>;
    manifest: ReturnType<typeof C.manifest>;
    manifestSha256: string;
  }) => Promise<VerificationEvidence>;
  /** Independently operated trusted publisher. Only canonical metadata and scoped
   * references are sent; no artifact bytes or caller-selected destination. */
  backupReservationSeconds?: number;
  backupForge?: (input: {
    accountId: string;
    releaseId: string;
    operationId: string;
    mode: 'publish' | 'reconcile';
    network: 'irys-devnet';
    scope: 'metadata-manifest-references';
    document: string;
    contentSha256: string;
    verificationEvidenceRef: string;
  }) => Promise<{
    network: 'irys-devnet';
    locator: string;
    contentSha256: string;
    size: number;
    evidenceRef: string;
    verifiedAt: number;
  } | null>;
  admitPreview?: (
    ctx: ControlContext,
    intent: PreviewIntent,
  ) => Promise<{
    network: 'akash-sandbox';
    chainId: string;
    policyVersion: string;
    artifactEvidenceRef: string;
    guards: SqlGuard[];
    reservations: ReservationRequest[];
  }>;
}
const now = () => Math.floor(Date.now() / 1000);
const hash = async (value: unknown) => sha256(new TextEncoder().encode(canonicalize(value)));
const missing = () => new ControlError('RESOURCE_NOT_FOUND', 404, 'Resource not found');
const unavailable = (message: string) => new ControlError('DEPENDENCY_UNAVAILABLE', 503, message, true);
export function guard(
  name: string,
  predicate: string,
  values: SqlValue[],
  code: SqlGuard['code'] = 'VERSION_CONFLICT',
  status = 409,
  message = 'Resource version changed',
): SqlGuard {
  return { name, predicate, values, code, status, message };
}
function ownerGuard(ctx: ControlContext, id: string, kind: Kind): SqlGuard {
  return guard(
    'resource-owner',
    'EXISTS(SELECT 1 FROM product_resources WHERE id=? AND account_id=? AND kind=?)',
    [id, resourceAccount(ctx), kind],
    'RESOURCE_NOT_FOUND',
    404,
    'Resource not found',
  );
}
function versionGuard(ctx: ControlContext, id: string, version: number): SqlGuard {
  return guard(
    'resource-version',
    'EXISTS(SELECT 1 FROM product_resources WHERE id=? AND account_id=? AND version=?)',
    [id, resourceAccount(ctx), version],
  );
}
function cas(ctx: ControlContext, id: string, version: number, commandId: string): D1PreparedStatement[] {
  return [
    ctx.db
      .prepare('UPDATE product_resources SET version=version+1 WHERE id=? AND account_id=? AND version=?')
      .bind(id, resourceAccount(ctx), version),
    changedOne(ctx, commandId, 'resource-cas'),
  ];
}
async function resource(ctx: ControlContext, id: string, kind: Kind): Promise<Resource> {
  const row = await ctx.db
    .prepare('SELECT * FROM product_resources WHERE id=? AND account_id=? AND kind=?')
    .bind(id, resourceAccount(ctx), kind)
    .first<Resource>();
  if (!row) throw missing();
  return row;
}
async function generation(ctx: ControlContext, id: string): Promise<Generation> {
  const row = await ctx.db
    .prepare('SELECT * FROM product_generations WHERE id=? AND account_id=?')
    .bind(id, resourceAccount(ctx))
    .first<Generation>();
  if (!row) throw missing();
  return row;
}
function evidence(e: VerificationEvidence, expected: string) {
  if (
    e.manifestSha256 !== expected ||
    !e.evidenceRef ||
    e.evidenceRef.length > 512 ||
    !Number.isSafeInteger(e.verifiedAt) ||
    e.verifiedAt > now() + 30 ||
    e.verifiedAt < now() - 300
  )
    throw new ControlError(
      'INTEGRITY_MISMATCH',
      422,
      'Trusted verification evidence does not match the immutable content set or is stale',
    );
}
export async function createProduct(ctx: ControlContext, kind: Kind) {
  const p = C.createResource(ctx.envelope.payload),
    projectKind = { bucket: 'bucket', site: 'sites', service: 'fullstack', forge_app: 'appforge' }[kind];
  return executeDomainCommand(ctx, p, (commandId) => {
    const id = crypto.randomUUID();
    return {
      resourceId: id,
      resourceVersion: 1,
      guards: [
        ...(kind === 'bucket'
          ? [repositoryCountQuota(ctx, p.project_id)]
          : [productCountQuota(ctx, p.project_id, kind)]),
        guard(
          'project-owner',
          "EXISTS(SELECT 1 FROM projects WHERE id=? AND account_id=? AND kind=? AND status='active')",
          [p.project_id, resourceAccount(ctx), projectKind],
          'RESOURCE_NOT_FOUND',
          404,
          'Project not found',
        ),
        guard('project-version', 'EXISTS(SELECT 1 FROM projects WHERE id=? AND account_id=? AND version=?)', [
          p.project_id,
          resourceAccount(ctx),
          p.expected_version,
        ]),
      ],
      statements: [
        ctx.db
          .prepare('UPDATE projects SET version=version+1 WHERE id=? AND account_id=? AND version=?')
          .bind(p.project_id, resourceAccount(ctx), p.expected_version),
        changedOne(ctx, commandId, 'project-cas'),
        ctx.db
          .prepare('INSERT INTO product_resources VALUES(?,?,?,?,?,1,?)')
          .bind(id, resourceAccount(ctx), p.project_id, kind, p.name, now()),
        ...(kind === 'bucket' ? [initializeBucketGit(ctx.db, id, resourceAccount(ctx), now())] : []),
      ],
    };
  });
}
export async function configureBucketGit(ctx: ControlContext, id: string) {
  const p = C.configureBucketGit(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, (commandId) => ({
    resourceId: id,
    resourceVersion: p.expected_version + 1,
    guards: [ownerGuard(ctx, id, 'bucket'), versionGuard(ctx, id, p.expected_version)],
    statements: [
      ...cas(ctx, id, p.expected_version, commandId),
      ctx.db
        .prepare(
          'UPDATE bucket_git SET visibility=?,default_branch=?,version=version+1 WHERE bucket_id=? AND account_id=?',
        )
        .bind(p.visibility, p.default_branch, id, resourceAccount(ctx)),
      changedOne(ctx, commandId, 'bucket-git-config'),
    ],
  }));
}
export async function createGeneration(ctx: ControlContext, id: string, kind: Kind) {
  const p = C.createGeneration(ctx.envelope.payload);
  C.uniquePaths(p.contents);
  if (kind === 'site' && !p.contents.some((c) => c.path === 'index.html'))
    throw new ContractError('payload.contents', 'A site generation requires index.html');
  return executeDomainCommand(ctx, p, async (commandId) => {
    const gen = crypto.randomUUID(),
      scope = kind === 'bucket' ? 'objects' : kind === 'site' ? 'site-assets' : 'metadata-manifest-references';
    const bytes = p.contents.reduce((total, content) => total + content.size, 0);
    const guards = [
      ownerGuard(ctx, id, kind),
      versionGuard(ctx, id, p.expected_version),
      ...generationStorageGuards(resourceAccount(ctx), id, bytes),
    ];
    if (p.predecessor_id)
      guards.push(
        guard(
          'predecessor',
          'EXISTS(SELECT 1 FROM product_generations WHERE id=? AND resource_id=? AND account_id=?)',
          [p.predecessor_id, id, resourceAccount(ctx)],
          'RESOURCE_NOT_FOUND',
          404,
          'Predecessor not found',
        ),
      );
    return {
      resourceId: gen,
      resourceVersion: 1,
      auditDetail: { storage_bytes: bytes },
      guards,
      statements: [
        ...cas(ctx, id, p.expected_version, commandId),
        ctx.db
          .prepare(
            "INSERT INTO product_generations(id,account_id,resource_id,predecessor_id,state,content_scope,network,manifest_sha256,version,created_at) VALUES(?,?,?,?,'preparing',?,'irys-devnet',?,1,?)",
          )
          .bind(
            gen,
            resourceAccount(ctx),
            id,
            p.predecessor_id ?? null,
            scope,
            await hash([...p.contents].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))),
            now(),
          ),
        ...p.contents.map((c) =>
          ctx.db
            .prepare('INSERT INTO product_generation_contents VALUES(?,?,?,?,?)')
            .bind(gen, c.path, c.locator, c.sha256, c.size),
        ),
      ],
    };
  });
}
async function verifyGenerationEvidence(ctx: ControlContext, g: Generation, ports: ProductPorts) {
  if (!ports.verifyGeneration) throw unavailable('Native Irys Devnet readback verification is not configured');
  const result = await ctx.db
    .prepare(
      'SELECT path,locator,content_sha256 AS sha256,size FROM product_generation_contents WHERE generation_id=? ORDER BY path',
    )
    .bind(g.id)
    .all<Content>();
  const contents = result.results.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if ((await hash(contents)) !== g.manifest_sha256)
    throw new ControlError('INTEGRITY_MISMATCH', 422, 'Stored generation contents do not match its immutable manifest');
  const e = await ports.verifyGeneration({
    accountId: resourceAccount(ctx),
    generationId: g.id,
    manifestSha256: g.manifest_sha256,
    contents,
    scope: g.content_scope,
  });
  evidence(e, g.manifest_sha256);
  return e;
}
export async function verifyGeneration(ctx: ControlContext, id: string, ports: ProductPorts) {
  const p = C.versionCommand(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    const g = await generation(ctx, id),
      e = await verifyGenerationEvidence(ctx, g, ports);
    return {
      resourceId: id,
      resourceVersion: p.expected_version + 1,
      guards: [
        guard(
          'generation-owner',
          'EXISTS(SELECT 1 FROM product_generations WHERE id=? AND account_id=?)',
          [id, resourceAccount(ctx)],
          'RESOURCE_NOT_FOUND',
          404,
          'Generation not found',
        ),
        guard(
          'generation-state',
          "EXISTS(SELECT 1 FROM product_generations WHERE id=? AND version=? AND state='preparing' AND manifest_sha256=?)",
          [id, p.expected_version, e.manifestSha256],
        ),
      ],
      statements: [
        ...(await readbackEvidenceStatements(ctx, g, e)),
        ctx.db
          .prepare(
            "UPDATE product_generations SET state='verified',version=version+1,verified_at=?,evidence_ref=?,prepare_due_at=?,cycle_due_at=? WHERE id=? AND version=? AND state='preparing'",
          )
          .bind(
            e.verifiedAt,
            e.evidenceRef,
            e.verifiedAt + 52 * 86400,
            e.verifiedAt + 56 * 86400,
            id,
            p.expected_version,
          ),
        changedOne(ctx, commandId, 'generation-cas'),
      ],
    };
  });
}
export async function activateBucket(ctx: ControlContext, id: string, ports: ProductPorts) {
  const p = C.activateGeneration(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    await resource(ctx, id, 'bucket');
    const g = await generation(ctx, p.generation_id);
    if (g.resource_id !== id) throw missing();
    const e = await verifyGenerationEvidence(ctx, g, ports);
    return {
      resourceId: id,
      resourceVersion: p.expected_version + 1,
      guards: [
        ownerGuard(ctx, id, 'bucket'),
        guard(
          'generation-ready',
          "EXISTS(SELECT 1 FROM product_generations WHERE id=? AND resource_id=? AND state='verified' AND version=?)",
          [g.id, id, g.version],
        ),
        guard('pointer-version', 'COALESCE((SELECT version FROM product_active_generations WHERE resource_id=?),0)=?', [
          id,
          p.expected_version,
        ]),
      ],
      statements: [
        ...(await readbackEvidenceStatements(ctx, g, e)),
        ctx.db
          .prepare(
            'INSERT INTO product_active_generations(resource_id,account_id,generation_id,version,activation_evidence_ref) VALUES(?,?,?,1,?) ON CONFLICT(resource_id) DO UPDATE SET generation_id=excluded.generation_id,activation_evidence_ref=excluded.activation_evidence_ref,version=product_active_generations.version+1 WHERE product_active_generations.version=?',
          )
          .bind(id, resourceAccount(ctx), g.id, e.readbackSummary ? e.evidenceRef : null, p.expected_version),
        changedOne(ctx, commandId, 'pointer-cas'),
      ],
    };
  });
}
export async function createSiteRelease(ctx: ControlContext, id: string) {
  const p = C.createSiteRelease(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, (commandId) => {
    const release = crypto.randomUUID();
    return {
      resourceId: release,
      resourceVersion: 1,
      guards: [
        ownerGuard(ctx, id, 'site'),
        versionGuard(ctx, id, p.expected_version),
        guard(
          'site-generation',
          "EXISTS(SELECT 1 FROM product_generations WHERE id=? AND account_id=? AND resource_id=? AND state='verified' AND content_scope='site-assets')",
          [p.generation_id, resourceAccount(ctx), id],
          'ARTIFACT_INVALID',
          422,
          'A verified complete site generation is required',
        ),
        guard(
          'site-generation-current',
          "NOT EXISTS(SELECT 1 FROM storage_renewal_jobs WHERE source_generation_id=? AND state='verified')",
          [p.generation_id],
          'VERSION_CONFLICT',
          409,
          'Site generation has been renewed; select its current generation',
        ),
      ],
      statements: [
        ...cas(ctx, id, p.expected_version, commandId),
        ctx.db
          .prepare('INSERT INTO site_releases VALUES(?,?,?,?,?,?,?)')
          .bind(release, resourceAccount(ctx), id, p.generation_id, p.label, now(), ctx.envelope.key_id),
      ],
    };
  });
}
/** Resolve an owned release, including legacy releases without an active pointer. */
export async function resolveSiteActiveGeneration(
  ctx: { db: D1DatabaseSession; envelope: { account_id: string } },
  releaseId: string,
): Promise<string | null> {
  const row = await ctx.db
    .prepare(
      'SELECT COALESCE(a.generation_id,r.generation_id) AS generation_id FROM site_releases r LEFT JOIN site_release_active_generations a ON a.release_id=r.id WHERE r.id=? AND r.account_id=?',
    )
    .bind(releaseId, resourceAccount(ctx))
    .first<{ generation_id: string }>();
  return row?.generation_id ?? null;
}

const siteRenewal = strictObject({ ...commandFields, new_generation_id: opaqueId });
export async function renewSiteGeneration(
  ctx: ControlContext,
  releaseId: string,
  newGenerationId: string,
  siteId: string,
) {
  const p = siteRenewal(ctx.envelope.payload);
  if (newGenerationId !== p.new_generation_id) throw new ContractError('payload.new_generation_id');
  return executeDomainCommand(ctx, p, async (commandId) => {
    await resource(ctx, siteId, 'site');
    const release = await ctx.db
      .prepare('SELECT id FROM site_releases WHERE id=? AND site_id=? AND account_id=?')
      .bind(releaseId, siteId, resourceAccount(ctx))
      .first();
    if (!release) throw missing();
    const oldGenerationId = await resolveSiteActiveGeneration(ctx, releaseId);
    const g = await generation(ctx, newGenerationId);
    if (g.resource_id !== siteId) throw missing();
    return {
      resourceId: releaseId,
      resourceVersion: p.expected_version + 1,
      eventType: 'site.renewal.activated',
      guards: [
        ownerGuard(ctx, siteId, 'site'),
        guard(
          'site-renewal-generation',
          "EXISTS(SELECT 1 FROM product_generations WHERE id=? AND resource_id=? AND account_id=? AND state='verified' AND content_scope='site-assets' AND version=?)",
          [g.id, siteId, resourceAccount(ctx), g.version],
          'ARTIFACT_INVALID',
          422,
          'A verified complete site generation is required',
        ),
        guard(
          'site-renewal-current',
          "NOT EXISTS(SELECT 1 FROM storage_renewal_jobs WHERE source_generation_id=? AND state='verified')",
          [g.id],
          'VERSION_CONFLICT',
          409,
          'Site generation has been renewed; select its current generation',
        ),
        guard(
          'site-renewal-version',
          'COALESCE((SELECT version FROM site_release_active_generations WHERE release_id=?),0)=?',
          [releaseId, p.expected_version],
        ),
      ],
      statements: [
        ctx.db
          .prepare(
            'INSERT INTO site_release_active_generations(release_id,generation_id,version,activated_at) VALUES(?,?,1,?) ON CONFLICT(release_id) DO UPDATE SET generation_id=excluded.generation_id,version=site_release_active_generations.version+1,activated_at=excluded.activated_at WHERE site_release_active_generations.version=?',
          )
          .bind(releaseId, g.id, String(now()), p.expected_version),
        changedOne(ctx, commandId, 'site-renewal-cas'),
        ctx.db
          .prepare('INSERT INTO audit_events VALUES(?,?,?,?,?,?,?,?)')
          .bind(
            crypto.randomUUID(),
            resourceAccount(ctx),
            ctx.envelope.key_id,
            commandId,
            'site.renewal.activated',
            releaseId,
            canonicalize({ old_generation_id: oldGenerationId, new_generation_id: g.id }),
            now(),
          ),
      ],
    };
  });
}

export async function activateSite(ctx: ControlContext, id: string, rollback: boolean, ports: ProductPorts) {
  const p = C.activateSite(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    await resource(ctx, id, 'site');
    const release = await ctx.db
      .prepare(
        'SELECT COALESCE(a.generation_id,r.generation_id) AS generation_id,COALESCE(a.version,0) AS generation_version FROM site_releases r LEFT JOIN site_release_active_generations a ON a.release_id=r.id WHERE r.id=? AND r.site_id=? AND r.account_id=?',
      )
      .bind(p.release_id, id, resourceAccount(ctx))
      .first<{ generation_id: string; generation_version: number }>();
    if (!release) throw missing();
    const g = await generation(ctx, release.generation_id),
      e = await verifyGenerationEvidence(ctx, g, ports);
    const guards = [
      ownerGuard(ctx, id, 'site'),
      guard('channel-version', 'COALESCE((SELECT version FROM site_channels WHERE site_id=? AND branch=?),0)=?', [
        id,
        p.branch,
        p.expected_version,
      ]),
      guard(
        'site-generation',
        "EXISTS(SELECT 1 FROM product_generations WHERE id=? AND account_id=? AND resource_id=? AND state='verified' AND content_scope='site-assets' AND version=?)",
        [g.id, resourceAccount(ctx), id, g.version],
      ),
      // Never reintroduce a source that already has a completed renewal job;
      // that job cannot be claimed or published a second time by the scheduler.
      guard(
        'site-generation-current',
        "NOT EXISTS(SELECT 1 FROM storage_renewal_jobs WHERE source_generation_id=? AND state='verified')",
        [g.id],
        'VERSION_CONFLICT',
        409,
        'Site generation has been renewed; select its current generation',
      ),
      // Channel activation and logical rollback must keep the release's latest
      // physical generation. Fence renewal races across trusted readback.
      guard(
        'site-release-generation',
        'EXISTS(SELECT 1 FROM site_releases r LEFT JOIN site_release_active_generations a ON a.release_id=r.id WHERE r.id=? AND r.site_id=? AND r.account_id=? AND COALESCE(a.generation_id,r.generation_id)=? AND COALESCE(a.version,0)=?)',
        [p.release_id, id, resourceAccount(ctx), g.id, release.generation_version],
      ),
    ];
    if (rollback)
      guards.push(
        guard(
          'previous-activation',
          'EXISTS(SELECT 1 FROM site_activation_history WHERE site_id=? AND branch=? AND release_id=?)',
          [id, p.branch, p.release_id],
          'ARTIFACT_INVALID',
          422,
          'Rollback requires a previously activated release in this branch',
        ),
      );
    return {
      resourceId: id,
      resourceVersion: p.expected_version + 1,
      guards,
      statements: [
        ...(await readbackEvidenceStatements(ctx, g, e)),
        ctx.db
          .prepare(
            'INSERT INTO site_release_active_generations(release_id,generation_id,version,activated_at) VALUES(?,?,1,?) ON CONFLICT(release_id) DO NOTHING',
          )
          .bind(p.release_id, g.id, String(now())),
        ctx.db
          .prepare(
            "INSERT INTO site_channels(site_id,account_id,branch,active_release_id,version,route_state) VALUES(?,?,?,?,1,'active') ON CONFLICT(site_id,branch) DO UPDATE SET active_release_id=excluded.active_release_id,version=site_channels.version+1 WHERE site_channels.version=?",
          )
          .bind(id, resourceAccount(ctx), p.branch, p.release_id, p.expected_version),
        changedOne(ctx, commandId, 'channel-cas'),
        ctx.db
          .prepare(
            'INSERT INTO site_activation_history(id,account_id,site_id,branch,release_id,operation_id,action,created_at,evidence_ref) VALUES(?,?,?,?,?,?,?,?,?)',
          )
          .bind(
            crypto.randomUUID(),
            resourceAccount(ctx),
            id,
            p.branch,
            p.release_id,
            commandId,
            rollback ? 'rollback' : 'activate',
            now(),
            e.readbackSummary ? e.evidenceRef : null,
          ),
      ],
    };
  });
}

interface LegacyDomainRecord {
  owner: string;
}

async function legacyDomainOwners(env: Env, fqdn: string): Promise<string[]> {
  try {
    const [direct, alias] = await Promise.all([
      rpc(catalog(env), '/domain-record', { fqdn }) as Promise<LegacyDomainRecord | null>,
      rpc(catalog(env), '/domain-alias', { alias: fqdn }) as Promise<LegacyDomainRecord | null>,
    ]);
    return [direct, alias].flatMap((record) => {
      if (record === null) return [];
      if (!record || typeof record.owner !== 'string' || !/^ed25519:[0-9a-f]{64}$/.test(record.owner))
        throw new Error('Invalid legacy domain owner response');
      return [record.owner];
    });
  } catch {
    throw unavailable('Legacy domain catalog is unavailable; site binding was not changed');
  }
}

export async function createSiteBinding(ctx: ControlContext, id: string, env: Env) {
  const p = C.siteBindingCreate(ctx.envelope.payload),
    branch = 'main';
  return executeDomainCommand(
    ctx,
    p,
    async (commandId) => {
      const channel = await ctx.db
        .prepare('SELECT fqdn FROM site_channels WHERE site_id=? AND account_id=? AND branch=? AND version=?')
        .bind(id, resourceAccount(ctx), branch, p.expected_version)
        .first<{ fqdn: string | null }>();
      const previous = channel?.fqdn ?? null;
      const detail = previous !== null && previous !== p.fqdn ? { released_fqdn: previous } : undefined;
      const where = 'site_id=? AND account_id=? AND branch=? AND version=? AND fqdn IS ?';
      const values = [id, resourceAccount(ctx), branch, p.expected_version, previous];
      return {
        resourceId: id,
        resourceVersion: p.expected_version + 1,
        resultDetails: detail,
        auditDetail: detail,
        guards: [
          ownerGuard(ctx, id, 'site'),
          guard('site-binding-version', `EXISTS(SELECT 1 FROM site_channels WHERE ${where})`, values),
        ],
        statements: [
          ctx.db
            .prepare(`UPDATE site_channels SET fqdn=?,route_state='active',version=version+1 WHERE ${where}`)
            .bind(p.fqdn, ...values),
          changedOne(ctx, commandId, 'site-binding-cas'),
        ],
      };
    },
    async () => {
      await resource(ctx, id, 'site');
      const channel = await ctx.db
        .prepare('SELECT version FROM site_channels WHERE site_id=? AND account_id=? AND branch=?')
        .bind(id, resourceAccount(ctx), branch)
        .first<{ version: number }>();
      if (!channel) throw missing();
      if (channel.version !== p.expected_version)
        throw new ControlError('VERSION_CONFLICT', 409, 'Site binding version changed');
      const legacyOwner = await ctx.db
        .prepare('SELECT owner FROM legacy_owners WHERE account_id=?')
        .bind(resourceAccount(ctx))
        .first<{ owner: string }>();
      if (!legacyOwner) throw unavailable('Account legacy owner is unavailable; site binding was not changed');
      const owners = await legacyDomainOwners(env, p.fqdn);
      if (owners.some((owner) => owner !== legacyOwner.owner))
        throw new ControlError('CONFLICT', 409, 'Assigned hostname is already owned by another legacy account');
    },
  );
}

export async function unbindSiteBinding(ctx: ControlContext, id: string, bindingId: string) {
  const p = C.siteBindingUnbind(ctx.envelope.payload),
    binding = C.siteBindingId(bindingId);
  if (binding !== 'main' && !binding.endsWith('.permahub.click'))
    throw new ContractError('path.binding', 'Invalid site binding identifier');
  const branch = 'main';
  return executeDomainCommand(ctx, p, async (commandId) => {
    await resource(ctx, id, 'site');
    const channelValues = [id, resourceAccount(ctx), branch, p.expected_version];
    const channelWhere = 'site_id=? AND account_id=? AND branch=? AND version=?';
    const channel = await ctx.db
      .prepare(`SELECT fqdn FROM site_channels WHERE ${channelWhere} AND (?='main' OR fqdn=?)`)
      .bind(...channelValues, binding, binding)
      .first<{ fqdn: string | null }>();
    if (!channel) throw new ControlError('VERSION_CONFLICT', 409, 'Site binding version or hostname changed');
    if (channel.fqdn === null) throw new ControlError('CONFLICT', 409, 'Site channel has no assigned hostname');
    const fqdn = channel?.fqdn ?? null;
    const detail = fqdn === null ? undefined : { released_fqdn: fqdn };
    // Recheck the hostname snapshot in the batch so the audit records the exact slot released.
    const bindingWhere = `${channelWhere} AND fqdn=?`;
    return {
      resourceId: id,
      resourceVersion: p.expected_version + 1,
      resultDetails: detail,
      auditDetail: detail,
      guards: [
        ownerGuard(ctx, id, 'site'),
        guard('site-binding-version', `EXISTS(SELECT 1 FROM site_channels WHERE ${bindingWhere})`, [
          ...channelValues,
          fqdn,
        ]),
      ],
      statements: [
        ctx.db
          .prepare(`UPDATE site_channels SET fqdn=NULL,route_state='inactive',version=version+1 WHERE ${bindingWhere}`)
          .bind(...channelValues, fqdn),
        changedOne(ctx, commandId, 'site-binding-unbind-cas'),
      ],
    };
  });
}
function serviceReleaseInsert(
  ctx: ControlContext,
  id: string,
  serviceId: string,
  p: { label: string; image: string; spec: C.WorkloadSpec },
  specHash: string,
) {
  return ctx.db
    .prepare('INSERT INTO service_releases VALUES(?,?,?,?,?,?,?,?,?,?)')
    .bind(
      id,
      resourceAccount(ctx),
      serviceId,
      p.label,
      p.image,
      p.image.split('@sha256:')[1]!,
      JSON.stringify(p.spec),
      specHash,
      ctx.envelope.key_id,
      now(),
    );
}
export async function createServiceRelease(ctx: ControlContext, id: string) {
  const p = C.createServiceRelease(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    const release = crypto.randomUUID();
    return {
      resourceId: release,
      resourceVersion: 1,
      guards: [ownerGuard(ctx, id, 'service'), versionGuard(ctx, id, p.expected_version)],
      statements: [
        ...cas(ctx, id, p.expected_version, commandId),
        serviceReleaseInsert(ctx, release, id, p, await hash(p.spec)),
      ],
    };
  });
}
async function serviceRelease(ctx: ControlContext, id: string, serviceId: string) {
  const r = await ctx.db
    .prepare('SELECT * FROM service_releases WHERE id=? AND service_id=? AND account_id=?')
    .bind(id, serviceId, resourceAccount(ctx))
    .first<ServiceRelease>();
  if (!r) throw missing();
  return r;
}
async function admission(ctx: ControlContext, ports: ProductPorts, intent: PreviewIntent) {
  if (intent.expiresAt <= now()) throw new ContractError('payload.expires_at', 'Preview expiry must be in the future');
  if (!ports.admitPreview) {
    const policy = await ctx.db
      .prepare(
        "SELECT 1 FROM meter_policies WHERE account_id=? AND meter='preview' AND window='sandbox' AND credit_kind='COMPUTE_CREDIT' AND limit_amount IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL",
      )
      .bind(resourceAccount(ctx))
      .first();
    if (!policy)
      throw new ControlError('POLICY_UNCONFIGURED', 503, 'Approved bounded Sandbox Preview policy is not configured');
    throw unavailable('Validated Sandbox provider, registry and signer admission are not configured');
  }
  const a = await ports.admitPreview(ctx, intent);
  if (a.network !== 'akash-sandbox' || /^akashnet(?:-|$)/i.test(a.chainId))
    throw new ControlError('NETWORK_DISABLED', 403, 'Only an explicitly approved isolated Sandbox chain is enabled');
  if (
    !a.chainId ||
    !a.policyVersion ||
    !a.artifactEvidenceRef ||
    !a.reservations.length ||
    !a.reservations.some((r) => r.creditKind === 'COMPUTE_CREDIT') ||
    a.reservations.some((r) => r.expiresAt !== intent.expiresAt) ||
    !a.guards.length
  )
    throw unavailable('Trusted Preview admission did not supply bounded policy guards and reservations');
  const escrowWindow = new Date().toISOString().slice(0, 7);
  const escrow = a.reservations.find(
    (r) => r.meter === 'preview_escrow_uakt' && r.window === escrowWindow && r.creditKind === 'COMPUTE_CREDIT',
  );
  if (!escrow || escrow.amount <= 0)
    throw unavailable('Trusted Preview admission must quote monthly escrow in integer uAKT units');
  a.guards.push(previewEscrowGuard(resourceAccount(ctx), escrowWindow, escrow.amount));
  return a;
}
export async function createWorkload(ctx: ControlContext, id: string, run: boolean, ports: ProductPorts) {
  const p = C.preview(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    if (p.expires_at <= now()) throw new ContractError('payload.expires_at');
    const r = await serviceRelease(ctx, p.release_id, id),
      workload = crypto.randomUUID();
    const a = run
      ? await admission(ctx, ports, {
          serviceId: id,
          releaseId: r.id,
          image: r.image,
          spec: C.spec(JSON.parse(r.spec_json)),
          expiresAt: p.expires_at,
          workloadId: workload,
          desiredGeneration: 1,
        })
      : null;
    return {
      resourceId: workload,
      resourceVersion: 1,
      status: run ? 'accepted' : 'succeeded',
      guards: [
        ownerGuard(ctx, id, 'service'),
        versionGuard(ctx, id, p.expected_version),
        ...(a ? previewQuotaGuards(resourceAccount(ctx), p.expires_at) : []),
        ...(a?.guards ?? []),
      ],
      reservations: a?.reservations,
      statements: [
        ...cas(ctx, id, p.expected_version, commandId),
        ctx.db
          .prepare("INSERT INTO product_workloads VALUES(?,?,?,?,?,1,'akash-sandbox',?,?,?,?,1,?)")
          .bind(
            workload,
            resourceAccount(ctx),
            id,
            r.id,
            run ? 'running' : 'stopped',
            a?.chainId ?? null,
            p.expires_at,
            a?.policyVersion ?? null,
            a?.artifactEvidenceRef ?? null,
            now(),
          ),
      ],
      ...(run ? { reconcile: { nextRunAt: now(), deadlineAt: p.expires_at } } : {}),
    };
  });
}
export async function updateWorkload(ctx: ControlContext, id: string, renew: boolean, ports: ProductPorts) {
  const p = C.preview(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    const w = await ctx.db
      .prepare('SELECT * FROM product_workloads WHERE id=? AND account_id=?')
      .bind(id, resourceAccount(ctx))
      .first<Workload>();
    if (!w) throw missing();
    if (w.desired_state !== 'running' || !w.expires_at || w.expires_at <= now())
      throw new ControlError(
        'CONFLICT',
        409,
        'Stopped or expired Preview requires a new explicitly authorized deployment',
      );
    if (renew && p.release_id !== w.desired_release_id)
      throw new ContractError('payload.release_id', 'Renew must retain the immutable release');
    if (renew && p.expires_at <= w.expires_at)
      throw new ContractError('payload.expires_at', 'Renew must explicitly extend the current expiry');
    if (!renew && p.expires_at !== w.expires_at)
      throw new ContractError('payload.expires_at', 'Update must retain the current expiry; renew separately');
    const r = await serviceRelease(ctx, p.release_id, w.service_id),
      a = await admission(ctx, ports, {
        serviceId: w.service_id,
        releaseId: r.id,
        image: r.image,
        spec: C.spec(JSON.parse(r.spec_json)),
        expiresAt: p.expires_at,
        workloadId: id,
        desiredGeneration: w.desired_generation + 1,
      });
    if (a.chainId !== w.chain_id)
      throw new ControlError('NETWORK_DISABLED', 403, 'A workload cannot change Sandbox chain');
    return {
      resourceId: id,
      resourceVersion: p.expected_version + 1,
      status: 'accepted',
      guards: [
        guard(
          'workload-version',
          "EXISTS(SELECT 1 FROM product_workloads WHERE id=? AND account_id=? AND version=? AND desired_state='running' AND expires_at>?)",
          [id, resourceAccount(ctx), p.expected_version, now()],
        ),
        ...previewQuotaGuards(resourceAccount(ctx), p.expires_at, id),
        ...a.guards,
      ],
      reservations: a.reservations,
      statements: [
        ctx.db
          .prepare(
            'UPDATE product_workloads SET desired_release_id=?,desired_generation=desired_generation+1,expires_at=?,policy_version=?,artifact_evidence_ref=?,version=version+1 WHERE id=? AND account_id=? AND version=?',
          )
          .bind(
            r.id,
            p.expires_at,
            a.policyVersion,
            a.artifactEvidenceRef,
            id,
            resourceAccount(ctx),
            p.expected_version,
          ),
        changedOne(ctx, commandId, 'workload-cas'),
      ],
      reconcile: { nextRunAt: now(), deadlineAt: p.expires_at },
    };
  });
}
export async function stopWorkload(ctx: ControlContext, id: string) {
  const p = C.stop(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    const w = await ctx.db
      .prepare('SELECT * FROM product_workloads WHERE id=? AND account_id=?')
      .bind(id, resourceAccount(ctx))
      .first<Workload>();
    if (!w) throw missing();
    return {
      resourceId: id,
      resourceVersion: p.expected_version + 1,
      status: 'accepted',
      guards: [
        guard(
          'workload-owner',
          'EXISTS(SELECT 1 FROM product_workloads WHERE id=? AND account_id=?)',
          [id, resourceAccount(ctx)],
          'RESOURCE_NOT_FOUND',
          404,
          'Workload not found',
        ),
        guard('workload-version', 'EXISTS(SELECT 1 FROM product_workloads WHERE id=? AND version=?)', [
          id,
          p.expected_version,
        ]),
      ],
      statements: [
        ctx.db
          .prepare(
            "UPDATE product_workloads SET desired_state='stopped',desired_generation=desired_generation+1,version=version+1 WHERE id=? AND account_id=? AND version=?",
          )
          .bind(id, resourceAccount(ctx), p.expected_version),
        changedOne(ctx, commandId, 'workload-stop'),
      ],
      eventType: 'workloads.stop',
      reconcile: { nextRunAt: now(), deadlineAt: now() + 300 },
    };
  });
}
export async function saveDraft(ctx: ControlContext, id: string) {
  const p = C.draft(ctx.envelope.payload);
  C.uniquePaths(p.manifest.artifacts);
  return executeDomainCommand(ctx, p, (commandId) => ({
    resourceId: id,
    resourceVersion: p.expected_version + 1,
    guards: [
      ownerGuard(ctx, id, 'forge_app'),
      guard('draft-version', 'COALESCE((SELECT version FROM forge_drafts WHERE app_id=?),0)=?', [
        id,
        p.expected_version,
      ]),
    ],
    statements: [
      ctx.db
        .prepare(
          'INSERT INTO forge_drafts VALUES(?,?,?,?,1,?) ON CONFLICT(app_id) DO UPDATE SET metadata_json=excluded.metadata_json,manifest_json=excluded.manifest_json,version=forge_drafts.version+1,updated_at=excluded.updated_at WHERE forge_drafts.version=?',
        )
        .bind(
          id,
          resourceAccount(ctx),
          JSON.stringify(p.metadata),
          JSON.stringify(p.manifest),
          now(),
          p.expected_version,
        ),
      changedOne(ctx, commandId, 'draft-cas'),
    ],
  }));
}
export async function publishForgeRelease(ctx: ControlContext, id: string) {
  const p = C.forgeRelease(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    const d = await ctx.db
      .prepare('SELECT metadata_json,manifest_json FROM forge_drafts WHERE app_id=? AND account_id=? AND version=?')
      .bind(id, resourceAccount(ctx), p.draft_version)
      .first<{ metadata_json: string; manifest_json: string }>();
    if (!d) throw new ControlError('VERSION_CONFLICT', 409, 'Draft not found or version changed');
    const release = crypto.randomUUID();
    return {
      resourceId: release,
      resourceVersion: 1,
      guards: [
        ownerGuard(ctx, id, 'forge_app'),
        versionGuard(ctx, id, p.expected_version),
        guard('draft-version', 'EXISTS(SELECT 1 FROM forge_drafts WHERE app_id=? AND account_id=? AND version=?)', [
          id,
          resourceAccount(ctx),
          p.draft_version,
        ]),
      ],
      statements: [
        ...cas(ctx, id, p.expected_version, commandId),
        ctx.db
          .prepare('INSERT INTO forge_releases VALUES(?,?,?,?,?,?,?,?,?)')
          .bind(
            release,
            resourceAccount(ctx),
            id,
            p.label,
            d.metadata_json,
            d.manifest_json,
            await hash(JSON.parse(d.manifest_json)),
            ctx.envelope.key_id,
            now(),
          ),
      ],
    };
  });
}
async function forgeRelease(ctx: ControlContext, id: string) {
  const r = await ctx.db
    .prepare('SELECT * FROM forge_releases WHERE id=? AND account_id=?')
    .bind(id, resourceAccount(ctx))
    .first<ForgeRelease>();
  if (!r) throw missing();
  return r;
}
async function forgeEvidence(ctx: ControlContext, r: ForgeRelease, ports: ProductPorts) {
  if (!ports.verifyForge) throw unavailable('Trusted artifact reference readback verification is not configured');
  const e = await ports.verifyForge({
    accountId: resourceAccount(ctx),
    releaseId: r.id,
    metadata: C.metadata(JSON.parse(r.metadata_json)),
    manifest: C.manifest(JSON.parse(r.manifest_json)),
    manifestSha256: r.manifest_sha256,
  });
  evidence(e, r.manifest_sha256);
  return e;
}
function forgeVerificationStatement(ctx: ControlContext, id: string, e: VerificationEvidence) {
  return ctx.db
    .prepare(
      "INSERT INTO forge_verifications VALUES(?,?,'referenced-bytes',?,?,?) ON CONFLICT(release_id) DO UPDATE SET evidence_ref=excluded.evidence_ref,verified_at=excluded.verified_at,manifest_sha256=excluded.manifest_sha256",
    )
    .bind(id, resourceAccount(ctx), e.evidenceRef, e.verifiedAt, e.manifestSha256);
}
export async function verifyForge(ctx: ControlContext, id: string, ports: ProductPorts) {
  const p = C.versionCommand(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async () => {
    if (p.expected_version !== 1) throw new ControlError('VERSION_CONFLICT', 409, 'Immutable release version is 1');
    const r = await forgeRelease(ctx, id),
      e = await forgeEvidence(ctx, r, ports);
    return {
      resourceId: id,
      resourceVersion: 1,
      guards: [
        guard(
          'forge-owner',
          'EXISTS(SELECT 1 FROM forge_releases WHERE id=? AND account_id=? AND manifest_sha256=?)',
          [id, resourceAccount(ctx), e.manifestSha256],
          'RESOURCE_NOT_FOUND',
          404,
          'Release not found',
        ),
      ],
      statements: [forgeVerificationStatement(ctx, id, e)],
    };
  });
}
export async function backupForge(ctx: ControlContext, id: string, ports: ProductPorts) {
  const p = C.versionCommand(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    if (p.expected_version !== 1) throw new ControlError('VERSION_CONFLICT', 409, 'Immutable release version is 1');
    const r = await forgeRelease(ctx, id);
    const policy = await ctx.db
      .prepare(
        "SELECT version FROM meter_policies WHERE account_id=? AND meter='storage_bytes' AND window='irys-devnet' AND credit_kind='STORAGE_CREDIT' AND limit_amount IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL",
      )
      .bind(resourceAccount(ctx))
      .first<{ version: number }>();
    if (!policy)
      throw new ControlError(
        'POLICY_UNCONFIGURED',
        503,
        'Approved bounded Irys Devnet storage policy is not configured',
      );
    if (!ports.backupForge) throw unavailable('Trusted scoped Irys Devnet backup publisher is not configured');
    const verified = await forgeEvidence(ctx, r, ports);
    const document = canonicalize({
      schema_version: 1,
      scope: 'metadata-manifest-references',
      account_id: resourceAccount(ctx),
      release_id: id,
      metadata: C.metadata(JSON.parse(r.metadata_json)),
      manifest: C.manifest(JSON.parse(r.manifest_json)),
    });
    const contentSha256 = await sha256(new TextEncoder().encode(document));
    const size = new TextEncoder().encode(document).length;
    if (!Number.isSafeInteger(ports.backupReservationSeconds) || ports.backupReservationSeconds! <= 0)
      throw unavailable('Approved bounded backup reservation duration is not configured');
    const deadline = now() + ports.backupReservationSeconds!;
    return {
      resourceId: id,
      resourceVersion: 1,
      status: 'accepted',
      eventType: 'appforge.backup',
      auditDetail: { storage_bytes: size },
      guards: [
        ...generationStorageGuards(resourceAccount(ctx), r.app_id, size),
        guard(
          'forge-backup-owner',
          'EXISTS(SELECT 1 FROM forge_releases WHERE id=? AND account_id=? AND manifest_sha256=?)',
          [id, resourceAccount(ctx), r.manifest_sha256],
        ),
        guard(
          'forge-backup-policy',
          "EXISTS(SELECT 1 FROM meter_policies WHERE account_id=? AND meter='storage_bytes' AND window='irys-devnet' AND version=? AND approved_by IS NOT NULL AND approved_at IS NOT NULL)",
          [resourceAccount(ctx), policy.version],
        ),
      ],
      reservations: [
        {
          meter: 'storage_bytes',
          window: 'irys-devnet',
          amount: size,
          creditKind: 'STORAGE_CREDIT',
          expiresAt: deadline,
        },
      ],
      statements: [
        forgeVerificationStatement(ctx, id, verified),
        ctx.db
          .prepare(
            "INSERT INTO forge_backup_jobs(command_id,release_id,account_id,document,content_sha256,size,verification_ref,phase,version) VALUES(?,?,?,?,?,?,?,'prepared',1)",
          )
          .bind(commandId, id, resourceAccount(ctx), document, contentSha256, size, verified.evidenceRef),
      ],
    };
  });
}
export async function deployForgePreview(ctx: ControlContext, id: string, ports: ProductPorts) {
  const p = C.forgePreview(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    const r = await forgeRelease(ctx, id),
      manifest = C.manifest(JSON.parse(r.manifest_json)),
      ref = manifest.artifacts.find((a) => a.path === p.artifact_path);
    if (!ref || ref.kind !== 'oci-image')
      throw new ControlError('ARTIFACT_INVALID', 422, 'Select a supported digest-pinned OCI image reference');
    const e = await forgeEvidence(ctx, r, ports),
      release = crypto.randomUUID(),
      workload = crypto.randomUUID();
    await resource(ctx, p.service_id, 'service');
    const a = await admission(ctx, ports, {
      serviceId: p.service_id,
      releaseId: release,
      image: ref.image,
      spec: p.spec,
      expiresAt: p.expires_at,
      workloadId: workload,
      desiredGeneration: 1,
    });
    return {
      resourceId: workload,
      resourceVersion: 1,
      status: 'accepted',
      guards: [
        ownerGuard(ctx, p.service_id, 'service'),
        versionGuard(ctx, p.service_id, p.expected_version),
        guard(
          'forge-release-owner',
          'EXISTS(SELECT 1 FROM forge_releases WHERE id=? AND account_id=? AND manifest_sha256=?)',
          [id, resourceAccount(ctx), e.manifestSha256],
          'RESOURCE_NOT_FOUND',
          404,
          'Release not found',
        ),
        ...previewQuotaGuards(resourceAccount(ctx), p.expires_at),
        ...a.guards,
      ],
      reservations: a.reservations,
      statements: [
        ...cas(ctx, p.service_id, p.expected_version, commandId),
        forgeVerificationStatement(ctx, id, e),
        serviceReleaseInsert(
          ctx,
          release,
          p.service_id,
          { label: `forge-${release}`, image: ref.image, spec: p.spec },
          await hash(p.spec),
        ),
        ctx.db
          .prepare("INSERT INTO product_workloads VALUES(?,?,?,?,'running',1,'akash-sandbox',?,?,?,?,1,?)")
          .bind(
            workload,
            resourceAccount(ctx),
            p.service_id,
            release,
            a.chainId,
            p.expires_at,
            a.policyVersion,
            a.artifactEvidenceRef,
            now(),
          ),
        ctx.db
          .prepare('INSERT INTO forge_deployment_links VALUES(?,?,?,?,?,?,?,?)')
          .bind(crypto.randomUUID(), resourceAccount(ctx), id, p.artifact_path, release, workload, commandId, now()),
      ],
      eventType: 'services.preview',
      reconcile: { nextRunAt: now(), deadlineAt: p.expires_at },
    };
  });
}
/** No publisher is installed by this metadata implementation. Never silently fall
 * back to legacy Turbo, a user wallet, or an unbounded upload. */
export async function unavailableStorageCommand(
  ctx: ControlContext,
  id: string,
  kind: Kind | 'forge_release',
): Promise<CommandResult> {
  const p = C.versionCommand(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async () => {
    if (kind === 'forge_release') {
      await forgeRelease(ctx, id);
      if (p.expected_version !== 1) throw new ControlError('VERSION_CONFLICT', 409, 'Immutable release version is 1');
    } else {
      const r = await resource(ctx, id, kind);
      if (r.version !== p.expected_version) throw new ControlError('VERSION_CONFLICT', 409, 'Resource version changed');
    }
    const policy = await ctx.db
      .prepare(
        "SELECT 1 FROM meter_policies WHERE account_id=? AND meter='storage_bytes' AND window='irys-devnet' AND credit_kind='STORAGE_CREDIT' AND limit_amount IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL",
      )
      .bind(resourceAccount(ctx))
      .first();
    if (!policy)
      throw new ControlError(
        'POLICY_UNCONFIGURED',
        503,
        'Approved bounded Irys Devnet storage policy is not configured',
      );
    throw unavailable('Native Irys Devnet publisher and renewable backup pipeline are not configured');
  });
}
