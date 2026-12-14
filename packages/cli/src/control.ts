import { readFile, lstat } from 'node:fs/promises';
import { signV2Envelope, exactPath, opaqueId, environment, type Environment } from '@permahub/shared/contracts/v2';
import type { KeyFile } from '@permahub/shared';

export interface ControlOptions {
  api: string;
  key: KeyFile;
  environment: Environment;
  accountId?: string;
  keyId?: string;
  responseLimitBytes?: number;
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

export class ApiFailure extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
    public readonly retryable: boolean,
    public readonly requestId?: string,
  ) {
    super(`${code}: ${message}${requestId ? ` (request ${requestId})` : ''}`);
  }
}

// Transport never retries a mutation. Ambiguous responses must be inspected with
// the same idempotency key; the server owns external-effect reconciliation.
export async function controlRequest(
  options: ControlOptions,
  path: string,
  action: string,
  payload: Record<string, unknown>,
): Promise<unknown> {
  exactPath(path);
  const base = new URL(options.api);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname);
  if (
    (base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback)) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    base.pathname !== '/'
  ) {
    throw new Error('API must be an HTTPS origin, or HTTP loopback for local development');
  }
  const accountId = opaqueId(options.accountId ?? `acct_${options.key.public_key}`);
  const keyId = opaqueId(options.keyId ?? `key_${options.key.public_key}`);
  const envelope = await signV2Envelope(
    options.key,
    { path, action, environment: environment(options.environment), account_id: accountId, key_id: keyId },
    payload,
  );
  const started = Date.now();
  let response: Response;
  try {
    response = await (options.fetch ?? globalThis.fetch)(new URL(path, base), {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope),
      signal: AbortSignal.timeout(action === 'bucket.git.push.admit' ? 60_000 : 30_000),
    });
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    const cause =
      error instanceof Error && error.name === 'TimeoutError'
        ? 'TIMEOUT'
        : typeof code === 'string' &&
            /^(ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|CERT_HAS_EXPIRED)$/.test(code)
          ? code
          : 'TRANSPORT';
    throw new ApiFailure(
      'OUTCOME_UNKNOWN',
      0,
      `No confirmed API response. Inspect operation history before retrying; retain the same command idempotency key. (${action}, ${cause}, ${Date.now() - started}ms)`,
      true,
    );
  }
  const responseLimit = options.responseLimitBytes ?? 1_000_000;
  if (!Number.isSafeInteger(responseLimit) || responseLimit < 1 || responseLimit > 96 * 1024 * 1024)
    throw new Error('Response transport bound is invalid');
  const reader = response.body?.getReader();
  if (!reader) throw new ApiFailure('RESPONSE_INVALID', response.status, 'API returned an empty response', false);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > responseLimit)
        throw new ApiFailure('RESPONSE_INVALID', response.status, 'API response exceeds transport limit', false);
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel();
  }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.length;
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(data));
  } catch {
    throw new ApiFailure(
      'RESPONSE_INVALID',
      response.status,
      'API returned invalid JSON; inspect operation history before retrying a mutation',
      false,
    );
  }
  if (!response.ok) {
    const error = (value && typeof value === 'object' && 'error' in value ? value.error : null) as Record<
      string,
      unknown
    > | null;
    throw new ApiFailure(
      typeof error?.code === 'string' ? error.code : 'API_ERROR',
      response.status,
      typeof error?.message === 'string' ? error.message : 'API request failed',
      error?.retryable === true,
      typeof error?.request_id === 'string' ? error.request_id : undefined,
    );
  }
  return value;
}

export async function readCommandInput(path: string): Promise<Record<string, unknown>> {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 900_000)
    throw new Error('Command input must be a regular JSON file under 900,000 bytes');
  const input: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Command input must be a JSON object');
  return input as Record<string, unknown>;
}

