import { boundedBody, digest, https, integer, ProviderError, record, text, timestamp } from './validation';

export type SandboxEnvironment = {
  network: 'akash-sandbox';
  chain_id: string;
  approval_ref: string;
  adapter_url: string;
  registry_hosts: readonly string[];
  platforms: readonly string[];
};
export type PreviewCommand = {
  schema_version: 1;
  kind: 'create_preview' | 'update_preview' | 'stop_preview';
  operation_id: string;
  account_id: string;
  workload_id: string;
  desired_generation: number;
  network: 'akash-sandbox';
  chain_id: string;
  policy_version: string;
  authorization_ref: string;
  expires_at: string;
  image?: { registry_ref: string; digest: string; platform: string };
  spec_ref?: string;
  spec_sha256?: string;
  reservation_id?: string;
  deployment_ref?: string;
  reason?: 'user' | 'expiry' | 'safety';
};
export function validateSandboxEnvironment(value: SandboxEnvironment): void {
  if (
    value.network !== 'akash-sandbox' ||
    !/^[-a-zA-Z0-9._]{1,128}$/.test(value.chain_id) ||
    /^akashnet(?:-|$)/i.test(value.chain_id)
  )
    throw new ProviderError('NETWORK_DISABLED', 'An explicitly approved non-Mainnet Sandbox chain is required');
    text(value.approval_ref);
    const url = https(value.adapter_url);
    if (url.pathname !== '/') throw new ProviderError('INVALID_ARGUMENT', 'Adapter URL must be an origin');
    if (
      !Array.isArray(value.registry_hosts) ||
      value.registry_hosts.some((h) => !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?$/.test(h)) ||
      !Array.isArray(value.platforms) ||
      value.platforms.some((p) => !/^linux\/(amd64|arm64)$/.test(p))
    )
      throw new ProviderError('INVALID_ARGUMENT', 'Invalid approved registry hosts/platforms');
}
/** Policy capability validation and signing remain the independent signer's responsibility. This validates only the adapter DTO. */
export function parsePreviewCommand(value: unknown, environment: SandboxEnvironment, now = Date.now()): PreviewCommand {
  validateSandboxEnvironment(environment);
  const base = [
    'schema_version',
    'kind',
    'operation_id',
    'account_id',
    'workload_id',
    'desired_generation',
    'network',
    'chain_id',
    'policy_version',
    'authorization_ref',
    'expires_at',
  ];
  const initial = record(value, [
    ...base,
    'image',
    'spec_ref',
    'spec_sha256',
    'reservation_id',
    'deployment_ref',
    'reason',
  ]);
  const fields =
  initial.kind === 'create_preview'
  ? ['image', 'spec_ref', 'spec_sha256', 'reservation_id']
  : initial.kind === 'update_preview'
  ? ['image', 'spec_ref', 'spec_sha256', 'reservation_id', 'deployment_ref']
  : initial.kind === 'stop_preview'
  ? ['deployment_ref', 'reason']
  : [];
  const r = record(value, [...base, ...fields]);
  if (!['create_preview', 'update_preview', 'stop_preview'].includes(String(r.kind)))
    throw new ProviderError('INVALID_ARGUMENT', 'Unsupported adapter operation');
  if (r.schema_version !== 1 || r.network !== 'akash-sandbox' || r.chain_id !== environment.chain_id)
    throw new ProviderError('NETWORK_DISABLED', 'Sandbox network/chain mismatch');
  const result: PreviewCommand = {
    schema_version: 1,
    kind: r.kind as PreviewCommand['kind'],
    operation_id: text(r.operation_id),
    account_id: text(r.account_id),
    workload_id: text(r.workload_id),
    desired_generation: integer(r.desired_generation, 1),
    network: 'akash-sandbox',
    chain_id: environment.chain_id,
    policy_version: text(r.policy_version),
    authorization_ref: text(r.authorization_ref, 2048),
    expires_at: timestamp(r.expires_at),
  };
  if (Date.parse(result.expires_at) <= now)
    throw new ProviderError('POLICY_REJECTED', 'Adapter authorization has expired');
  if (result.kind !== 'create_preview') result.deployment_ref = text(r.deployment_ref);
  if (result.kind === 'stop_preview') {
    if (!['user', 'expiry', 'safety'].includes(String(r.reason)))
      throw new ProviderError('INVALID_ARGUMENT', 'Invalid stop reason');
    result.reason = r.reason as PreviewCommand['reason'];
    return result;
  }
  const image = record(r.image, ['registry_ref', 'digest', 'platform']);
  const imageDigest = digest(image.digest),
  ref = text(image.registry_ref, 1024),
  platform = text(image.platform);
  const match =
  /^([a-z0-9][a-z0-9.:-]*)\/([a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*)@(sha256:[a-f0-9]{64})$/.exec(
    ref,
  );
  if (
    !match ||
    match[3] !== imageDigest ||
    !environment.registry_hosts.includes(match[1]!) ||
    !environment.platforms.includes(platform)
  )
    throw new ProviderError('ARTIFACT_INVALID', 'Image must pin the approved registry, matching digest and platform');
    result.image = { registry_ref: ref, digest: imageDigest, platform };
    // A platform-owned immutable record identifier, never an arbitrary remote URL.
    if (typeof r.spec_ref !== 'string' || !/^spec_[a-zA-Z0-9_-]{1,128}$/.test(r.spec_ref))
      throw new ProviderError('INVALID_ARGUMENT', 'Invalid immutable specification reference');
      result.spec_ref = r.spec_ref;
      result.spec_sha256 = digest(r.spec_sha256);
      result.reservation_id = text(r.reservation_id);
      return result;
}
export type ObservationQuery = {
  schema_version: 1;
  operation_id: string;
  workload_id: string;
  desired_generation: number;
  network: 'akash-sandbox';
  chain_id: string;
  image_digest: string;
};
export type ProviderObservation = ObservationQuery & {
  observed_at: string;
  chain: 'unknown' | 'pending' | 'confirmed' | 'failed';
  lease: 'unknown' | 'open' | 'active' | 'closing' | 'closed';
  runtime: 'unknown' | 'starting' | 'ready' | 'unhealthy' | 'stopped';
  deployment_id?: string;
  lease_id?: string;
  provider_id?: string;
  endpoint?: { url: string; reachable: boolean | null; checked_at: string };
  reason_code?: string;
};
export function parseObservationQuery(value: unknown, environment: SandboxEnvironment): ObservationQuery {
  validateSandboxEnvironment(environment);
  const r = record(value, [
    'schema_version',
    'operation_id',
    'workload_id',
    'desired_generation',
    'network',
    'chain_id',
    'image_digest',
  ]);
  if (r.schema_version !== 1 || r.network !== environment.network || r.chain_id !== environment.chain_id)
    throw new ProviderError('NETWORK_DISABLED', 'Observation network/chain mismatch');
  return {
    schema_version: 1,
    operation_id: text(r.operation_id),
    workload_id: text(r.workload_id),
    desired_generation: integer(r.desired_generation, 1),
    network: 'akash-sandbox',
    chain_id: environment.chain_id,
    image_digest: digest(r.image_digest),
  };
}
export function parseProviderObservation(
  value: unknown,
  query: ObservationQuery,
  environment: SandboxEnvironment,
  now = Date.now(),
): ProviderObservation {
  const r = record(value, [
    'schema_version',
    'operation_id',
    'workload_id',
    'desired_generation',
    'network',
    'chain_id',
    'image_digest',
    'observed_at',
    'chain',
    'lease',
    'runtime',
    'deployment_id',
    'lease_id',
    'provider_id',
    'endpoint',
    'reason_code',
  ]);
  const identity = parseObservationQuery(Object.fromEntries(Object.keys(query).map((k) => [k, r[k]])), environment);
  if (Object.keys(query).some((k) => identity[k as keyof ObservationQuery] !== query[k as keyof ObservationQuery]))
    throw new ProviderError(
      'INTEGRITY_MISMATCH',
      'Observation is for a different resource, generation, operation or digest',
    );
  if (
    !['unknown', 'pending', 'confirmed', 'failed'].includes(String(r.chain)) ||
    !['unknown', 'open', 'active', 'closing', 'closed'].includes(String(r.lease)) ||
    !['unknown', 'starting', 'ready', 'unhealthy', 'stopped'].includes(String(r.runtime))
  )
    throw new ProviderError('PROVIDER_FAILURE', 'Invalid provider state');
    const observed_at = timestamp(r.observed_at);
    if (Date.parse(observed_at) > now) throw new ProviderError('PROVIDER_FAILURE', 'Future provider observation');
    const result: ProviderObservation = {
      ...identity,
      observed_at,
      chain: r.chain as ProviderObservation['chain'],
      lease: r.lease as ProviderObservation['lease'],
      runtime: r.runtime as ProviderObservation['runtime'],
    };
    for (const field of ['deployment_id', 'lease_id', 'provider_id', 'reason_code'] as const)
      if (r[field] !== undefined) result[field] = text(r[field]);
      if (r.endpoint !== undefined) {
        const e = record(r.endpoint, ['url', 'reachable', 'checked_at']);
        https(e.url);
        if (e.reachable !== true && e.reachable !== false && e.reachable !== null)
          throw new ProviderError('PROVIDER_FAILURE', 'Invalid endpoint reachability');
        const checked_at = timestamp(e.checked_at);
        if (Date.parse(checked_at) > now) throw new ProviderError('PROVIDER_FAILURE', 'Future endpoint observation');
        result.endpoint = { url: e.url as string, reachable: e.reachable, checked_at };
      }
      if (
        result.runtime === 'ready' &&
        (result.chain !== 'confirmed' ||
        result.lease !== 'active' ||
        !result.deployment_id ||
        !result.lease_id ||
        !result.provider_id ||
        !result.endpoint)
      )
        throw new ProviderError('PROVIDER_FAILURE', 'Ready state lacks chain/lease/provider/endpoint evidence');
        return result;
}
export type ObservedResult =
| { status: 'observed'; observation: ProviderObservation }
| { status: 'unknown'; reason_code: 'PROVIDER_UNAVAILABLE'; observation: ProviderObservation };

export class AkashSandboxClient {
  constructor(
    private environment: SandboxEnvironment,
      private credential: () => Promise<string>,
        private fetcher: typeof fetch = fetch,
  ) {
    validateSandboxEnvironment(environment);
  }
  async observe(value: unknown): Promise<ObservedResult> {
    const query = parseObservationQuery(value, this.environment);
    let response: Response;
    const token = text(await this.credential(), 4096);
    try {
      response = await this.fetcher(new URL('/v1/observations/query', this.environment.adapter_url), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Request-ID': crypto.randomUUID(),
        },
        body: JSON.stringify(query),
                                    redirect: 'error',
                                    signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return this.unavailable(query);
    }
    if (response.status >= 500 || response.status === 429) {
      await response.body?.cancel();
      return this.unavailable(query);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ProviderError('FORBIDDEN', `Adapter read rejected (${response.status})`);
    }
    const body = await boundedBody(response, 65536);
    return {
      status: 'observed',
      observation: parseProviderObservation(JSON.parse(new TextDecoder().decode(body)), query, this.environment),
    };
  }
  async dispatchCommand(value: unknown, now = Date.now()): Promise<{ status: 'observed' | 'unknown'; body: unknown }> {
    const command = parsePreviewCommand(value, this.environment, now);
    const token = text(await this.credential(), 4096);
    let response: Response;
    try {
      response = await this.fetcher(new URL('/v1/commands', this.environment.adapter_url), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Request-ID': crypto.randomUUID(),
        },
        body: JSON.stringify(command),
                                    redirect: 'error',
                                    signal: AbortSignal.timeout(30_000),
      });
    } catch {
      return { status: 'unknown', body: { reason_code: 'PROVIDER_UNAVAILABLE' } };
    }
    const raw = await boundedBody(response, 65536);
    const body = JSON.parse(new TextDecoder().decode(raw));
    if (response.status >= 500 || response.status === 429) {
      return { status: 'unknown', body };
    }
    if (!response.ok) {
      throw new ProviderError('FORBIDDEN', `Adapter command rejected (${response.status})`);
    }
    return { status: 'observed', body };
  }
  private unavailable(query: ObservationQuery): ObservedResult {
    return {
      status: 'unknown',
      reason_code: 'PROVIDER_UNAVAILABLE',
      observation: {
        ...query,
        observed_at: new Date().toISOString(),
        chain: 'unknown',
        lease: 'unknown',
        runtime: 'unknown',
        reason_code: 'PROVIDER_UNAVAILABLE',
      },
    };
  }
}
