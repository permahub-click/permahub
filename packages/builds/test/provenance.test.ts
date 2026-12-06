import { describe, expect, test } from 'bun:test';
import { encode, OCI_INDEX, OCI_MANIFEST, verifyCompletedBuild, type Provenance } from '../src/index.ts';
import { completedFixture, d, now, policy } from './fixtures.ts';

describe('trusted publisher completion requires actual digest-addressed OCI content', () => {
  test('verifies signed provenance plus manifest, config and every layer', async () => {
    const f = await completedFixture();
    const result = await verifyCompletedBuild(f.response, f.request, policy, f.trust, f.registry, now);
    expect(result.state).toBe('ready');
    expect(result.image.digest).toBe(f.manifest.digest);
    expect(result.verified_bytes).toBe([...f.blobs.values()].reduce((sum, bytes) => sum + bytes.length, 0));
    expect(Object.isFrozen(result.provenance)).toBe(true);
  });
  const mutations: Partial<Provenance>[] = [
    { account_id: 'other' },
    { project_id: 'other' },
    { build_id: 'other' },
    { operation_id: 'other' },
    { request_sha256: d() },
    { source_sha256: d() },
    { source_commit_sha: 'b'.repeat(40) },
    { config_sha256: d() },
    { definition_sha256: d() },
    { lockfile_sha256: d() },
    { recipe_sha256: d() },
    { builder_image_sha256: d() },
    { platform: 'linux/arm64' },
    { publisher_id: 'unknown' },
    { scanner_version: 'unknown' },
    { policy_version: 'other' },
    { registry_ref: `evil.example/other@${d()}` },
    { retention_until: '2026-12-04T12:00:20.000Z' },
    { started_at: '2026-12-03T12:00:00.000Z' },
    { finished_at: '2026-12-04T12:02:00.000Z' },
    { pull_verified_at: '2026-12-04T12:00:01.000Z' },
    { manifest_sha256: d() },
  ];
  for (const mutation of mutations) {
    test(`rejects correctly signed but mismatched ${Object.keys(mutation)[0]}`, async () => {
      const f = await completedFixture();
      const response = await f.sign({ ...f.provenance, ...mutation });
      await expect(verifyCompletedBuild(response, f.request, policy, f.trust, f.registry, now)).rejects.toThrow();
    });
  }
  test('rejects unsigned/forged/missing/unknown provenance and wrong key', async () => {
    const f = await completedFixture();
    for (const response of [
      { ...f.response, signature: btoa('a'.repeat(64)) },
      { ...f.response, key_id: 'other' },
      { ...f.response, provenance: undefined },
      { ...f.response, provenance: { ...f.provenance, fabricated: true } },
      { ...f.response, state: 'ready' },
    ]) {
      await expect(verifyCompletedBuild(response, f.request, policy, f.trust, f.registry, now)).rejects.toThrow();
    }
  });
  test('rejects changed layer bytes and descriptor size mismatch', async () => {
    const f = await completedFixture();
    f.blobs.set(f.layer.digest, encode('changed'));
    await expect(verifyCompletedBuild(f.response, f.request, policy, f.trust, f.registry, now)).rejects.toThrow();
  });
  test('checks OCI bytes even with valid manifest digest and signature', async () => {
    const f = await completedFixture();
    const manifest = JSON.parse(new TextDecoder().decode(f.blobs.get(f.manifest.digest)!));
    manifest.layers[0].urls = ['https://metadata.internal/credentials'];
    const replacement = await f.store(encode(JSON.stringify(manifest)));
    const provenance = {
      ...f.provenance,
      output_sha256: replacement.digest,
      manifest_sha256: replacement.digest,
      registry_ref: `${f.trust.registry_repository}@${replacement.digest}`,
    };
    await expect(
      verifyCompletedBuild(await f.sign(provenance), f.request, policy, f.trust, f.registry, now),
    ).rejects.toThrow();
  });
  test('checks platform in OCI config independently of attestation', async () => {
    const f = await completedFixture();
    const replacementConfig = await f.store(encode(JSON.stringify({ os: 'linux', architecture: 'arm64' })));
    const manifest = JSON.parse(new TextDecoder().decode(f.blobs.get(f.manifest.digest)!));
    manifest.config = { ...replacementConfig, mediaType: 'application/vnd.oci.image.config.v1+json' };
    const replacement = await f.store(encode(JSON.stringify(manifest)));
    const provenance = {
      ...f.provenance,
      output_sha256: replacement.digest,
      manifest_sha256: replacement.digest,
      registry_ref: `${f.trust.registry_repository}@${replacement.digest}`,
    };
    await expect(
      verifyCompletedBuild(await f.sign(provenance), f.request, policy, f.trust, f.registry, now),
    ).rejects.toThrow();
  });
  test('enforces finite bytes/count limits and required retention', async () => {
    const f = await completedFixture();
    for (const limits of [
      { ...policy, maxOutputBytes: 1 },
      { ...policy, maxBlobCount: 1 },
    ]) {
      await expect(verifyCompletedBuild(f.response, f.request, limits, f.trust, f.registry, now)).rejects.toThrow();
    }
    await expect(
      verifyCompletedBuild(
        f.response,
        f.request,
        policy,
        { ...f.trust, required_retention_until: '2026-12-07T12:00:00.000Z' },
        f.registry,
        now,
      ),
    ).rejects.toThrow();
  });
  test('pins index and selected platform manifest, rejects ambiguous target platforms', async () => {
    const f = await completedFixture();
    const descriptor = {
      digest: f.manifest.digest,
      size: f.manifest.size,
      mediaType: OCI_MANIFEST,
      platform: { os: 'linux', architecture: 'amd64' },
    };
    for (const manifests of [[descriptor], [descriptor, descriptor]]) {
      const index = await f.store(encode(JSON.stringify({ schemaVersion: 2, mediaType: OCI_INDEX, manifests })));
      const provenance = {
        ...f.provenance,
        output_sha256: index.digest,
        media_type: OCI_INDEX as typeof OCI_INDEX,
        registry_ref: `${f.trust.registry_repository}@${index.digest}`,
      };
      const result = verifyCompletedBuild(await f.sign(provenance), f.request, policy, f.trust, f.registry, now);
      if (manifests.length === 1) {
        const verified = await result;
        expect(verified.image.digest).toBe(index.digest);
        expect(verified.image.manifest_digest).toBe(f.manifest.digest);
      } else await expect(result).rejects.toThrow();
    }
  });
});
