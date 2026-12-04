import {
  bindObservation,
  buildPolicySchema,
  buildRequestSchema,
  type BuildPolicy,
  type BuildRequest,
} from './protocol.ts';
import {
  canonical,
  choice,
  digest,
  encode,
  hashJSON,
  id,
  immutable,
  integer,
  record,
  requireValue,
  schema,
  sha256,
  text,
  timestamp,
  type Digest,
} from './validation.ts';

export const OCI_MANIFEST = 'application/vnd.oci.image.manifest.v1+json';
export const OCI_INDEX = 'application/vnd.oci.image.index.v1+json';
export interface Provenance {
  schema_version: 1;
  build_id: string;
  operation_id: string;
  account_id: string;
  project_id: string;
  request_sha256: Digest;
  source_sha256: Digest;
  source_commit_sha: string | null;
  config_sha256: Digest;
  definition_sha256: Digest;
  lockfile_sha256: Digest;
  recipe_sha256: Digest;
  builder_image_sha256: Digest;
  platform: 'linux/amd64' | 'linux/arm64';
  output_sha256: Digest;
  manifest_sha256: Digest;
  registry_ref: string;
  media_type: typeof OCI_MANIFEST | typeof OCI_INDEX;
  publisher_id: string;
  scanner_version: string;
  scan_result: 'passed';
  policy_version: string;
  started_at: string;
  finished_at: string;
  pull_verified_at: string;
  retention_until: string;
}
const provenanceKeys = [
  'schema_version',
  'build_id',
  'operation_id',
  'account_id',
  'project_id',
  'request_sha256',
  'source_sha256',
  'source_commit_sha',
  'config_sha256',
  'definition_sha256',
  'lockfile_sha256',
  'recipe_sha256',
  'builder_image_sha256',
  'platform',
  'output_sha256',
  'manifest_sha256',
  'registry_ref',
  'media_type',
  'publisher_id',
  'scanner_version',
  'scan_result',
  'policy_version',
  'started_at',
  'finished_at',
  'pull_verified_at',
  'retention_until',
] as const;
export const provenanceSchema = schema<Provenance>((value) => {
  const item = record(value, provenanceKeys);
  requireValue(
    item.schema_version === 1 && item.scan_result === 'passed',
    'Missing successful scan or provenance version',
  );
  requireValue(
    item.source_commit_sha === null ||
      (typeof item.source_commit_sha === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(item.source_commit_sha)),
    'Invalid source commit',
  );
  return immutable({
    schema_version: 1,
    build_id: id(item.build_id),
    operation_id: id(item.operation_id),
    account_id: id(item.account_id),
    project_id: id(item.project_id),
    request_sha256: digest(item.request_sha256),
    source_sha256: digest(item.source_sha256),
    source_commit_sha: item.source_commit_sha as string | null,
    config_sha256: digest(item.config_sha256),
    definition_sha256: digest(item.definition_sha256),
    lockfile_sha256: digest(item.lockfile_sha256),
    recipe_sha256: digest(item.recipe_sha256),
    builder_image_sha256: digest(item.builder_image_sha256),
    platform: choice(item.platform, ['linux/amd64', 'linux/arm64']),
    output_sha256: digest(item.output_sha256),
    manifest_sha256: digest(item.manifest_sha256),
    registry_ref: text(item.registry_ref),
    media_type: choice(item.media_type, [OCI_MANIFEST, OCI_INDEX]),
    publisher_id: id(item.publisher_id),
    scanner_version: id(item.scanner_version),
    scan_result: 'passed',
    policy_version: id(item.policy_version),
    started_at: timestamp(item.started_at),
    finished_at: timestamp(item.finished_at),
    pull_verified_at: timestamp(item.pull_verified_at),
    retention_until: timestamp(item.retention_until),
  });
});
export interface PublisherTrust {
  publisher_id: string;
  key_id: string;
  public_key: CryptoKey;
  registry_repository: string;
  scanner_versions: readonly string[];
  /** Backend supplies the required workload lifetime plus approved rollback retention. */
  required_retention_until: string;
}
/** Registry implementation is a trusted configured port, never a URL supplied by a job.
 * It must enforce TLS/redirect/DNS policies and stop streaming at maxBytes/deadline.
 * It receives a repository identity and digest, never credentials from source or logs.
 */
