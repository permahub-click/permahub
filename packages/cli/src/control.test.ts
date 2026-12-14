import { describe, expect, it } from 'bun:test';
import { fromBase64, hex, privateKey, type KeyFile } from '@permahub/shared';
import { verifyV2Envelope } from '@permahub/shared/contracts/v2';
import { ApiFailure, controlRequest, resolveControlRoute } from './control';

async function fixtureKey(): Promise<KeyFile> {
  const seed = '27'.repeat(32),
    jwk = await crypto.subtle.exportKey('jwk', await privateKey(seed));
  return { version: 1, algorithm: 'ed25519', private_key: seed, public_key: hex(fromBase64(jwk.x!)) };
}
describe('signed control-plane CLI transport', () => {
  it('maps v2 key lifecycle commands to account-scoped signed routes', () => {
    expect(resolveControlRoute('key', 'add', 'account-fixture')).toEqual({
      path: '/api/v2/accounts/account-fixture/keys/add',
      action: 'keys.add',
    });
    expect(resolveControlRoute('key', 'revoke', 'account-fixture')).toEqual({
      path: '/api/v2/accounts/account-fixture/keys/revoke',
      action: 'keys.revoke',
    });
    expect(() => resolveControlRoute('key', 'revoke')).toThrow('resource ID');
  });
  it('signs add and revoke payloads through the normal key lifecycle transport', async () => {
    const key = await fixtureKey();
    for (const action of ['add', 'revoke']) {
      const route = resolveControlRoute('key', action, `acct_${key.public_key}`)!;
      const payload = { idempotency_key: `fixture-${action}`, expected_version: 1, key_id: 'additional-key' };
      const result = await controlRequest(
        {
          api: 'https://api.invalid',
          key,
          environment: 'sandbox',
          fetch: async (_url, init) => {
            const signed = await verifyV2Envelope(JSON.parse(String(init!.body)), {
              method: 'POST',
              path: route.path,
              action: route.action,
              environment: 'sandbox',
            });
            expect(signed.payload).toEqual(payload);
            return Response.json({ status: 'succeeded' });
          },
        },
        route.path,
        route.action,
        payload,
      );
      expect(result).toEqual({ status: 'succeeded' });
    }
  });
  it('maps every product to explicit signed routes and rejects ambiguous resource IDs', () => {
    expect(resolveControlRoute('bucket', 'create')).toEqual({ path: '/api/v2/bucket', action: 'bucket.create' });
    expect(resolveControlRoute('site', 'rollback', 'site-1')).toEqual({
      path: '/api/v2/sites/site-1/rollback',
      action: 'sites.rollback',
    });
    expect(resolveControlRoute('fullstack', 'preview', 'service-1')).toEqual({
      path: '/api/v2/services/service-1/preview',
      action: 'services.preview',
    });
    expect(resolveControlRoute('appforge', 'deploy-preview', 'release-1')).toEqual({
      path: '/api/v2/appforge/releases/release-1/deploy-preview',
      action: 'appforge.preview.deploy',
    });
    expect(() => resolveControlRoute('workload', 'stop', '../wrong')).toThrow();
    expect(() => resolveControlRoute('workload', 'stop')).toThrow('resource ID');
    expect(() => resolveControlRoute('bucket', 'list', 'unscoped')).toThrow('filters');
  });
  it('binds account, action, environment and path without sending private keys', async () => {
    const key = await fixtureKey();
    const result = await controlRequest(
      {
        api: 'http://127.0.0.1:8787',
        key,
        environment: 'local',
        fetch: async (url, init) => {
          expect(String(url)).toBe('http://127.0.0.1:8787/api/v2/usage/query');
          expect(init!.redirect).toBe('error');
          const raw = String(init!.body);
          expect(raw).not.toContain(key.private_key);
          const e = await verifyV2Envelope(JSON.parse(raw), {
            method: 'POST',
            path: '/api/v2/usage/query',
            action: 'usage.query',
            environment: 'local',
          });
          expect(e.account_id).toBe(`acct_${key.public_key}`);
          expect(e.payload).toEqual({ limit: 1 });
          return Response.json({ items: [], next_cursor: null });
        },
      },
      '/api/v2/usage/query',
      'usage.query',
      { limit: 1 },
    );
    expect(result).toEqual({ items: [], next_cursor: null });
  });
  it('does not follow redirects or retry unknown mutations', async () => {
    let calls = 0;
    await expect(
      controlRequest(
        {
          api: 'https://api.permahub.click',
          key: await fixtureKey(),
          environment: 'sandbox',
          fetch: async () => {
            calls++;
            throw new Error('connection interrupted');
          },
        },
        '/api/v2/projects',
        'projects.create',
        { idempotency_key: 'stable' },
      ),
    ).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN', retryable: true });
    expect(calls).toBe(1);
  });
  it('preserves structured policy errors and rejects unsafe API origins', async () => {
    const key = await fixtureKey();
    await expect(
      controlRequest(
        { api: 'http://example.com', key, environment: 'local' },
        '/api/v2/usage/query',
        'usage.query',
        {},
      ),
    ).rejects.toThrow('HTTPS origin');
    await expect(
      controlRequest(
        {
          api: 'https://api.permahub.click',
          key,
          environment: 'sandbox',
          fetch: async () =>
            Response.json(
              {
                error: {
                  code: 'POLICY_UNCONFIGURED',
                  message: 'Approved compute policy required',
                  retryable: false,
                  request_id: 'request-1',
                },
              },
              { status: 503 },
            ),
        },
        '/api/v2/projects',
        'projects.create',
        {},
      ),
    ).rejects.toMatchObject({ code: 'POLICY_UNCONFIGURED', status: 503, requestId: 'request-1', retryable: false });
  });
});

it('reports the failed signed action and safe cause without echoing exception text', async () => {
  const key = await fixtureKey();
  for (const code of ['ECONNRESET', 'ENOTFOUND', 'sensitive']) {
    const error = await controlRequest(
      {
        api: 'https://api.invalid',
        environment: 'sandbox',
        key,
        fetch: async () => {
          throw Object.assign(Error('sensitive'), { code });
        },
      },
      '/api/v2/accounts/test/keys/add',
      'keys.add',
      {},
    ).catch((e) => e);
    if (!(error instanceof ApiFailure)) throw Error('Expected a structured API failure');
    expect(error.code).toBe('OUTCOME_UNKNOWN');
    expect(error.message).toContain('keys.add');
    expect(error.message).toContain(code === 'sensitive' ? 'TRANSPORT' : code);
    expect(error.message).not.toContain('sensitive');
  }
});