// Each route is a product command, rather than an arbitrary authenticated proxy.
export const controlRoutes = {
  'account claim': ['/accounts/claim', 'accounts.claim'],
  'account identity': ['/identity/query', 'identity.query'],
  'key add': ['/accounts/:id/keys/add', 'keys.add'],
  'key revoke': ['/accounts/:id/keys/revoke', 'keys.revoke'],
  'workspace list': ['/workspaces/query', 'workspaces.query'],
  'workspace create': ['/workspaces', 'workspaces.create'],
  'project list': ['/projects/query', 'projects.query'],
  'project create': ['/projects', 'projects.create'],
  'usage list': ['/usage/query', 'usage.query'],
  'activity list': ['/activity/query', 'activity.query'],
  'operation list': ['/operations/query', 'operations.query'],
  'source create': ['/sources', 'sources.create'],
  'source list': ['/sources/query', 'sources.query'],
  'build-config create': ['/build-configs', 'builds.configs.create'],
  'build-config list': ['/build-configs/query', 'builds.configs.query'],
  'build create': ['/builds', 'builds.create'],
  'build list': ['/builds/query', 'builds.query'],
  'build cancel': ['/builds/:id/cancel', 'builds.cancel'],
  'build logs': ['/builds/:id/logs/query', 'builds.logs.query'],
  'evidence list': ['/evidence/query', 'evidence.query'],
  'workload observations': ['/workloads/observations/query', 'workloads.observations.query'],
  'bucket create': ['/bucket', 'bucket.create'],
  'bucket list': ['/bucket/query', 'bucket.query'],
  'bucket configure': ['/bucket/:id/git/configure', 'bucket.git.configure'],
  'bucket remotes': ['/bucket/git/query', 'bucket.git.query'],
  'bucket generation-create': ['/bucket/:id/generations', 'bucket.generations.create'],
  'bucket activate': ['/bucket/:id/activate', 'bucket.activate'],
  'bucket renew': ['/bucket/:id/renew', 'bucket.renew'],
  'generation list': ['/generations/query', 'generations.query'],
  'generation verify': ['/generations/:id/verify', 'generations.verify'],
  'site create': ['/sites', 'sites.create'],
  'site list': ['/sites/query', 'sites.query'],
  'site generation-create': ['/sites/:id/generations', 'sites.generations.create'],
  'site release-create': ['/sites/:id/releases', 'sites.releases.create'],
  'site releases': ['/sites/releases/query', 'sites.releases.query'],
  'site channels': ['/sites/channels/query', 'sites.channels.query'],
  'site history': ['/sites/history/query', 'sites.history.query'],
  'site activate': ['/sites/:id/activate', 'sites.activate'],
  'site rollback': ['/sites/:id/rollback', 'sites.rollback'],
  'site renew': ['/sites/:id/renew', 'sites.renew'],
  'fullstack create': ['/services', 'services.create'],
  'fullstack list': ['/services/query', 'services.query'],
  'fullstack release-create': ['/services/:id/releases', 'services.releases.create'],
  'fullstack releases': ['/services/releases/query', 'services.releases.query'],
  'fullstack preview': ['/services/:id/preview', 'services.preview'],
  'fullstack workload-create': ['/services/:id/workloads', 'workloads.create'],
  'workload list': ['/workloads/query', 'workloads.query'],
  'workload update': ['/workloads/:id/update', 'workloads.update'],
  'workload renew': ['/workloads/:id/renew', 'workloads.renew'],
  'workload stop': ['/workloads/:id/stop', 'workloads.stop'],
  'appforge create': ['/appforge/apps', 'appforge.apps.create'],
  'appforge list': ['/appforge/apps/query', 'appforge.apps.query'],
  'appforge draft-save': ['/appforge/apps/:id/drafts', 'appforge.drafts.save'],
  'appforge drafts': ['/appforge/drafts/query', 'appforge.drafts.query'],
  'appforge release-create': ['/appforge/apps/:id/releases', 'appforge.releases.create'],
  'appforge releases': ['/appforge/releases/query', 'appforge.releases.query'],
  'appforge verify': ['/appforge/releases/:id/verify', 'appforge.releases.verify'],
  'appforge backup': ['/appforge/releases/:id/backup', 'appforge.backup'],
  'appforge deploy-preview': ['/appforge/releases/:id/deploy-preview', 'appforge.preview.deploy'],
  'appforge links': ['/appforge/links/query', 'appforge.links.query'],
} as const;

export function resolveControlRoute(
  command: string,
  action: string,
  resourceId?: string,
): { path: string; action: string } | undefined {
  const route = controlRoutes[`${command} ${action}` as keyof typeof controlRoutes];
  if (!route) return undefined;
  if (route[0].includes(':id')) {
    if (!resourceId) throw new Error('This command requires a resource ID after its action');
    return { path: `/api/v2${route[0].replace(':id', opaqueId(resourceId))}`, action: route[1] };
  }
  if (resourceId) throw new Error('List filters belong in the JSON input file');
  return { path: `/api/v2${route[0]}`, action: route[1] };
}
