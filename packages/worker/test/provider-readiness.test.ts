import { createExecutionContext, env, fetchMock, SELF, waitOnExecutionContext } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/core';
import { providerReadiness } from '../src/modules/provider-readiness';
import { createRuntimeProductPorts } from '../src/modules/products/runtime';
import { createRuntimeStorageRenewalPort } from '../src/modules/products/renewal-port';

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
});

describe('static provider evidence boundaries', () => {
  it('matches the injected readback and renewal constructors for all 8 declaration subsets', () => {
    for (let mask = 0; mask < 8; mask++) {
      const vars = {
        IRYS_DEVNET_GATEWAY: mask & 1 ? 'https://gateway.invalid' : undefined,
        RENEWAL_PUBLISHER_URL: mask & 2 ? 'https://publisher.invalid' : undefined,
      };
      const runtime = { ...env, ...vars, RENEWAL_PUBLISHER_TOKEN: mask & 4 ? 'fixture-only' : undefined };
      const report = providerReadiness(vars, mask & 4 ? ['RENEWAL_PUBLISHER_TOKEN'] : []);
      const products = createRuntimeProductPorts(runtime as Env);
      const port = createRuntimeStorageRenewalPort(env.CONTROL_DB.withSession('first-primary'), runtime);
      expect(report.ports.irysReadback.status === 'CONFIGURED_UNVERIFIED').toBe(Boolean(products.verifyGeneration));
      expect(report.ports.renewal.status === 'CONFIGURED_UNVERIFIED').toBe(Boolean(port));
      expect(report.liveVerified).toBe(false);
      expect(products.backupForge).toBeUndefined();
      expect(products.admitPreview).toBeUndefined();
      expect(products.verifyForge).toBeUndefined();
    }
  });

  it('keeps invalid origins and legacy gateways out of the native readback and renewal paths', () => {
    for (const gateway of [
      'https://arweave.net',
      'https://turbo-gateway.com',
      'http://native.invalid',
      'https://u:p@private.invalid',
      'https://gateway.invalid/network',
    ]) {
      const vars = { IRYS_DEVNET_GATEWAY: gateway, RENEWAL_PUBLISHER_URL: 'https://publisher.invalid' };
      const { ports } = providerReadiness(vars, ['RENEWAL_PUBLISHER_TOKEN']);
      expect(ports.irysReadback.status).toBe('POLICY_UNCONFIGURED');
      expect(ports.renewal.status).toBe('POLICY_UNCONFIGURED');
    }
  });

  it('does not treat arbitrary JSON as trusted ports, live evidence or permission to publish', () => {
    const report = providerReadiness(
      {
        BUILD_PIPELINE: { state: 'ready' },
        AKASH_OBSERVATION_ADAPTER: true,
        STORAGE_RENEWAL: true,
        ENABLE_V2_IRYS_WRITE: 'true',
        IRYS_DEVNET_GATEWAY: 'https://gateway.invalid',
        backupForge: 'verified',
        verifyForge: 'published',
        admitPreview: 'deployed',
      },
      [],
    );
    expect(report.liveVerified).toBe(false);
    for (const [name, port] of Object.entries(report.ports)) {
      if (name !== 'irysReadback' && name !== 'renewal') expect(port.status).toBe('DEPENDENCY_UNAVAILABLE');
      for (const value of [port.owner, port.requires, port.credentials, port.timeout, port.recovery]) {
        expect(value.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('local Worker deployment smoke', () => {
  it('serves HTTP and runs maintenance against migrated local D1 without provider credentials', async () => {
    expect(await (await SELF.fetch('https://api.invalid/')).json()).toMatchObject({ service: 'Permahub' });
    expect(await (await SELF.fetch('https://api.invalid/api/auth/config')).json()).toMatchObject({ configured: false });
    const db = env.CONTROL_DB.withSession('first-primary');
    await db
      .prepare("INSERT INTO account_auth_rate_limits VALUES ('old-smoke', 1, 1), ('new-smoke', unixepoch(), 1)")
      .run();
    const ctx = createExecutionContext();
    worker.scheduled({ cron: '*/5 * * * *' } as ScheduledController, env as Env, ctx);
    await waitOnExecutionContext(ctx);
    expect((await db.prepare('SELECT scope FROM account_auth_rate_limits').all()).results).toEqual([
      { scope: 'new-smoke' },
    ]);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM storage_renewal_jobs').first()).toEqual({ n: 0 });
  });
});