export interface RegistryReader {
  readByDigest(
    repository: string,
    digest: Digest,
    options: { maxBytes: number; deadlineMs: number; kind: 'manifest' | 'blob' },
  ): Promise<Uint8Array>;
}
export interface VerifiedBuild {
  state: 'ready';
  build_id: string;
  operation_id: string;
  request_sha256: Digest;
  image: { registry_ref: string; digest: Digest; manifest_digest: Digest; platform: string };
  provenance: Provenance;
  provenance_sha256: Digest;
  verified_bytes: number;
  verified_at: string;
}
export function provenanceSigningBytes(provenance: Provenance): Uint8Array {
  return encode(`permahub.build-provenance.v1\n${canonical(provenance)}`);
}
export function decodeBase64(value: unknown, length?: number): Uint8Array {
  requireValue(
    typeof value === 'string' && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value),
    'Invalid base64',
  );
  requireValue(length === undefined || value.length === Math.ceil(length / 3) * 4, 'Invalid base64 length');
  const decoded = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  requireValue(
    btoa(String.fromCharCode(...decoded)) === value && (length === undefined || decoded.length === length),
    'Invalid base64 length',
  );
  return decoded;
}
export function validateRepository(value: string): string {
  requireValue(
    /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?\/[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/.test(
      value,
    ),
    'Invalid configured registry repository',
  );
  const host = value.split('/')[0]!;
  requireValue(host.includes('.') && !host.includes('..'), 'Registry requires a configured hostname');
  return value;
}
function json(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    throw new Error('Invalid OCI JSON');
  }
}
interface Descriptor {
  digest: Digest;
  size: number;
  mediaType: string;
  platform?: { os: string; architecture: string };
}
function descriptor(value: unknown): Descriptor {
  const item = record(value, ['mediaType', 'digest', 'size', 'platform', 'annotations']);
  // External descriptor URLs/data are deliberately unsupported: never fetch arbitrary origins.
  const result: Descriptor = {
    digest: digest(item.digest),
    size: integer(item.size, 1),
    mediaType: text(item.mediaType),
  };
  if (item.platform !== undefined) {
    const platform = record(item.platform, ['os', 'architecture']);
    result.platform = { os: text(platform.os), architecture: text(platform.architecture) };
  }
  return result;
}
/** Only this function can promote the external `completed` observation to product `ready`.
 * The dedicated publisher signs provenance; registry bytes are independently hashed here.
 */
