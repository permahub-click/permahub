import {
  abortable,
  BuildError,
  buildConfigSchema,
  buildPolicySchema,
  buildRequestSchema,
  createBuildClient,
  digest,
  hashJSON,
  id,
  immutable,
  integer,
  record,
  requireValue,
  sourceSnapshotSchema,
  timestamp,
  validateRepository,
  verifyBuildRequest,
  type BuildPolicy,
  type BuildRequest,
  type SourceSnapshot,
} from '@permahub/builds';
import {
  changedOne,
  ControlError,
  executeDomainCommand,
  type ControlContext,
  type SqlGuard,
  type SqlValue,
} from '../control-plane/commands';
import * as C from './contracts';
import type { BuildPipeline, BuildRow, BuildsPorts, StoredBuildRequest } from './ports';
import { buildQuotaGuards } from '../products/quota';

const seconds = () => Math.floor(Date.now() / 1000);
const notFound = () => new ControlError('RESOURCE_NOT_FOUND', 404, 'Resource not found');
const unavailable = (message: string) => new ControlError('DEPENDENCY_UNAVAILABLE', 503, message, true);
async function boundedPort<T>(timeout: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await abortable(
      Promise.resolve().then(() => work(controller.signal)),
      controller.signal,
    );
  } catch (error) {
    if (error instanceof ControlError || error instanceof BuildError) throw error;
    throw unavailable('Trusted source-build authorization/verification service is unavailable');
  } finally {
    clearTimeout(timer);
  }
}
export const guard = (
  name: string,
  predicate: string,
  values: SqlValue[],
  code: SqlGuard['code'] = 'VERSION_CONFLICT',
  status = 409,
  message = 'Resource version changed',
): SqlGuard => ({ name, predicate, values, code, status, message });
function projectGuards(ctx: ControlContext, projectId: string, version: number): SqlGuard[] {
  return [
    guard(
      'project-owner',
      "EXISTS(SELECT 1 FROM projects WHERE id=? AND account_id=? AND status='active' AND kind IN ('fullstack','sites'))",
      [projectId, ctx.envelope.account_id],
      'RESOURCE_NOT_FOUND',
      404,
      'Build-capable project not found',
    ),
    guard('project-version', 'EXISTS(SELECT 1 FROM projects WHERE id=? AND account_id=? AND version=?)', [
      projectId,
      ctx.envelope.account_id,
      version,
    ]),
  ];
}
function projectCAS(ctx: ControlContext, commandId: string, projectId: string, version: number): D1PreparedStatement[] {
  return [
    ctx.db
      .prepare('UPDATE projects SET version=version+1 WHERE id=? AND account_id=? AND version=?')
      .bind(projectId, ctx.envelope.account_id, version),
    changedOne(ctx, commandId, 'project-cas'),
  ];
}
export async function createSource(ctx: ControlContext) {
  const p = C.sourceCreate(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, (commandId) => {
    const source = sourceSnapshotSchema.parse({
      schema_version: 1,
      id: crypto.randomUUID(),
      account_id: ctx.envelope.account_id,
      project_id: p.project_id,
      archive_ref: p.archive_ref,
      content_sha256: p.content_sha256,
      archive_bytes: p.archive_bytes,
      expanded_bytes: p.expanded_bytes,
      entries_sha256: p.entries_sha256,
      commit_sha: p.commit_sha,
      created_at: new Date().toISOString(),
    });
    return {
      resourceId: source.id,
      resourceVersion: 1,
      guards: projectGuards(ctx, p.project_id, p.expected_version),
      statements: [
        ...projectCAS(ctx, commandId, p.project_id, p.expected_version),
        ctx.db
          .prepare(
            'INSERT INTO build_source_snapshots(id,account_id,project_id,archive_ref,content_sha256,archive_bytes,expanded_bytes,entries_sha256,commit_sha,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
          )
          .bind(
            source.id,
            source.account_id,
            source.project_id,
            source.archive_ref,
            source.content_sha256,
            source.archive_bytes,
            source.expanded_bytes,
            source.entries_sha256,
            source.commit_sha,
            source.created_at,
            ctx.envelope.key_id,
          ),
      ],
    };
  });
}
export async function createConfiguration(ctx: ControlContext) {
  const p = C.configCreate(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    const configId = crypto.randomUUID();
    const configHash = await hashJSON(p.config);
    return {
      resourceId: configId,
      resourceVersion: 1,
      guards: projectGuards(ctx, p.project_id, p.expected_version),
      statements: [
        ...projectCAS(ctx, commandId, p.project_id, p.expected_version),
        ctx.db
          .prepare(
            'INSERT INTO build_configurations(id,account_id,project_id,config_json,config_sha256,recipe_version,recipe_sha256,builder_image_sha256,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)',
          )
          .bind(
            configId,
            ctx.envelope.account_id,
            p.project_id,
            JSON.stringify(p.config),
            configHash,
            p.recipe_version,
            p.recipe_sha256,
            p.builder_image_sha256,
            new Date().toISOString(),
            ctx.envelope.key_id,
          ),
      ],
    };
  });
}

