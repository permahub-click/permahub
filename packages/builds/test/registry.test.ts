import { describe, expect, test } from 'bun:test';
import {
  createRegistryReader,
  encode,
  hashJSON,
  sha256,
  validatePublicationRequest,
  type BuildFetch,
} from '../src/index.ts';
import { d, now, policy, requestFixture } from './fixtures.ts';

describe('configured OCI distribution readback', () => {
  test('uses exact configured TLS repository and pull-only capability with bounded GET', async () => {
    const bytes = encode('content');
    const digest = await sha256(bytes);
    let requested = '';
    const reader = createRegistryReader({
      repository: 'registry.example/project',
      now: () => now,
      async pullCredential(scope) {
        expect(scope.repository).toBe('registry.example/project');
        expect(scope.digest).toBe(digest);
        return 'pull-token';
      },
      fetch: (async (url, init) => {
        requested = String(url);
        expect(init!.redirect).toBe('error');
        expect((init!.headers as Record<string, string>).authorization).toBe('Bearer pull-token');
        return new Response(bytes.slice().buffer);
      }) as BuildFetch,
    });
    expect(
      await reader.readByDigest('registry.example/project', digest, {
        maxBytes: 100,
        deadlineMs: now + 1000,
        kind: 'blob',
      }),
    ).toEqual(bytes);
    expect(requested).toBe(`https://registry.example/v2/project/blobs/${digest}`);
  });
  test('rejects cross-repository, expired deadline and invalid digest before network', async () => {
    let called = false;
    const reader = createRegistryReader({
      repository: 'registry.example/project',
      now: () => now,
      async pullCredential() {
        return null;
      },
      fetch: async () => {
        called = true;
        return new Response();
      },
    });
    await expect(
      reader.readByDigest('evil.example/project', d(), { maxBytes: 100, deadlineMs: now + 1000, kind: 'manifest' }),
    ).rejects.toThrow();
    await expect(
      reader.readByDigest('registry.example/project', d(), { maxBytes: 100, deadlineMs: now, kind: 'manifest' }),
    ).rejects.toThrow();
    expect(called).toBe(false);
  });
  test('rejects corrupt content, streamed oversized bytes, length header and auth error', async () => {
    const bytes = encode('content');
    for (const response of [
      () => new Response('wrong'),
      () => new Response('a'.repeat(20)),
      () => new Response(bytes.slice().buffer, { headers: { 'content-length': '100' } }),
      () => new Response('sensitive error', { status: 401 }),
    ]) {
      const reader = createRegistryReader({
        repository: 'registry.example/project',
        now: () => now,
        async pullCredential() {
          return null;
        },
        fetch: async () => response(),
      });
      await expect(
        reader.readByDigest('registry.example/project', await sha256(bytes), {
          maxBytes: 10,
          deadlineMs: now + 1000,
          kind: 'blob',
        }),
      ).rejects.toThrow();
    }
  });
  test('aborts timed-out registry request without following token challenges', async () => {
    let aborted = false;
    const reader = createRegistryReader({
      repository: 'registry.example/project',
      now: () => now,
      async pullCredential() {
        return null;
      },
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('timeout'));
          });
        }),
    });
    await expect(
      reader.readByDigest('registry.example/project', d(), { maxBytes: 10, deadlineMs: now + 5, kind: 'blob' }),
    ).rejects.toThrow('OCI content is unavailable');
    expect(aborted).toBe(true);
  });
  test('deadline also bounds stalled credential lookup and a transport ignoring abort', async () => {
    for (const hangCredentials of [true, false]) {
      const reader = createRegistryReader({
        repository: 'registry.example/project',
        now: () => now,
        pullCredential: () => (hangCredentials ? new Promise(() => {}) : Promise.resolve(null)),
        fetch: () => new Promise(() => {}),
      });
      await expect(
        reader.readByDigest('registry.example/project', d(), { maxBytes: 10, deadlineMs: now + 5, kind: 'blob' }),
      ).rejects.toThrow('OCI content is unavailable');
    }
  });
});

test('publisher only accepts bounded owned immutable staging references and exact request hash', async () => {
  const { request } = await requestFixture();
  const input = {
    schema_version: 1 as const,
    request,
    request_sha256: await hashJSON(request),
    staging_ref: 'staging1',
    output_sha256: d(),
    output_bytes: 100,
    scan_receipt_ref: 'scan1',
    authorization_ref: 'publish1',
  };
  expect(await validatePublicationRequest(input, policy, now)).toEqual(input);
  for (const invalid of [
    { ...input, staging_ref: 'https://evil.example/source' },
    { ...input, output_bytes: policy.maxOutputBytes + 1 },
    { ...input, request_sha256: d() },
    { ...input, command: 'exec' },
  ])
    await expect(validatePublicationRequest(invalid, policy, now)).rejects.toThrow();
});
