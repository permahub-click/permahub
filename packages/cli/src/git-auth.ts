import { NAME_RE, OWNER_RE, type KeyFile } from '@permahub/shared';
import { environment, opaqueId, type Environment } from '@permahub/shared/contracts/v2';
import { loadKey } from './keys';
import { authApiOrigin, loadAccountBinding, type AccountBinding } from './auth';
import { controlRequest, type ControlOptions } from './control';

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
/** Narrow bridge for the Rust helper: canonical signing and encrypted keys stay here.
 * No caller-supplied path or account/key identity can cross this boundary.
 */
export async function gitAuthRequest(input: Record<string, unknown>, options: GitAuthOptions = {}): Promise<unknown> {
  if (
    typeof input.api !== 'string' ||
    typeof input.owner !== 'string' ||
    !OWNER_RE.test(input.owner) ||
    typeof input.repo !== 'string' ||
    !NAME_RE.test(input.repo) ||
    !['discover', 'read', 'write'].includes(String(input.operation))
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
    if (input.operation === 'discover' && (error as NodeJS.ErrnoException).code === 'ENOENT')
      return { configured: false };
    throw error;
  }
  const binding = await selectedBinding(api, key, selected);
  if (!binding) {
    if (input.operation === 'discover') return { configured: false };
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
  if (input.operation === 'discover') {
    if (Object.keys(input).some((k) => !['operation', 'api', 'owner', 'repo'].includes(k)))
      throw new Error('Unexpected Git discovery field');
    let cursor: string | undefined;
    for (let page = 0; page < 100; page++) {
      const result = await controlRequest(control, '/api/v2/bucket/repos/query', 'bucket.repos.query', {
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