export async function verifyCompletedBuild(
  value: unknown,
  requestInput: BuildRequest,
  policyInput: BuildPolicy,
  trust: PublisherTrust,
  registry: RegistryReader,
  now: number,
): Promise<VerifiedBuild> {
  const request = buildRequestSchema.parse(requestInput);
  const policy = buildPolicySchema.parse(policyInput);
  const response = record(value, ['schema_version', 'state', 'provenance', 'key_id', 'signature']);
  requireValue(response.schema_version === 1 && response.state === 'completed', 'Expected completed build evidence');
  const provenance = provenanceSchema.parse(response.provenance);
  const requestHash = await hashJSON(request);
  bindObservation(provenance, request, requestHash);
  requireValue(
    provenance.account_id === request.account_id &&
      provenance.project_id === request.project_id &&
      provenance.source_sha256 === request.source.content_sha256 &&
      provenance.source_commit_sha === request.source.commit_sha &&
      provenance.config_sha256 === request.config_sha256 &&
      (await hashJSON(request.config)) === request.config_sha256 &&
      provenance.definition_sha256 === request.config.definition_sha256 &&
      provenance.lockfile_sha256 === request.config.lockfile_sha256 &&
      provenance.recipe_sha256 === request.recipe_sha256 &&
      provenance.builder_image_sha256 === request.builder_image_sha256 &&
      provenance.platform === request.config.platform &&
      provenance.policy_version === policy.version &&
      request.policy_version === policy.version,
    'Provenance input mismatch',
    'INTEGRITY_MISMATCH',
  );
  requireValue(
    provenance.publisher_id === trust.publisher_id &&
      response.key_id === trust.key_id &&
      trust.scanner_versions.includes(provenance.scanner_version),
    'Untrusted publisher or scanner',
    'INTEGRITY_MISMATCH',
  );
  requireValue(
    trust.public_key.type === 'public' && trust.public_key.algorithm.name === 'Ed25519',
    'Expected dedicated Ed25519 provenance public key',
  );
  requireValue(
    await crypto.subtle.verify(
      'Ed25519',
      trust.public_key,
      decodeBase64(response.signature, 64).slice(),
      provenanceSigningBytes(provenance).slice(),
    ),
    'Invalid provenance signature',
    'INTEGRITY_MISMATCH',
  );
  const nowISO = new Date(integer(now)).toISOString();
  requireValue(
    provenance.started_at >= request.created_at &&
      provenance.finished_at >= provenance.started_at &&
      provenance.finished_at <= request.deadline_at &&
      Date.parse(provenance.finished_at) - Date.parse(provenance.started_at) <= policy.maxWallTimeMs &&
      provenance.pull_verified_at >= provenance.finished_at &&
      provenance.pull_verified_at <= nowISO &&
      provenance.retention_until >= timestamp(trust.required_retention_until) &&
      provenance.retention_until > nowISO,
    'Expired or inconsistent publisher evidence',
    'INTEGRITY_MISMATCH',
  );
  const repository = validateRepository(trust.registry_repository);
  requireValue(
    provenance.registry_ref === `${repository}@${provenance.output_sha256}`,
    'OCI repository/digest mismatch',
    'INTEGRITY_MISMATCH',
  );
  let total = 0;
  let count = 0;
  const deadline = now + policy.requestTimeoutMs;
  const cache = new Map<Digest, Uint8Array>();
  const read = async (expected: Digest, size?: number, kind: 'manifest' | 'blob' = 'blob'): Promise<Uint8Array> => {
    const cached = cache.get(expected);
    if (cached) {
      requireValue(size === undefined || cached.length === size, 'Inconsistent descriptor size', 'INTEGRITY_MISMATCH');
      return cached;
    }
    requireValue(
      ++count <= policy.maxBlobCount &&
        total < policy.maxOutputBytes &&
        (size === undefined || size <= policy.maxOutputBytes - total),
      'OCI output limit exceeded',
    );
    const bytes = await registry.readByDigest(repository, expected, {
      maxBytes: policy.maxOutputBytes - total,
      deadlineMs: deadline,
      kind,
    });
    requireValue(
      bytes instanceof Uint8Array &&
        bytes.length > 0 &&
        bytes.length <= policy.maxOutputBytes - total &&
        (size === undefined || bytes.length === size),
      'OCI size mismatch',
      'INTEGRITY_MISMATCH',
    );
    requireValue((await sha256(bytes)) === expected, 'OCI content digest mismatch', 'INTEGRITY_MISMATCH');
    total += bytes.length;
    cache.set(expected, bytes);
    return bytes;
  };
  let manifestBytes = await read(provenance.output_sha256, undefined, 'manifest');
  if (provenance.media_type === OCI_INDEX) {
    const index = record(json(manifestBytes), ['schemaVersion', 'mediaType', 'manifests', 'annotations']);
    requireValue(
      index.schemaVersion === 2 &&
        index.mediaType === OCI_INDEX &&
        Array.isArray(index.manifests) &&
        index.manifests.length > 0 &&
        index.manifests.length <= policy.maxBlobCount,
      'Invalid OCI index',
    );
    const candidates = index.manifests
      .map(descriptor)
      .filter((item) => `${item.platform?.os}/${item.platform?.architecture}` === request.config.platform);
    requireValue(
      candidates.length === 1 &&
        candidates[0]!.digest === provenance.manifest_sha256 &&
        candidates[0]!.mediaType === OCI_MANIFEST,
      'Missing or ambiguous OCI platform',
      'INTEGRITY_MISMATCH',
    );
    manifestBytes = await read(candidates[0]!.digest, candidates[0]!.size, 'manifest');
  } else
    requireValue(
      provenance.manifest_sha256 === provenance.output_sha256,
      'Manifest digest mismatch',
      'INTEGRITY_MISMATCH',
    );
  const manifest = record(json(manifestBytes), ['schemaVersion', 'mediaType', 'config', 'layers', 'annotations']);
  requireValue(
    manifest.schemaVersion === 2 &&
      manifest.mediaType === OCI_MANIFEST &&
      Array.isArray(manifest.layers) &&
      manifest.layers.length <= policy.maxBlobCount,
    'Invalid OCI manifest',
  );
  const config = descriptor(manifest.config);
  requireValue(config.mediaType === 'application/vnd.oci.image.config.v1+json', 'Unsupported OCI config');
  const imageConfig = json(await read(config.digest, config.size));
  requireValue(
    imageConfig !== null && typeof imageConfig === 'object' && !Array.isArray(imageConfig),
    'Invalid OCI image config',
  );
  const configObject = imageConfig as Record<string, unknown>;
  requireValue(
    `${configObject.os}/${configObject.architecture}` === request.config.platform,
    'OCI config platform mismatch',
    'INTEGRITY_MISMATCH',
  );
  const rootfs = record(configObject.rootfs, ['type', 'diff_ids']);
  requireValue(
    rootfs.type === 'layers' && Array.isArray(rootfs.diff_ids) && rootfs.diff_ids.length === manifest.layers.length,
    'Invalid OCI root filesystem',
  );
  rootfs.diff_ids.forEach(digest);
  for (const layer of manifest.layers.map(descriptor)) {
    requireValue(
      [
        'application/vnd.oci.image.layer.v1.tar',
        'application/vnd.oci.image.layer.v1.tar+gzip',
        'application/vnd.oci.image.layer.v1.tar+zstd',
      ].includes(layer.mediaType),
      'Unsupported OCI layer',
    );
    await read(layer.digest, layer.size);
  }
  return immutable({
    state: 'ready',
    build_id: request.build_id,
    operation_id: request.operation_id,
    request_sha256: requestHash,
    image: {
      registry_ref: provenance.registry_ref,
      digest: provenance.output_sha256,
      manifest_digest: provenance.manifest_sha256,
      platform: provenance.platform,
    },
    provenance,
    provenance_sha256: await hashJSON(provenance),
    verified_bytes: total,
    verified_at: nowISO,
  });
}
