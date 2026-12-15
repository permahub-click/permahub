import { getWorkspaceProjects, getWorkspaceScope, type WorkspaceScope } from './workspace';
import { record, type Row } from './v2-api';
import { errorText } from './ui';
import { setupBucketStatic } from './bucket-static';
import { setupBucketFullstack } from './bucket-fullstack';

export interface BucketCommit {
  id: string;
  repo: string;
  remote: string;
  branch: string;
  commit: string;
}
const safeId = /^[A-Za-z0-9_-]{1,128}$/;
const gitName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const remotePattern =
  /^permahub:\/\/(?:[a-z0-9][a-z0-9-]{0,62}(?:\/[a-z0-9][a-z0-9-]{0,62})?|ed25519:[a-f0-9]{64})\/[A-Za-z0-9._%~-]+$/;
const branchPattern = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;
const validBranch = (name: string) =>
  branchPattern.test(name) &&
  !name.includes('..') &&
  !name.endsWith('.') &&
  name.split('/').every((part) => part && !part.startsWith('.') && !part.endsWith('.lock'));
const clone = (source: BucketCommit) =>
  [
    "export PERMAHUB_API_URL='" + (import.meta.env.PUBLIC_PERMAHUB_API_URL || 'https://api.permahub.click') + "'",
    "export PERMAHUB_ENVIRONMENT='" + (import.meta.env.PUBLIC_PERMAHUB_ENV || 'sandbox') + "'",
    `git clone --branch '${source.branch}' --no-checkout -- '${source.remote}' permahub-deploy-source &&`,
    'cd permahub-deploy-source &&',
    `test "$(git rev-parse 'refs/remotes/origin/${source.branch}')" = '${source.commit}' &&`,
    `git checkout --detach '${source.commit}'`,
  ].join('\n');