export interface ApprovedBuildPolicy {
  policy: BuildPolicy;
  hash: string;
  maxAccountConcurrency: number;
  maxGlobalConcurrency: number;
}
export function assertPipelineConfigured(pipeline: BuildPipeline | undefined): asserts pipeline is BuildPipeline {
  if (
    !pipeline?.configuration.builder ||
    !pipeline.configuration.publisher ||
    !pipeline.configuration.registry ||
    typeof pipeline.verifySource !== 'function' ||
    typeof pipeline.authorizeBuild !== 'function'
  )
    throw unavailable('Isolated builder, trusted source verifier, publisher and registry pipeline are not configured');
  const builder = pipeline.configuration.builder;
  const publisher = pipeline.configuration.publisher;
  let endpoint: URL;
  try {
    endpoint = new URL(builder.endpoint);
  } catch {
    throw unavailable('Isolated builder endpoint is invalid');
  }
  if (
    endpoint.protocol !== 'https:' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    endpoint.pathname !== '/'
  )
    throw unavailable('Isolated builder requires a configured HTTPS origin');
  id(builder.audience);
  id(builder.isolation_review_ref);
  id(publisher.publisher_id);
  id(publisher.key_id);
  validateRepository(publisher.registry_repository);
  timestamp(publisher.required_retention_until);
  if (
    !publisher.scanner_versions.length ||
    publisher.public_key.type !== 'public' ||
    publisher.public_key.algorithm.name !== 'Ed25519' ||
    typeof pipeline.configuration.registry.readByDigest !== 'function' ||
    typeof builder.credential !== 'function'
  )
    throw unavailable('Dedicated provenance trust, approved scanner and authenticated transports are required');
  publisher.scanner_versions.forEach(id);
  for (const recipe of builder.recipes) {
    id(recipe.version);
    digest(recipe.recipe_sha256);
    digest(recipe.builder_image_sha256);
  }
  if (
    pipeline.configuration.policy &&
    buildPolicySchema.parse(pipeline.configuration.policy).requestTimeoutMs > 2_147_483_647
  )
    throw unavailable('Build request timeout exceeds runtime bounds');
  createBuildClient(pipeline.configuration);
}
export async function approvedPolicy(
  db: D1DatabaseSession,
  accountId: string,
  pipeline: BuildPipeline | undefined,
): Promise<ApprovedBuildPolicy> {
  const anyPolicy = await db
    .prepare("SELECT 1 FROM build_policies WHERE account_id=? AND status='active' AND approved_at<=?")
    .bind(accountId, seconds())
    .first();
  if (!anyPolicy)
    throw new ControlError('POLICY_UNCONFIGURED', 503, 'Approved finite source-build policy is not configured');
  assertPipelineConfigured(pipeline);
  if (!pipeline.configuration.policy)
    throw new ControlError('POLICY_UNCONFIGURED', 503, 'Build pipeline policy is not configured');
  const policy = buildPolicySchema.parse(pipeline.configuration.policy);
  const hash = await hashJSON(policy);
  const row = await db
    .prepare(
      "SELECT policy_json,max_account_concurrency,max_global_concurrency FROM build_policies WHERE account_id=? AND version=? AND policy_sha256=? AND approved_by=? AND approved_at<=? AND status='active'",
    )
    .bind(accountId, policy.version, hash, policy.approved_by, seconds())
    .first<{ policy_json: string; max_account_concurrency: number; max_global_concurrency: number }>();
  if (!row || (await hashJSON(buildPolicySchema.parse(JSON.parse(row.policy_json)))) !== hash)
    throw new ControlError(
      'POLICY_UNCONFIGURED',
      503,
      'Build policy approval is absent, disabled or does not match configured finite limits',
    );
  return {
    policy,
    hash,
    maxAccountConcurrency: integer(row.max_account_concurrency, 1),
    maxGlobalConcurrency: integer(row.max_global_concurrency, 1),
  };
}
export function policyGuard(accountId: string, approved: ApprovedBuildPolicy): SqlGuard {
  return guard(
    'build-policy',
    "EXISTS(SELECT 1 FROM build_policies WHERE account_id=? AND version=? AND policy_sha256=? AND approved_by=? AND approved_at<=? AND status='active' AND max_account_concurrency=? AND max_global_concurrency=?)",
    [
      accountId,
      approved.policy.version,
      approved.hash,
      approved.policy.approved_by,
      seconds(),
      approved.maxAccountConcurrency,
      approved.maxGlobalConcurrency,
    ],
    'POLICY_UNCONFIGURED',
    503,
    'Build policy changed or is not approved',
  );
}
interface StoredConfiguration {
  config_json: string;
  config_sha256: string;
  recipe_version: string;
  recipe_sha256: string;
  builder_image_sha256: string;
}
export async function verifyOwnedSource(
  pipeline: BuildPipeline,
  request: BuildRequest,
  policy: BuildPolicy,
): Promise<string> {
  const raw = await boundedPort(policy.requestTimeoutMs, (signal) =>
    pipeline.verifySource({
      account_id: request.account_id,
      source: request.source,
      config: request.config,
      config_sha256: request.config_sha256,
      policy,
      signal,
    }),
  );
  const evidence = record(raw, [
    'evidence_ref',
    'source_sha256',
    'entries_sha256',
    'config_sha256',
    'archive_bytes',
    'expanded_bytes',
    'verified_at',
  ]);
  const at = timestamp(evidence.verified_at);
  requireValue(
    evidence.source_sha256 === request.source.content_sha256 &&
      evidence.entries_sha256 === request.source.entries_sha256 &&
      evidence.config_sha256 === request.config_sha256 &&
      evidence.archive_bytes === request.source.archive_bytes &&
      evidence.expanded_bytes === request.source.expanded_bytes &&
      Date.parse(at) <= Date.now() &&
      Date.parse(at) >= Date.now() - policy.requestTimeoutMs,
    'Trusted source verification does not match immutable source/config or is stale',
    'INTEGRITY_MISMATCH',
  );
  return id(evidence.evidence_ref);
}
export async function createBuild(ctx: ControlContext, ports: BuildsPorts) {
  const p = C.buildCreate(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    // Read ownership before any trusted service call or capability issuance.
    const project = await ctx.db
      .prepare(
        "SELECT 1 FROM projects WHERE id=? AND account_id=? AND status='active' AND kind IN ('fullstack','sites')",
      )
      .bind(p.project_id, ctx.envelope.account_id)
      .first();
    if (!project) throw notFound();
    const sourceRow = await ctx.db
      .prepare(
        'SELECT id,account_id,project_id,archive_ref,content_sha256,archive_bytes,expanded_bytes,entries_sha256,commit_sha,created_at FROM build_source_snapshots WHERE id=? AND account_id=? AND project_id=?',
      )
      .bind(p.source_snapshot_id, ctx.envelope.account_id, p.project_id)
      .first<Omit<SourceSnapshot, 'schema_version'>>();
    const configRow = await ctx.db
      .prepare(
        'SELECT config_json,config_sha256,recipe_version,recipe_sha256,builder_image_sha256 FROM build_configurations WHERE id=? AND account_id=? AND project_id=?',
      )
      .bind(p.config_id, ctx.envelope.account_id, p.project_id)
      .first<StoredConfiguration>();
    if (!sourceRow || !configRow) throw notFound();
    const approved = await approvedPolicy(ctx.db, ctx.envelope.account_id, ports.pipeline);
    const pipeline = ports.pipeline!;
    const builder = pipeline.configuration.builder!;
    if (
      !builder.recipes.some(
        (recipe) =>
          recipe.version === configRow.recipe_version &&
          recipe.recipe_sha256 === configRow.recipe_sha256 &&
          recipe.builder_image_sha256 === configRow.builder_image_sha256,
      )
    )
      throw new ControlError(
        'POLICY_REJECTED',
        422,
        'Recipe/builder image has not been approved for isolated source builds',
      );
    const buildId = crypto.randomUUID();
    const created = new Date().toISOString();
    const partial = {
      schema_version: 1,
      build_id: buildId,
      operation_id: commandId,
      account_id: ctx.envelope.account_id,
      project_id: p.project_id,
      source: sourceSnapshotSchema.parse({ schema_version: 1, ...sourceRow }),
      config: buildConfigSchema.parse(JSON.parse(configRow.config_json)),
      config_sha256: configRow.config_sha256,
      recipe_version: configRow.recipe_version,
      recipe_sha256: configRow.recipe_sha256,
      builder_image_sha256: configRow.builder_image_sha256,
      policy_version: approved.policy.version,
      created_at: created,
      deadline_at: p.deadline_at,
    };
    // Validate immutable data and deadline before issuing any scoped authorization.
    await verifyBuildRequest({ ...partial, authorization_ref: 'validation-only' }, approved.policy, Date.now());
    const authorizationRef = await boundedPort(approved.policy.requestTimeoutMs, (signal) =>
      pipeline.authorizeBuild({
        ctx,
        build_id: buildId,
        operation_id: commandId,
        deadline_at: p.deadline_at,
        policy_version: approved.policy.version,
        signal,
      }),
    );
    const request = await verifyBuildRequest(
      { ...partial, authorization_ref: authorizationRef },
      approved.policy,
      Date.now(),
    );
    const sourceEvidence = await verifyOwnedSource(pipeline, request, approved.policy);
    await verifyBuildRequest(request, approved.policy, Date.now());
    const duration = Date.parse(request.deadline_at) - Date.parse(request.created_at);
    const deadline = Math.ceil(Date.parse(request.deadline_at) / 1000);
    const utcNow = new Date();
    const monthStart = Math.floor(Date.UTC(utcNow.getUTCFullYear(), utcNow.getUTCMonth(), 1) / 1000);
    const active = "state NOT IN ('ready','failed','cancelled','expired')";
    const guards = [
      ...projectGuards(ctx, p.project_id, p.expected_version),
      policyGuard(ctx.envelope.account_id, approved),
      ...buildQuotaGuards(ctx.envelope.account_id, duration, monthStart),
      guard(
        'build-deadline',
        "strftime('%Y-%m-%dT%H:%M:%fZ','now')<?",
        [request.deadline_at],
        'POLICY_REJECTED',
        422,
        'Build deadline expired during admission',
      ),
      guard(
        'source-owner',
        'EXISTS(SELECT 1 FROM build_source_snapshots WHERE id=? AND account_id=? AND project_id=? AND content_sha256=? AND entries_sha256=?)',
        [
          p.source_snapshot_id,
          ctx.envelope.account_id,
          p.project_id,
          request.source.content_sha256,
          request.source.entries_sha256,
        ],
        'RESOURCE_NOT_FOUND',
        404,
        'Source not found',
      ),
      guard(
        'config-owner',
        'EXISTS(SELECT 1 FROM build_configurations WHERE id=? AND account_id=? AND project_id=? AND config_sha256=?)',
        [p.config_id, ctx.envelope.account_id, p.project_id, request.config_sha256],
        'RESOURCE_NOT_FOUND',
        404,
        'Configuration not found',
      ),
      guard(
        'account-build-concurrency',
        `(SELECT count(*) FROM source_builds WHERE account_id=? AND ${active})<?`,
        [ctx.envelope.account_id, approved.maxAccountConcurrency],
        'QUOTA_EXCEEDED',
        429,
        'Approved account build concurrency is exhausted',
      ),
      guard(
        'global-build-concurrency',
        `(SELECT count(*) FROM source_builds WHERE ${active})<(SELECT MIN(max_global_concurrency) FROM build_policies WHERE status='active' AND approved_at<=?)`,
        [seconds()],
        'QUOTA_EXCEEDED',
        429,
        'Approved global build concurrency is exhausted',
      ),
    ];
    return {
      resourceId: buildId,
      resourceVersion: 1,
      status: 'accepted' as const,
      guards,
      reservations: [
        {
          meter: 'build_wall_ms',
          window: 'isolated-builder',
          amount: duration,
          creditKind: 'COMPUTE_CREDIT' as const,
          expiresAt: deadline,
        },
      ],
      statements: [
        ...projectCAS(ctx, commandId, p.project_id, p.expected_version),
        ctx.db
          .prepare(
            "INSERT INTO source_builds(id,account_id,project_id,source_snapshot_id,config_id,operation_id,request_json,request_sha256,policy_version,policy_sha256,source_evidence_ref,state,created_at,deadline_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,'queued',?,?)",
          )
          .bind(
            buildId,
            request.account_id,
            request.project_id,
            p.source_snapshot_id,
            p.config_id,
            commandId,
            JSON.stringify(request),
            await hashJSON(request),
            approved.policy.version,
            approved.hash,
            sourceEvidence,
            request.created_at,
            request.deadline_at,
          ),
      ],
      eventType: 'builds.submit',
      reconcile: { nextRunAt: seconds(), deadlineAt: deadline },
    };
  });
}
export async function cancelBuild(ctx: ControlContext, buildId: string) {
  const p = C.cancel(ctx.envelope.payload);
  return executeDomainCommand(ctx, p, async (commandId) => {
    const row = await ctx.db
      .prepare('SELECT * FROM source_builds WHERE id=? AND account_id=?')
      .bind(buildId, ctx.envelope.account_id)
      .first<BuildRow>();
    if (!row) throw notFound();
    if (['ready', 'failed', 'cancelled', 'expired'].includes(row.state))
      return {
        resourceId: buildId,
        resourceVersion: row.version,
        status: 'succeeded' as const,
        resultDetails: {
          build_state: row.state as 'ready' | 'failed' | 'cancelled' | 'expired',
          outcome: 'already_terminated',
        },
        eventType: 'build.cancel.already_terminated',
        guards: [
          guard(
            'build-terminal-version',
            'EXISTS(SELECT 1 FROM source_builds WHERE id=? AND account_id=? AND version=? AND state=?)',
            [buildId, ctx.envelope.account_id, p.expected_version, row.state],
          ),
        ],
      };
    return {
      resourceId: buildId,
      resourceVersion: p.expected_version + 1,
      status: 'accepted' as const,
      guards: [
        guard(
          'build-cancel-version',
          "EXISTS(SELECT 1 FROM source_builds WHERE id=? AND account_id=? AND version=? AND state NOT IN ('ready','failed','cancelled','expired'))",
          [buildId, ctx.envelope.account_id, p.expected_version],
        ),
      ],
      statements: [
        ctx.db
          .prepare(
            'UPDATE source_builds SET cancel_requested=1,version=version+1 WHERE id=? AND account_id=? AND version=?',
          )
          .bind(buildId, ctx.envelope.account_id, p.expected_version),
        changedOne(ctx, commandId, 'cancel-fence'),
        ctx.db
          .prepare(
            "INSERT INTO operation_steps(command_id,step,state,version,updated_at) VALUES(?,'cancel','pending',1,?)",
          )
          .bind(commandId, seconds()),
      ],
      eventType: 'builds.cancel',
    };
  });
}
export async function loadBuild(
  db: D1DatabaseSession,
  buildId: string,
  accountId?: string,
): Promise<StoredBuildRequest> {
  const row = await db
    .prepare(`SELECT * FROM source_builds WHERE id=?${accountId ? ' AND account_id=?' : ''}`)
    .bind(...(accountId ? [buildId, accountId] : [buildId]))
    .first<BuildRow>();
  if (!row) throw notFound();
  const request = buildRequestSchema.parse(JSON.parse(row.request_json));
  requireValue(
    (await hashJSON(request)) === row.request_sha256 &&
      request.account_id === row.account_id &&
      request.project_id === row.project_id &&
      request.build_id === row.id &&
      request.operation_id === row.operation_id,
    'Stored build request is inconsistent',
    'INTEGRITY_MISMATCH',
  );
  return { row, request: immutable(request) };
}
