import {
  assertOwnedSource,
  sourcePath,
  sourceSnapshotSchema,
  validateSourceLimits,
  type SourceLimits,
  type SourceSnapshot,
} from './source.ts';
import {
  choice,
  digest,
  hashJSON,
  id,
  immutable,
  integer,
  record,
  requireValue,
  schema,
  timestamp,
  type Digest,
} from './validation.ts';

export interface BuildPolicy {
  version: string;
  approved_by: string;
  maxWallTimeMs: number;
  maxOutputBytes: number;
  maxLogBytes: number;
  maxResponseBytes: number;
  requestTimeoutMs: number;
  maxBlobCount: number;
  maxCpuMilliUnits: number;
  maxMemoryBytes: number;
  maxScratchBytes: number;
  maxPids: number;
  maxEgressBytes: number;
  network_policy_ref: string;
  maxLogBytesPerSecond: number;
  logRetentionMs: number;
  source_limits: SourceLimits;
}
export const buildPolicySchema = schema<BuildPolicy>((value) => {
  const item = record(value, [
    'version',
    'approved_by',
    'maxWallTimeMs',
    'maxOutputBytes',
    'maxLogBytes',
    'maxResponseBytes',
    'requestTimeoutMs',
    'maxBlobCount',
    'maxCpuMilliUnits',
    'maxMemoryBytes',
    'maxScratchBytes',
    'maxPids',
    'maxEgressBytes',
    'network_policy_ref',
    'maxLogBytesPerSecond',
    'logRetentionMs',
    'source_limits',
  ]);
  return immutable({
    version: id(item.version),
    approved_by: id(item.approved_by),
    maxWallTimeMs: integer(item.maxWallTimeMs, 1),
    maxOutputBytes: integer(item.maxOutputBytes, 1),
    maxLogBytes: integer(item.maxLogBytes, 1),
    maxResponseBytes: integer(item.maxResponseBytes, 1),
    requestTimeoutMs: integer(item.requestTimeoutMs, 1),
    maxBlobCount: integer(item.maxBlobCount, 1),
    maxCpuMilliUnits: integer(item.maxCpuMilliUnits, 1),
    maxMemoryBytes: integer(item.maxMemoryBytes, 1),
    maxScratchBytes: integer(item.maxScratchBytes, 1),
    maxPids: integer(item.maxPids, 1),
    maxEgressBytes: integer(item.maxEgressBytes),
    network_policy_ref: id(item.network_policy_ref),
    maxLogBytesPerSecond: integer(item.maxLogBytesPerSecond, 1),
    logRetentionMs: integer(item.logRetentionMs, 1),
    source_limits: validateSourceLimits(item.source_limits),
  });
});
export interface BuildConfig {
  context_path: string;
  definition_path: string;
  definition_sha256: Digest;
  lockfile_path: string;
  lockfile_sha256: Digest;
  platform: 'linux/amd64' | 'linux/arm64';
}
export const buildConfigSchema = schema<BuildConfig>((value) => {
  const item = record(value, [
    'context_path',
    'definition_path',
    'definition_sha256',
    'lockfile_path',
    'lockfile_sha256',
    'platform',
  ]);
  return immutable({
    context_path: item.context_path === '.' ? '.' : sourcePath(item.context_path, 2048),
    definition_path: sourcePath(item.definition_path, 2048),
    definition_sha256: digest(item.definition_sha256),
    lockfile_path: sourcePath(item.lockfile_path, 2048),
    lockfile_sha256: digest(item.lockfile_sha256),
    platform: choice(item.platform, ['linux/amd64', 'linux/arm64']),
  });
});
export interface BuildRequest {
  schema_version: 1;
  build_id: string;
  operation_id: string;
  account_id: string;
  project_id: string;
  source: SourceSnapshot;
  config: BuildConfig;
  config_sha256: Digest;
  recipe_version: string;
  recipe_sha256: Digest;
  builder_image_sha256: Digest;
  policy_version: string;
  authorization_ref: string;
  created_at: string;
  deadline_at: string;
}
export const buildRequestSchema = schema<BuildRequest>((value) => {
  const item = record(value, [
    'schema_version',
    'build_id',
    'operation_id',
    'account_id',
    'project_id',
    'source',
    'config',
    'config_sha256',
    'recipe_version',
    'recipe_sha256',
    'builder_image_sha256',
    'policy_version',
    'authorization_ref',
    'created_at',
    'deadline_at',
  ]);
  requireValue(item.schema_version === 1, 'Unsupported build protocol');
  const result: BuildRequest = {
    schema_version: 1,
    build_id: id(item.build_id),
    operation_id: id(item.operation_id),
    account_id: id(item.account_id),
    project_id: id(item.project_id),
    source: sourceSnapshotSchema.parse(item.source),
    config: buildConfigSchema.parse(item.config),
    config_sha256: digest(item.config_sha256),
    recipe_version: id(item.recipe_version),
    recipe_sha256: digest(item.recipe_sha256),
    builder_image_sha256: digest(item.builder_image_sha256),
    policy_version: id(item.policy_version),
    authorization_ref: id(item.authorization_ref),
    created_at: timestamp(item.created_at),
    deadline_at: timestamp(item.deadline_at),
  };
  assertOwnedSource(result.source, result.account_id, result.project_id);
  requireValue(
    result.deadline_at > result.created_at && result.source.created_at <= result.created_at,
    'Invalid build/source time order',
  );
  return immutable(result);
});
export async function verifyBuildRequest(value: unknown, policyInput: BuildPolicy, now: number): Promise<BuildRequest> {
  const policy = buildPolicySchema.parse(policyInput);
  const request = buildRequestSchema.parse(value);
  requireValue(Number.isSafeInteger(now), 'Invalid current time');
  requireValue(
    request.policy_version === policy.version &&
      Date.parse(request.deadline_at) > now &&
      Date.parse(request.created_at) <= now &&
      Date.parse(request.deadline_at) - Date.parse(request.created_at) <= policy.maxWallTimeMs,
    'Expired build or policy mismatch',
  );
  requireValue(
    (await hashJSON(request.config)) === request.config_sha256,
    'Build configuration digest mismatch',
    'INTEGRITY_MISMATCH',
  );
  requireValue(
    request.source.archive_bytes <= policy.source_limits.maxArchiveBytes &&
      request.source.expanded_bytes <= policy.source_limits.maxExpandedBytes,
    'Source exceeds configured policy',
    'SOURCE_INVALID',
  );
  return request;
}
export const buildStates = [
  'queued',
  'fetching',
  'building',
  'scanning',
  'publishing',
  'failed',
  'cancelled',
  'expired',
  'unknown',
] as const;
export type PendingBuildState = (typeof buildStates)[number];
export interface BuildObservation {
  schema_version: 1;
  build_id: string;
  operation_id: string;
  request_sha256: Digest;
  observed_at: string;
  state: PendingBuildState;
  reason_code: string | null;
}
export const buildObservationSchema = schema<BuildObservation>((value) => {
  const item = record(value, [
    'schema_version',
    'build_id',
    'operation_id',
    'request_sha256',
    'observed_at',
    'state',
    'reason_code',
  ]);
  requireValue(item.schema_version === 1, 'Unsupported observation version');
  return immutable({
    schema_version: 1,
    build_id: id(item.build_id),
    operation_id: id(item.operation_id),
    request_sha256: digest(item.request_sha256),
    observed_at: timestamp(item.observed_at),
    state: choice(item.state, buildStates),
    reason_code: item.reason_code === null ? null : id(item.reason_code),
  });
});
export function bindObservation(
  observation: { build_id: string; operation_id: string; request_sha256: Digest },
  request: BuildRequest,
  requestHash: Digest,
): void {
  requireValue(
    observation.build_id === request.build_id &&
      observation.operation_id === request.operation_id &&
      observation.request_sha256 === requestHash,
    'Build response binding mismatch',
    'INTEGRITY_MISMATCH',
  );
}
