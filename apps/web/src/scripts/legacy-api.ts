// Compatibility adapter only. Do not copy proposed v2 DTOs into this frontend.
const api = import.meta.env.PUBLIC_PERMAHUB_API_URL || import.meta.env.PUBLIC_API_URL || 'https://api.permahub.click';
export interface Deployment {
  id: number;
  project: string;
  branch: string;
  manifest_tx_id: string;
  created_at: number;
}
export interface DeploymentProject {
  project: string;
  active: Deployment[];
  history: Deployment[];
}
export interface Binding {
  fqdn: string;
  cloud_fqdn?: string;
  mode: string;
  expires_at: number | null;
  manifest_tx_id: string | null;
  repo?: string;
  branch?: string;
}
export interface RefSnapshot {
  refs: Record<string, string>;
  head?: string;
}
export interface GitObject {
  type: 'tag' | 'commit' | 'tree' | 'blob';
  git_sha1: string;
  text?: string;
  base64?: string;
  entries?: { mode: string; name: string; sha: string }[];
}
type RecordValue = Record<string, unknown>;
function record(value: unknown): value is RecordValue {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function invalid(): never {
  throw new Error('The legacy API returned an unsupported response. Refresh or check the API service.');
}
function deployment(value: unknown): value is Deployment {
  return (
    record(value) &&
    Number.isSafeInteger(value.id) &&
    typeof value.project === 'string' &&
    typeof value.branch === 'string' &&
    typeof value.manifest_tx_id === 'string' &&
    typeof value.created_at === 'number' &&
    Number.isFinite(value.created_at)
  );
}
export async function legacyRequest(path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(new URL(path, api), {
    ...(body !== undefined
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000),
  });
  const data: unknown = await response.json();
  if (!response.ok) {
    const error = record(data) ? data.error : undefined;
    throw new Error(
      typeof error === 'string'
        ? error
        : record(error) && typeof error.message === 'string'
          ? error.message
          : `Request failed (${response.status})`,
    );
  }
  return data;
}
const ownerPath = (owner: string) => encodeURIComponent(owner);
export const legacy = {
  async repos(owner: string, signal?: AbortSignal): Promise<string[]> {
    const data = await legacyRequest(`/api/v1/bucket/${ownerPath(owner)}/repos`, undefined, signal);
    if (!record(data) || !Array.isArray(data.repos) || !data.repos.every((value) => typeof value === 'string'))
      invalid();
    return data.repos;
  },
  async deployments(owner: string, signal?: AbortSignal): Promise<DeploymentProject[]> {
    const data = await legacyRequest(`/api/v1/deploy/${ownerPath(owner)}`, undefined, signal);
    if (!record(data) || !Array.isArray(data.projects)) invalid();
    return data.projects.map((value) => {
      if (
        !record(value) ||
        typeof value.project !== 'string' ||
        !Array.isArray(value.active) ||
        !value.active.every(deployment) ||
        !Array.isArray(value.history) ||
        !value.history.every(deployment)
      )
        invalid();
      return { project: value.project, active: value.active, history: value.history };
    });
  },
  async bindings(owner: string, signal?: AbortSignal): Promise<Binding[]> {
    const data = await legacyRequest(`/api/v1/flashns/${ownerPath(owner)}`, undefined, signal);
    if (!record(data) || !Array.isArray(data.domains)) invalid();
    return data.domains.map((value) => {
      if (
        !record(value) ||
        typeof value.fqdn !== 'string' ||
        typeof value.mode !== 'string' ||
        !(value.expires_at === null || (typeof value.expires_at === 'number' && Number.isFinite(value.expires_at))) ||
        !(value.manifest_tx_id === null || typeof value.manifest_tx_id === 'string')
      )
        invalid();
      if (
        (value.cloud_fqdn !== undefined && typeof value.cloud_fqdn !== 'string') ||
        (value.repo !== undefined && typeof value.repo !== 'string') ||
        (value.branch !== undefined && typeof value.branch !== 'string')
      )
        invalid();
      return value as unknown as Binding;
    });
  },
  async refs(owner: string, repo: string, signal?: AbortSignal): Promise<RefSnapshot> {
    const data = await legacyRequest(
      `/api/v1/bucket/${ownerPath(owner)}/${encodeURIComponent(repo)}/refs`,
      undefined,
      signal,
    );
    if (
      !record(data) ||
      !record(data.refs) ||
      !Object.values(data.refs).every((value) => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value)) ||
      (data.head !== undefined && data.head !== null && typeof data.head !== 'string')
    )
      invalid();
    return { refs: data.refs as Record<string, string>, head: typeof data.head === 'string' ? data.head : undefined };
  },
  async object(sha: string, signal?: AbortSignal): Promise<GitObject> {
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Invalid Git object identifier');
    const data = await legacyRequest(`/api/v1/bucket/objects/${sha}?format=json`, undefined, signal);
    if (!record(data) || typeof data.git_sha1 !== 'string' || data.git_sha1 !== sha) invalid();
    if (data.type === 'tree') {
      if (
        !Array.isArray(data.entries) ||
        !data.entries.every(
          (entry) =>
            record(entry) &&
            typeof entry.name === 'string' &&
            typeof entry.mode === 'string' &&
            typeof entry.sha === 'string' &&
            /^[0-9a-f]{40}$/.test(entry.sha),
        )
      )
        invalid();
    } else if (data.type === 'blob') {
      if (typeof data.base64 !== 'string') invalid();
    } else if (data.type === 'commit' || data.type === 'tag') {
      if (typeof data.text !== 'string') invalid();
    } else invalid();
    return data as unknown as GitObject;
  },
};
