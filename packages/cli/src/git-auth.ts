import { DIRECT_LIMIT, NAME_RE, OWNER_RE, SHA1_RE, TX_RE, validRef, type KeyFile } from '@permahub/shared';
import {
  enumeration,
  environment,
  integer,
  literal,
  opaqueId,
  strictObject,
  text,
  type Environment,
  type Parser,
} from '@permahub/shared/contracts/v2';
import { loadKey } from './keys';
import { authApiOrigin, loadAccountBinding, type AccountBinding } from './auth';
import { ApiFailure, controlRequest, type ControlOptions } from './control';

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
export interface GitAuthOptions {
  fetch?: ControlOptions['fetch'];
  key?: KeyFile;
  api?: string;
  selectedEnvironment?: Environment;
}
async function selectedBinding(api: string, key: KeyFile, selected?: Environment): Promise<AccountBinding | undefined> {
  const environments: Environment[] = ['local', 'sandbox', 'production'];
  const bindings: AccountBinding[] = [];
  for (const candidate of environments) {
    if (new URL(api).protocol === 'http:' && candidate !== 'local') continue;
    const found = await loadAccountBinding(api, candidate, key);
    if (found) bindings.push(found);
  }
  if (selected) {
    const matching = bindings.find((binding) => binding.environment === selected);
    if (!matching && bindings.length)
      throw new Error(
        'No account binding matches PERMAHUB_ENVIRONMENT for this API. Run permahub login for the selected environment.',
      );
    return matching;
  }
  if (bindings.length > 1)
    throw new Error('Multiple account environments match this API. Set PERMAHUB_ENVIRONMENT for Git.');
  return bindings[0];
}
function cloneAlias(value: unknown): { url: string } {
  if (typeof value !== 'string' || !value.startsWith('permahub://')) throw new Error('Invalid Git clone alias');
  const parts = value.slice('permahub://'.length).split('/');
  if (
    (parts.length !== 2 && parts.length !== 3) ||
    !NAME_RE.test(parts[0]!) ||
    (parts.length === 3 && !NAME_RE.test(parts[1]!))
  )
    throw new Error('Invalid Git clone alias');
  const encodedBucket = parts.at(-1)!;
  let bucket: string;
  try {
    if (/[?#]/.test(encodedBucket)) throw new Error('Unencoded URL delimiter');
    bucket = decodeURIComponent(encodedBucket);
  } catch {
    throw new Error('Invalid Git clone alias encoding');
  }
  if (!bucket || bucket.length > 128 || bucket === '.' || bucket === '..' || /[\/\\\p{Cc}]/u.test(bucket))
    throw new Error('Invalid Git clone alias bucket');
  parts[parts.length - 1] = encodeURIComponent(bucket).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return { url: `permahub://${parts.join('/')}` };
}
const pushAction = enumeration(['admit', 'permit', 'register', 'commit', 'abort', 'status'] as const);
function bounded<T>(parse: Parser<T>, min: number, max: number): Parser<T[]> {
  return (value) => {
    if (!Array.isArray(value) || value.length < min || value.length > max) throw new Error('Invalid Git push list');
    return value.map((item) => parse(item));
  };
}
const flag = (value: unknown) => {
  if (typeof value !== 'boolean') throw new Error('Expected Git push flag');
  return value;
};
const sha = text(SHA1_RE, 40);
const descriptor = {
  git_sha1: sha,
  object_type: enumeration(['blob', 'tree', 'commit', 'tag'] as const),
  size: integer,
  chunked: flag,
};
const mapping = strictObject({
  ...descriptor,
  tx_id: text(TX_RE, 44),
  backend: literal('irys'),
  network: literal('irys-devnet'),
});
const update = strictObject({
  name: (value: unknown) => {
    if (typeof value !== 'string' || !validRef(value) || !/^refs\/(heads|tags)\//.test(value))
      throw new Error('Invalid Git ref');
    return value;
  },
  old: sha,
  new: sha,
  force: flag,
});
const operation = { operation_id: opaqueId };
const batch = {
  ...operation,
  batch_index: (value: unknown) => {
    const index = integer(value);
    if (index >= 100) throw new Error('Invalid Git batch');
    return index;
  },
};
function pushPayload(action: ReturnType<typeof pushAction>, input: unknown, repo: unknown): Record<string, unknown> {
  if (action === 'commit' || action === 'abort' || action === 'status') return strictObject(operation)(input);
  if (action === 'permit') return strictObject(batch)(input);
  const payload =
    action === 'register'
      ? strictObject({ ...batch, objects: bounded(mapping, 1, 16) })(input)
      : strictObject({
          repo: text(NAME_RE, 63),
          idempotency_key: opaqueId,
          updates: bounded(update, 1, 128),
          objects: bounded(strictObject(descriptor), 0, 1600),
        })(input);
  const hashes = new Set(payload.objects.map((object) => object.git_sha1));
  if (
    hashes.size !== payload.objects.length ||
    payload.objects.some((object) => object.size > 64 * 1024 * 1024 || object.chunked !== object.size > DIRECT_LIMIT)
  )
    throw new Error('Invalid Git push objects');
  if (
    'updates' in payload &&
    (payload.repo !== repo ||
      new Set(payload.updates.map((u) => u.name)).size !== payload.updates.length ||
      payload.updates.some((u) => u.new !== '0'.repeat(40) && !hashes.has(u.new)))
  )
    throw new Error('Invalid Git push intent');
  return payload;
}
/** Narrow bridge for the Rust helper: canonical signing and encrypted keys stay here.
 * No caller-supplied path or account/key identity can cross this boundary.
 */
export async function gitAuthRequest(input: Record<string, unknown>, options: GitAuthOptions = {}): Promise<unknown> {
  if (
    typeof input.api !== 'string' ||
    !['discover', 'resolve', 'read', 'write', 'push'].includes(String(input.operation))
  )
    throw new Error('Invalid authenticated Git request');
  const alias = input.operation === 'resolve' ? cloneAlias(input.url) : undefined;
  if (alias) {
    if (Object.keys(input).some((k) => !['operation', 'api', 'url'].includes(k)))
      throw new Error('Unexpected Git resolution field');
  } else if (
    typeof input.owner !== 'string' ||
    !OWNER_RE.test(input.owner) ||
    typeof input.repo !== 'string' ||
    !NAME_RE.test(input.repo)
  )
    throw new Error('Invalid authenticated Git request');
  const selected =
    options.selectedEnvironment ??
    (process.env.PERMAHUB_ENVIRONMENT ? environment(process.env.PERMAHUB_ENVIRONMENT) : undefined);
  const api = authApiOrigin(input.api, selected ?? (new URL(input.api).protocol === 'http:' ? 'local' : 'production'));
  const configuredApi = authApiOrigin(
    options.api ?? process.env.PERMAHUB_API_URL ?? 'https://api.permahub.click',
    selected ?? (new URL(input.api).protocol === 'http:' ? 'local' : 'production'),
  );
  if (api !== configuredApi) throw new Error('Git backend does not match the configured account API');
  let key: KeyFile;
  try {
    key = options.key ?? (await loadKey(process.env.PERMAHUB_KEY_FILE ?? 'key.json'));
  } catch (error) {
    if ((input.operation === 'discover' || alias) && (error as NodeJS.ErrnoException).code === 'ENOENT')
      return { configured: false };
    throw error;
  }
  const binding = await selectedBinding(api, key, selected);
  if (!binding) {
    if (input.operation === 'discover' || alias) return { configured: false };
    throw new Error('Run permahub login before using authenticated Git');
  }
  const control: ControlOptions = {
    api,
    key,
    environment: binding.environment,
    accountId: binding.account_id,
    keyId: binding.key_id,
    fetch: options.fetch,
  };
  if (alias) {
    const resolved = await controlRequest(control, '/api/v2/git/resolve', 'git.resolve', { url: alias.url });
    if (
      !record(resolved) ||
      typeof resolved.legacy_owner !== 'string' ||
      !OWNER_RE.test(resolved.legacy_owner) ||
      typeof resolved.repo !== 'string' ||
      !NAME_RE.test(resolved.repo) ||
      typeof resolved.authenticated !== 'boolean' ||
      typeof resolved.clone_url !== 'string' ||
      cloneAlias(resolved.clone_url).url.split('/').slice(3).join('/') !== alias.url.split('/').slice(3).join('/') ||
      resolved.legacy_clone_url !== `permahub://${resolved.legacy_owner}/${resolved.repo}`
    )
      throw new Error('Invalid repository resolution response');
    const bucketId = opaqueId(resolved.bucket_id);
    return { ...resolved, configured: true, bucket_id: bucketId };
  }
  if (input.operation === 'discover') {
    if (Object.keys(input).some((k) => !['operation', 'api', 'owner', 'repo'].includes(k)))
      throw new Error('Unexpected Git discovery field');
    let cursor: string | undefined;
    for (let page = 0; page < 100; page++) {
      const result = await controlRequest(control, '/api/v2/bucket/git/query', 'bucket.git.query', {
        limit: 100,
        ...(cursor ? { cursor } : {}),
      });
      if (
        !record(result) ||
        !Array.isArray(result.items) ||
        !result.items.every(record) ||
        !(result.next_cursor === null || typeof result.next_cursor === 'string')
      )
        throw new Error('Invalid repository discovery response');
      const matches = result.items.filter((item) => item.legacy_owner === input.owner && item.name === input.repo);
      if (matches.length > 1) throw new Error('Ambiguous managed repository');
      if (matches.length === 1)
        return {
          configured: true,
          managed: true,
          bucket_id: opaqueId(matches[0]!.bucket_id),
          environment: binding.environment,
        };
      if (result.next_cursor === null) return { configured: true, managed: false };
      if (cursor === result.next_cursor) throw new Error('Repository discovery cursor did not advance');
      cursor = result.next_cursor;
    }
    throw new Error('Repository discovery exceeded its safety bound');
  }
  if (input.operation === 'read') {
    if (
      Object.keys(input).some((k) => !['operation', 'api', 'owner', 'repo', 'bucket_id', 'kind', 'sha'].includes(k)) ||
      !['refs', 'object'].includes(String(input.kind)) ||
      (input.kind === 'object' && (typeof input.sha !== 'string' || !/^[0-9a-f]{40}$/.test(input.sha))) ||
      (input.kind === 'refs' && input.sha !== undefined)
    )
      throw new Error('Invalid authenticated Git read');
    const bucketId = opaqueId(input.bucket_id);
    return controlRequest(
      { ...control, responseLimitBytes: input.kind === 'object' ? 96 * 1024 * 1024 : 1_000_000 },
      `/api/v2/bucket/${bucketId}/git/read`,
      'bucket.git.read',
      { repo: input.repo, kind: input.kind, ...(input.kind === 'object' ? { sha: input.sha } : {}) },
    );
  }
  if (input.operation === 'push') {
    if (
      Object.keys(input).some(
        (k) => !['operation', 'api', 'owner', 'repo', 'bucket_id', 'action', 'payload'].includes(k),
      )
    )
      throw new Error('Unexpected Git push field');
    const action = pushAction(input.action);
    const path = `/api/v2/bucket/${opaqueId(input.bucket_id)}/git/push/${action}`;
    try {
      return await controlRequest(
        control,
        path,
        `bucket.git.push.${action}`,
        pushPayload(action, input.payload, input.repo),
      );
    } catch (error) {
      if (
        action === 'admit' &&
        error instanceof ApiFailure &&
        [
          'FORBIDDEN',
          'UNAUTHENTICATED',
          'KEY_REVOKED',
          'RESOURCE_NOT_FOUND',
          'INVALID_ARGUMENT',
          'NETWORK_DISABLED',
          'ENTITLEMENT_DISABLED',
        ].includes(error.code)
      )
        return { admission_rejected: error.code };
      throw error;
    }
  }
  if (
    Object.keys(input).some(
      (k) => !['operation', 'api', 'owner', 'repo', 'action', 'payload', 'idempotency_key'].includes(k),
    ) ||
    !['refs/update', 'objects.register'].includes(String(input.action)) ||
    !record(input.payload)
  )
    throw new Error('Invalid authenticated Git write');
  const idempotencyKey = opaqueId(input.idempotency_key);
  return controlRequest(control, '/api/v2/legacy-alias/write', 'legacy_alias_write', {
    idempotency_key: idempotencyKey,
    legacy_owner: input.owner,
    repo: input.repo,
    action: input.action,
    payload: input.payload,
  });
}
