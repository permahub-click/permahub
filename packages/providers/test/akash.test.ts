import { test, expect } from 'bun:test';
import {
  AkashSandboxClient,
  parsePreviewCommand,
  parseProviderObservation,
  validateSandboxEnvironment,
  type ObservationQuery,
  type SandboxEnvironment,
} from '../src/akash';

// Synthetic contract values: this is not a claim that a usable Akash Sandbox was found.
const env: SandboxEnvironment = {
  network: 'akash-sandbox',
  chain_id: 'fixture-sandbox-1',
  approval_ref: 'fixture-only',
  adapter_url: 'https://adapter.invalid',
  registry_hosts: ['registry.invalid'],
  platforms: ['linux/amd64'],
};
const hash = 'sha256:' + 'a'.repeat(64);
const query: ObservationQuery = {
  schema_version: 1,
  operation_id: 'op',
  workload_id: 'workload',
  desired_generation: 2,
  network: 'akash-sandbox',
  chain_id: env.chain_id,
  image_digest: hash,
};
const command = {
  ...query,
  kind: 'create_preview',
  account_id: 'account',
  policy_version: 'fixture',
  authorization_ref: 'scoped-ref',
  expires_at: '2099-01-01T00:00:00.000Z',
  image: { registry_ref: 'registry.invalid/project/image@' + hash, digest: hash, platform: 'linux/amd64' },
  spec_ref: 'spec_fixture',
  spec_sha256: hash,
  reservation_id: 'reservation',
};
function createCommand() {
  const { image_digest: _, ...result } = command;
  return result;
}
test('Sandbox commands bind chain, digest, registry and platform and reject extra fields', () => {
  const c = createCommand();
  expect(parsePreviewCommand(c, env).image?.digest).toBe(hash);
  for (const bad of [
    { ...c, network: 'mainnet' },
    { ...c, chain_id: 'akashnet-2' },
    { ...c, image: { ...c.image, digest: 'sha256:' + 'b'.repeat(64) } },
    { ...c, image: { ...c.image, registry_ref: c.image.registry_ref.replace('registry.invalid', 'other.invalid') } },
    { ...c, image: { ...c.image, platform: 'linux/arm64' } },
    { ...c, rpc_url: 'https://evil.invalid' },
    { ...c, spec_ref: 'https://evil.invalid' },
    { ...c, expires_at: '2000-01-01T00:00:00.000Z' },
  ])
    expect(() => parsePreviewCommand(bad, env)).toThrow();
  expect(() => validateSandboxEnvironment({ ...env, chain_id: 'akashnet-2' })).toThrow();
});
test('provider timeout or outage returns independent unknown states, never success', async () => {
  let url = '',
    auth = '';
  const fetcher = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      url = String(input);
      auth = new Headers(init?.headers).get('Authorization')!;
      throw new Error('offline');
    },
    { preconnect: fetch.preconnect },
  ) as typeof fetch;
  const result = await new AkashSandboxClient(env, async () => 'fixture-service-token', fetcher).observe(query);
  expect(url).toBe('https://adapter.invalid/v1/observations/query');
  expect(auth).toBe('Bearer fixture-service-token');
  expect(result.status).toBe('unknown');
  expect(result.observation.chain).toBe('unknown');
  expect(result.observation.lease).toBe('unknown');
  expect(result.observation.runtime).toBe('unknown');
});
test('observations reject wrong chain, stale generation, wrong image and unsupported success', () => {
  const observation = {
    ...query,
    observed_at: '2026-01-01T00:00:00.000Z',
    chain: 'unknown',
    lease: 'unknown',
    runtime: 'unknown',
  };
  expect(parseProviderObservation(observation, query, env).runtime).toBe('unknown');
  for (const bad of [
    { ...observation, chain_id: 'akashnet-2' },
    { ...observation, desired_generation: 1 },
    { ...observation, image_digest: 'sha256:' + 'b'.repeat(64) },
    { ...observation, runtime: 'ready' },
    { ...observation, observed_at: '2099-01-01T00:00:00.000Z' },
    { ...observation, extra: true },
  ])
    expect(() => parseProviderObservation(bad, query, env)).toThrow();
});
test('forged successful response rejects instead of disguising invalid data as unavailability', async () => {
  const fetcher = Object.assign(
    async () =>
      Response.json({
        ...query,
        image_digest: 'sha256:' + 'b'.repeat(64),
        observed_at: '2026-01-01T00:00:00.000Z',
        chain: 'confirmed',
        lease: 'active',
        runtime: 'ready',
      }),
    { preconnect: fetch.preconnect },
  ) as typeof fetch;
  await expect(new AkashSandboxClient(env, async () => 'token', fetcher).observe(query)).rejects.toThrow();
});