export async function deploymentRows(
  context: WorkspaceScope,
  kind: string,
  params: Row,
  signal = context.signal,
): Promise<Row[]> {
  const result: Row[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = await context.client.query(kind, { ...params, limit: 100, ...(cursor ? { cursor } : {}) }, signal);
    result.push(...page.items);
    cursor = page.next_cursor;
    if (cursor && (seen.has(cursor) || seen.size >= 20)) throw new Error('Resource list could not be read completely.');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return result;
}

for (const root of document.querySelectorAll<HTMLElement>('[data-bucket-deploy]')) {
  const kind = root.dataset.bucketDeploy;
  const surface = root.closest<HTMLElement>('[data-surface]')!;
  const context = () => {
    const scope = getWorkspaceScope();
    return !surface.hidden && scope?.project?.kind === kind ? scope : null;
  };
  const source = root.querySelector<HTMLSelectElement>('[data-bucket-source]')!;
  const branch = root.querySelector<HTMLSelectElement>('[data-bucket-branch]')!;
  const target = root.querySelector<HTMLSelectElement>('[name=target]')!;
  const status = root.querySelector<HTMLElement>('[data-bucket-source-status]')!;
  const checkout = root.querySelector<HTMLElement>('[data-bucket-checkout]')!;
  const code = root.querySelector<HTMLElement>('[data-bucket-checkout-code]')!;
  const submit = root.querySelector<HTMLButtonElement>('[data-bucket-deploy-submit]')!;
  let repositories = new Map<string, Omit<BucketCommit, 'branch' | 'commit'>>();
  let commits = new Map<string, string>();
  let read = new AbortController();
  let refRead = new AbortController();
  let scopeGeneration = -1;
  let targetId = '';
  const selected = (): BucketCommit | null => {
    if (context()?.generation !== scopeGeneration) return null;
    const repo = repositories.get(source.value);
    const sha = commits.get(branch.value);
    return repo && sha ? { ...repo, branch: branch.value, commit: sha } : null;
  };
  const update = () => {
    const current = selected();
    checkout.hidden = !current;
    code.textContent = current ? clone(current) : '';
    if (!root.querySelector('form[aria-busy=true]')) submit.disabled = !current || !target.value;
    root.dispatchEvent(new Event('permahub:bucket-selection'));
    if (current)
      status.textContent = `Pinned ${current.branch} at ${current.commit}. A branch update requires selecting it again.`;
  };
  async function loadRefs(preferred = '') {
    refRead.abort();
    refRead = new AbortController();
    const signal = refRead.signal;
    const scope = context();
    const repo = repositories.get(source.value);
    commits = new Map();
    branch.replaceChildren(new Option('Select a branch', ''));
    branch.disabled = true;
    update();
    if (!scope || !repo) {
      status.textContent = 'Choose an authorized source Bucket.';
      return;
    }
    status.textContent = 'Reading signed branch refs…';
    try {
      const response = await scope.client.request(
        `/api/v2/bucket/${repo.id}/git/read`,
        'bucket.git.read',
        { repo: repo.repo, kind: 'refs' },
        AbortSignal.any([scope.signal, signal]),
      );
      if (signal.aborted || scope.generation !== context()?.generation || source.value !== repo.id) return;
      if (!record(response) || !record(response.refs)) throw new Error('Unsupported repository refs.');
      for (const [ref, sha] of Object.entries(response.refs).sort(([a], [b]) => a.localeCompare(b))) {
        const name = ref.slice(11);
        if (
          !ref.startsWith('refs/heads/') ||
          !validBranch(name) ||
          typeof sha !== 'string' ||
          !/^[a-f0-9]{40}$/.test(sha)
        )
          continue;
        commits.set(name, sha);
        branch.add(new Option(name, name));
      }
      const head = typeof response.head === 'string' ? response.head.replace(/^refs\/heads\//, '') : '';
      branch.value = commits.has(preferred) ? preferred : commits.has(head) ? head : '';
      branch.disabled = !commits.size;
      status.textContent = commits.size
        ? 'Choose a branch to pin its commit.'
        : 'No usable branches. Push a branch to this repository first.';
      update();
    } catch (error) {
      if (!signal.aborted && scope.generation === context()?.generation) status.textContent = errorText(error);
    }
  }
  async function refresh() {
    const scope = context();
    const requestTarget = new URLSearchParams(location.search).get('resource') || '';
    if (scope?.generation === scopeGeneration && requestTarget === targetId && !read.signal.aborted) return;
    scopeGeneration = scope?.generation ?? -1;
    targetId = requestTarget;
    read.abort();
    refRead.abort();
    read = new AbortController();
    const signal = read.signal;
    const previous = source.value;
    const previousBranch = branch.value;
    const previousTarget = target.value;
    repositories = new Map();
    commits = new Map();
    source.replaceChildren(new Option('Select a Bucket Git repository', ''));
    branch.replaceChildren(new Option('Select a branch', ''));
    target.replaceChildren(new Option(kind === 'sites' ? 'Select a Static Site' : 'Select a Fullstack service', ''));
    branch.disabled = true;
    status.textContent = 'Connect an account and select the destination project.';
    update();
    if (!scope) return;
    const active = () => !signal.aborted && context()?.generation === scope.generation;
    const bucketProjects = getWorkspaceProjects().filter(
      (p) => p.kind === 'bucket' && p.workspace_id === scope.workspace.id,
    );
    const resolved = await Promise.allSettled([
      ...bucketProjects.map(async (project) => ({
        project,
        rows: await deploymentRows(scope, 'bucket', { project_id: project.id }, signal),
      })),
      deploymentRows(scope, kind === 'sites' ? 'sites' : 'services', { project_id: scope.project!.id }, signal).then(
        (rows) => ({ project: scope.project!, rows }),
      ),
    ]);
    if (!active()) return;
    const destination = resolved.pop();
    let errors = resolved.filter((x) => x.status === 'rejected').length;
    for (const entry of resolved) {
      if (entry.status !== 'fulfilled') continue;
      for (const row of entry.value.rows) {
        if (
          row.project_id !== entry.value.project.id ||
          typeof row.id !== 'string' ||
          !safeId.test(row.id) ||
          typeof row.git_name !== 'string' ||
          !gitName.test(row.git_name)
        )
          continue;
        const remote =
          typeof row.clone_url === 'string' && remotePattern.test(row.clone_url) ? row.clone_url : row.legacy_clone_url;
        if (typeof remote !== 'string' || !remotePattern.test(remote)) continue;
        repositories.set(row.id, { id: row.id, repo: row.git_name, remote });
        source.add(new Option(`${entry.value.project.slug} / ${row.git_name}`, row.id));
      }
    }
    if (destination?.status === 'fulfilled') {
      for (const row of destination.value.rows) {
        if (typeof row.id !== 'string' || !safeId.test(row.id) || row.project_id !== scope.project!.id) continue;
        target.add(new Option(String(row.name), row.id));
      }
      if ([...target.options].some((o) => o.value === requestTarget)) target.value = requestTarget;
      else if ([...target.options].some((o) => o.value === previousTarget)) target.value = previousTarget;
      if (!target.value && target.options.length === 2) target.selectedIndex = 1;
    } else errors++;
    status.textContent = errors
      ? 'Some resources could not be loaded. Check Account before retrying.'
      : !repositories.size
        ? 'No authorized Bucket Git repository with a clone URL in this workspace.'
        : target.options.length === 1
          ? 'Create a destination resource in this project to continue.'
          : 'Choose an authorized source Bucket.';
    if (repositories.has(previous)) {
      source.value = previous;
      void loadRefs(previousBranch);
    }
    update();
  }
  source.addEventListener('change', () => void loadRefs());
  branch.addEventListener('change', update);
  target.addEventListener('change', update);
  root.querySelector('[data-bucket-copy]')?.addEventListener('click', () => {
    if (!selected()) return;
    void navigator.clipboard.writeText(code.textContent || '').then(
      () => {
        status.textContent = 'Pinned checkout command copied.';
      },
      () => {
        status.textContent = 'Clipboard unavailable. Select and copy the command manually.';
      },
    );
  });
  const sync = () => {
    if (!context()) {
      scopeGeneration = -2;
      read.abort();
      refRead.abort();
    }
    void refresh();
  };
  window.addEventListener('permahub:workspace', sync);
  window.addEventListener('permahub:destination', sync);
  if (kind === 'sites') setupBucketStatic(root, context, selected);
  else setupBucketFullstack(root, context, selected);
  sync();
}
