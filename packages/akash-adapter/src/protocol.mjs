import { createHash } from 'node:crypto';

export const PROTOCOL_VERSION = 1;
export const COMMAND_PATH = '/internal/akash/v1/commands';
export const OBSERVATION_PATH = '/v1/observations/query';
export const AUDIENCE = 'permahub:akash-adapter:v1';
export const SDK_VERSION = '1.0.0-alpha.46';
export class AdapterError extends Error {
  constructor(code, status, message, outcomeUnknown = false) {
    super(message);
    this.code = code;
    this.status = status;
    this.outcomeUnknown = outcomeUnknown;
  }
}
export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
    .join(',')}}`;
}
export function hash(value) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}
export function authenticationBytes(command, credential, path = COMMAND_PATH) {
  const { signature: _signature, ...claims } = credential;
  return Buffer.from(canonical({ domain: AUDIENCE, method: 'POST', path, claims, command_sha256: hash(command) }));
}
export function strict(value, keys) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k)) ||
    keys.some((k) => !Object.hasOwn(value, k))
  ) {
    throw new AdapterError('INVALID_ARGUMENT', 400, 'Missing or unknown fields.');
  }
}
export function text(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_:.\/-]{0,255}$/.test(value))
    throw new AdapterError('INVALID_ARGUMENT', 400, 'Invalid identifier.');
}
export function finite(value) {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new AdapterError('POLICY_UNCONFIGURED', 503, 'Finite technical limits must be configured.');
}
export function timestamp(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  )
    throw new AdapterError('INVALID_ARGUMENT', 400, 'Expected UTC timestamp with milliseconds.');
  return Date.parse(value);
}
export function assertChain(chainId, allowedChainIds) {
  // Known mainnet family is denied even if accidentally included in operator configuration.
  if (
    typeof chainId !== 'string' ||
    /^akashnet(?:-|$)/i.test(chainId) ||
    /mainnet/i.test(chainId) ||
    !allowedChainIds.includes(chainId)
  )
    throw new AdapterError('NETWORK_DISABLED', 403, 'Chain is not an approved Sandbox chain.');
}
export function validateCommand(c, config) {
  const common = [
    'schema_version',
    'operation_id',
    'account_id',
    'workload_id',
    'desired_generation',
    'network',
    'chain_id',
    'policy_version',
    'authorization_ref',
    'expires_at',
    'kind',
  ];
  const extras = {
    create_preview: ['image', 'spec_ref', 'spec_sha256', 'reservation_id'],
    update_preview: ['deployment_ref', 'image', 'spec_ref', 'spec_sha256', 'reservation_id'],
    stop_preview: ['deployment_ref', 'reason'],
    operation_status: [],
  };
  if (!c || !Object.hasOwn(extras, c.kind))
    throw new AdapterError('INVALID_ARGUMENT', 400, 'Unsupported command kind.');
  strict(c, [...common, ...extras[c.kind]]);
  if (c.schema_version !== 1) throw new AdapterError('INVALID_ARGUMENT', 400, 'Unsupported protocol version.');
  if (c.network !== 'akash-sandbox') throw new AdapterError('NETWORK_DISABLED', 403, 'Sandbox only.');
  assertChain(c.chain_id, config.allowedChainIds);
  for (const k of ['operation_id', 'account_id', 'workload_id', 'policy_version', 'authorization_ref']) text(c[k]);
  finite(c.desired_generation);
  timestamp(c.expires_at);
  if (c.deployment_ref) text(c.deployment_ref);
  if (c.image) {
    strict(c.image, ['registry_ref', 'digest', 'platform']);
    const digest = /^sha256:[0-9a-f]{64}$/;
    if (!digest.test(c.image.digest) || !digest.test(c.spec_sha256) || !config.platforms.includes(c.image.platform))
      throw new AdapterError('ARTIFACT_INVALID', 422, 'Invalid digest or unapproved image platform.');
    const match =
      /^([a-z0-9][a-z0-9.:-]*)\/([a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*)@(sha256:[0-9a-f]{64})$/.exec(
        c.image.registry_ref,
      );
    if (!match || !config.registryHosts.includes(match[1]) || match[3] !== c.image.digest)
      throw new AdapterError('ARTIFACT_INVALID', 422, 'Expected approved registry/repository@matching-sha256.');
    if (!/^spec_[a-zA-Z0-9_-]{1,128}$/.test(c.spec_ref))
      throw new AdapterError('INVALID_ARGUMENT', 400, 'Expected owned immutable specification reference.');
    text(c.reservation_id);
  }
  if (c.kind === 'stop_preview' && !['user', 'expiry', 'safety'].includes(c.reason))
    throw new AdapterError('INVALID_ARGUMENT', 400, 'Invalid stop reason.');
  return c;
}
export function validateObservationQuery(q, config) {
  strict(q, [
    'schema_version',
    'operation_id',
    'workload_id',
    'desired_generation',
    'network',
    'chain_id',
    'image_digest',
  ]);
  if (q.schema_version !== 1) throw new AdapterError('INVALID_ARGUMENT', 400, 'Unsupported protocol version.');
  if (q.network !== 'akash-sandbox') throw new AdapterError('NETWORK_DISABLED', 403, 'Sandbox only.');
  assertChain(q.chain_id, config.allowedChainIds);
  text(q.operation_id);
  text(q.workload_id);
  finite(q.desired_generation);
  if (!/^sha256:[0-9a-f]{64}$/.test(q.image_digest))
    throw new AdapterError('ARTIFACT_INVALID', 422, 'Invalid image digest.');
  return q;
}
