import { describe, expect, test } from 'bun:test';
import {
  createBuildClient,
  encode,
  hashJSON,
  sha256,
  type BuildClientOptions,
  type BuildFetch,
  type ServiceCredentialScope,
} from '../src/index.ts';
import { completedFixture, created, d, now, policy } from './fixtures.ts';

const json = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
async function setup() {
  const f = await completedFixture();
  const scopes: ServiceCredentialScope[] = [];
  const calls: { url: string; init: RequestInit }[] = [];
  const options: BuildClientOptions = {
    policy,
    publisher: f.trust,
    registry: f.registry,
    now: () => now,
    builder: {
      endpoint: 'https://builder.example',
      audience: 'builder1',
      isolation_review_ref: 'review1',
      recipes: [
        {
          version: f.request.recipe_version,
          recipe_sha256: f.request.recipe_sha256,
          builder_image_sha256: f.request.builder_image_sha256,
        },
      ],
      async credential(scope) {
        scopes.push(scope);
        return 'scoped-token';
      },
    },
    fetch: (async (url: unknown, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return json({
        schema_version: 1,
        build_id: f.request.build_id,
        operation_id: f.request.operation_id,
        request_sha256: await hashJSON(f.request),
        observed_at: created,
        state: 'queued',
        reason_code: null,
      });
    }) as BuildFetch,
  };
  return { ...f, options, scopes, calls };
}
describe('narrow authenticated external build client', () => {
  test('submits exact immutable request with finite policy and action-scoped authentication', async () => {
    const f = await setup();
    const client = createBuildClient(f.options);
    const result = await client.submit(f.request);
    expect(result.state).toBe('queued');
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe('https://builder.example/internal/builds/v1/submit');
    expect(f.calls[0]!.init.redirect).toBe('error');
    expect((f.calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer scoped-token');
    const body = JSON.parse(String(f.calls[0]!.init.body));
    expect(body.request).toEqual(f.request);
    expect(body.policy).toEqual(policy);
    expect(f.scopes[0]!.action).toBe('submit');
    expect(f.scopes[0]!.account_id).toBe(f.request.account_id);
    expect(f.scopes[0]!.request_sha256).toBe(await hashJSON(f.request));
  });
  test('no configuration means no network; registry is also required before submission', async () => {
    const f = await setup();
    for (const missing of [{ policy: null }, { builder: null }, { publisher: null }, { registry: null }]) {
      await expect(createBuildClient({ ...f.options, ...missing }).submit(f.request)).rejects.toThrow();
    }
    expect(f.calls).toHaveLength(0);
  });
  test('rejects mutable recipes/unreviewed builder and unsafe endpoint before network', async () => {
    const f = await setup();
    await expect(createBuildClient(f.options).submit({ ...f.request, recipe_sha256: d() })).rejects.toThrow();
    for (const endpoint of [
      'http://builder.example',
      'https://builder.example/path',
      'https://user:password@builder.example',
      'https://builder.example/?proxy=evil',
    ]) {
      await expect(
        createBuildClient({ ...f.options, builder: { ...f.options.builder!, endpoint } }).submit(f.request),
      ).rejects.toThrow();
    }
    expect(f.calls).toHaveLength(0);
  });
  test('transport ambiguity is unknown and never automatically retried', async () => {
    const f = await setup();
    let calls = 0;
    const client = createBuildClient({
      ...f.options,
      fetch: (async () => {
        calls++;
        throw new Error('token secret detail');
      }) as BuildFetch,
    });
    expect(await client.submit(f.request)).toMatchObject({ state: 'unknown', reason_code: 'OUTCOME_UNKNOWN' });
    expect(await client.cancel(f.request)).toMatchObject({ state: 'unknown' });
    expect(calls).toBe(2);
    await expect(client.readBuildLog(f.request, null)).rejects.toThrow('Build logs are unavailable');
  });
  test('HTTP errors carry no false failure/success claim or raw secret response', async () => {
    const f = await setup();
    const client = createBuildClient({
      ...f.options,
      fetch: (async () => new Response('secret material', { status: 503 })) as BuildFetch,
    });
    expect(await client.submit(f.request)).toMatchObject({ state: 'unknown' });
  });
  test('bounded timeout aborts request and leaves unknown outcome', async () => {
    const f = await setup();
    let aborted = false;
    const client = createBuildClient({
      ...f.options,
      policy: { ...policy, requestTimeoutMs: 5 },
      fetch: ((_url: unknown, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
          });
        })) as BuildFetch,
    });
    expect((await client.submit(f.request)).state).toBe('unknown');
    expect(aborted).toBe(true);
  });
  test('rejects malformed, oversized, cross-job and forged ready responses', async () => {
    const f = await setup();
    for (const response of [
      () => new Response('bad', { headers: { 'content-type': 'application/json' } }),
      () => json({ state: 'ready' }),
      () => json({ ...f.response, signature: btoa('x'.repeat(64)) }),
      () =>
        json({
          schema_version: 1,
          build_id: 'other',
          operation_id: f.request.operation_id,
          request_sha256: d(),
          observed_at: created,
          state: 'queued',
          reason_code: null,
        }),
      () => json({ padding: 'x'.repeat(policy.maxResponseBytes + 1) }),
    ]) {
      await expect(
        createBuildClient({ ...f.options, fetch: (async () => response()) as BuildFetch }).getStatus(f.request),
      ).rejects.toThrow();
    }
  });
  test('credential resolution is deadline bounded and cannot leave submit hanging', async () => {
    const f = await setup();
    const client = createBuildClient({
      ...f.options,
      policy: { ...policy, requestTimeoutMs: 5 },
      builder: { ...f.options.builder!, credential: () => new Promise(() => {}) },
    });
    expect((await client.submit(f.request)).state).toBe('unknown');
    expect(f.calls).toHaveLength(0);
  });
  test('external completed result is independently verified before ready', async () => {
    const f = await setup();
    const client = createBuildClient({ ...f.options, fetch: (async () => json(f.response)) as BuildFetch });
    expect((await client.getStatus(f.request)).state).toBe('ready');
    await expect(client.cancel(f.request)).rejects.toThrow(); // cancel cannot publish a completed artifact
    f.blobs.set(f.layer.digest, encode('tampered'));
    await expect(client.getStatus(f.request)).rejects.toThrow();
  });
  test('query/cancel remain available for reconciliation after build deadline', async () => {
    const f = await setup();
    const client = createBuildClient({ ...f.options, now: () => now + 90_000, publisher: null, registry: null });
    expect((await client.getStatus(f.request)).state).toBe('queued');
    expect((await client.cancel(f.request)).state).toBe('queued');
    expect(f.scopes.map((scope) => scope.action)).toEqual(['query', 'cancel']);
  });
  test('log pages remain build-scoped, bounded, ordered and digest verified', async () => {
    const f = await setup();
    const page = {
      schema_version: 1,
      build_id: f.request.build_id,
      operation_id: f.request.operation_id,
      request_sha256: await hashJSON(f.request),
      kind: 'build',
      observed_at: created,
      retention_until: '2026-12-05T12:00:00.000Z',
      state: 'available',
      cursor: null,
      next_cursor: 'cursor1',
      truncated: false,
      gapped: false,
      chunks: [{ sequence: 0, timestamp: created, text: 'line\n', sha256: await sha256(encode('line\n')) }],
    };
    const read = (value: unknown) =>
      createBuildClient({ ...f.options, fetch: (async () => json(value)) as BuildFetch }).readBuildLog(f.request, null);
    expect((await read(page)).chunks[0]!.text).toBe('line\n');
    for (const invalid of [
      { ...page, kind: 'runtime' },
      { ...page, chunks: [{ ...page.chunks[0], text: 'changed' }] },
      { ...page, cursor: 'wrong' },
      { ...page, chunks: [page.chunks[0], page.chunks[0]] },
      { ...page, state: 'unavailable' },
    ])
      await expect(read(invalid)).rejects.toThrow();
  });
});
