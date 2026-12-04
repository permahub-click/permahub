import {
  createSourceSnapshot,
  encode,
  hashJSON,
  sha256,
  validateTarArchive,
  OCI_MANIFEST,
  provenanceSigningBytes,
  type BuildPolicy,
  type BuildRequest,
  type Digest,
  type Provenance,
  type PublisherTrust,
  type RegistryReader,
} from '../src/index.ts';

/** Fixture bounds only, never exported as product policy/defaults. */
export const sourceLimits = {
  maxArchiveBytes: 100_000,
  maxExpandedBytes: 20_000,
  maxFileBytes: 10_000,
  maxEntries: 20,
  maxPathBytes: 200,
  maxExpansionRatio: 10,
};
export const policy: BuildPolicy = {
  version: 'policy1',
  approved_by: 'test-owner',
  maxWallTimeMs: 60_000,
  maxOutputBytes: 100_000,
  maxLogBytes: 1_000,
  maxResponseBytes: 10_000,
  requestTimeoutMs: 5_000,
  maxBlobCount: 20,
  maxCpuMilliUnits: 100,
  maxMemoryBytes: 100_000,
  maxScratchBytes: 100_000,
  maxPids: 10,
  maxEgressBytes: 0,
  network_policy_ref: 'deny-all',
  maxLogBytesPerSecond: 1_000,
  logRetentionMs: 60_000,
  source_limits: sourceLimits,
};
export const created = '2026-12-04T12:00:00.000Z';
export const now = Date.parse('2026-12-04T12:00:30.000Z');
export const d = (char = 'a'): Digest => `sha256:${char.repeat(64)}`;
export function tar(files: { path: string; content?: string; type?: number; mode?: number }[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const file of files) {
    const body = encode(file.content ?? '');
    const header = new Uint8Array(512);
    const put = (start: number, length: number, value: string) => header.set(encode(value).slice(0, length), start);
    const oct = (start: number, length: number, value: number) =>
      put(start, length, `${value.toString(8).padStart(length - 1, '0')}\0`);
    put(0, 100, file.path);
    oct(100, 8, file.mode ?? 0o644);
    oct(108, 8, 0);
    oct(116, 8, 0);
    oct(124, 12, body.length);
    oct(136, 12, 0);
    header.fill(32, 148, 156);
    header[156] = file.type ?? 48;
    put(257, 6, 'ustar\0');
    put(263, 2, '00');
    oct(
      148,
      8,
      header.reduce((sum, byte) => sum + byte, 0),
    );
    chunks.push(header, body, new Uint8Array(Math.ceil(body.length / 512) * 512 - body.length));
  }
  chunks.push(new Uint8Array(1024));
  const result = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
export async function requestFixture(): Promise<{ request: BuildRequest; archive: Uint8Array }> {
  const archive = tar([
    { path: 'Dockerfile', content: 'FROM scratch' },
    { path: 'bun.lock', content: 'locked' },
  ]);
  const validated = await validateTarArchive(archive, sourceLimits);
  const source = createSourceSnapshot(
    {
      id: 'source1',
      account_id: 'account1',
      project_id: 'project1',
      archive_ref: 'archive1',
      commit_sha: 'a'.repeat(40),
      created_at: created,
    },
    validated,
  );
  const config = {
    context_path: '.',
    definition_path: 'Dockerfile',
    definition_sha256: await sha256(encode('FROM scratch')),
    lockfile_path: 'bun.lock',
    lockfile_sha256: await sha256(encode('locked')),
    platform: 'linux/amd64' as const,
  };
  return {
    archive,
    request: {
      schema_version: 1,
      build_id: 'build1',
      operation_id: 'op1',
      account_id: 'account1',
      project_id: 'project1',
      source,
      config,
      config_sha256: await hashJSON(config),
      recipe_version: 'reviewed1',
      recipe_sha256: d('b'),
      builder_image_sha256: d('c'),
      policy_version: policy.version,
      authorization_ref: 'auth1',
      created_at: created,
      deadline_at: '2026-12-04T12:01:00.000Z',
    },
  };
}
export async function completedFixture() {
  const { request, archive } = await requestFixture();
  const keys = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const blobs = new Map<Digest, Uint8Array>();
  const store = async (bytes: Uint8Array) => {
    const digest = await sha256(bytes);
    blobs.set(digest, bytes);
    return { digest, size: bytes.length };
  };
  const layer = await store(encode('opaque-layer-fixture'));
  const config = await store(
    encode(
      JSON.stringify({ os: 'linux', architecture: 'amd64', rootfs: { type: 'layers', diff_ids: [layer.digest] } }),
    ),
  );
  const manifest = await store(
    encode(
      JSON.stringify({
        schemaVersion: 2,
        mediaType: OCI_MANIFEST,
        config: { ...config, mediaType: 'application/vnd.oci.image.config.v1+json' },
        layers: [{ ...layer, mediaType: 'application/vnd.oci.image.layer.v1.tar' }],
      }),
    ),
  );
  const trust: PublisherTrust = {
    publisher_id: 'publisher1',
    key_id: 'provenance1',
    public_key: keys.publicKey,
    registry_repository: 'registry.example/project1',
    scanner_versions: ['scanner1'],
    required_retention_until: '2026-12-05T12:00:00.000Z',
  };
  const provenance: Provenance = {
    schema_version: 1,
    build_id: request.build_id,
    operation_id: request.operation_id,
    account_id: request.account_id,
    project_id: request.project_id,
    request_sha256: await hashJSON(request),
    source_sha256: request.source.content_sha256,
    source_commit_sha: request.source.commit_sha,
    config_sha256: request.config_sha256,
    definition_sha256: request.config.definition_sha256,
    lockfile_sha256: request.config.lockfile_sha256,
    recipe_sha256: request.recipe_sha256,
    builder_image_sha256: request.builder_image_sha256,
    platform: request.config.platform,
    output_sha256: manifest.digest,
    manifest_sha256: manifest.digest,
    registry_ref: `${trust.registry_repository}@${manifest.digest}`,
    media_type: OCI_MANIFEST,
    publisher_id: trust.publisher_id,
    scanner_version: 'scanner1',
    scan_result: 'passed',
    policy_version: policy.version,
    started_at: created,
    finished_at: '2026-12-04T12:00:10.000Z',
    pull_verified_at: '2026-12-04T12:00:11.000Z',
    retention_until: '2026-12-06T12:00:00.000Z',
  };
  const sign = async (value: Provenance) => ({
    schema_version: 1,
    state: 'completed',
    provenance: value,
    key_id: trust.key_id,
    signature: btoa(
      String.fromCharCode(
        ...new Uint8Array(await crypto.subtle.sign('Ed25519', keys.privateKey, provenanceSigningBytes(value).slice())),
      ),
    ),
  });
  const registry: RegistryReader = {
    async readByDigest(repository, digest) {
      if (repository !== trust.registry_repository || !blobs.has(digest)) throw new Error('Missing content');
      return blobs.get(digest)!.slice();
    },
  };
  return {
    request,
    archive,
    trust,
    provenance,
    registry,
    blobs,
    manifest,
    config,
    layer,
    store,
    sign,
    response: await sign(provenance),
  };
}
