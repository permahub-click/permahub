import { createProjectPayload, label } from '@permahub/shared/contracts/v2';
import { destinations, destinationFromPath, type Destination } from './navigation';
import {
  accountStorage,
  connectedKeyLabel,
  formatMeterValue,
  projectListState,
  getWorkspaceScope,
  getWorkspaceProjects,
  selectWorkspaceContext,
  selectWorkspaceProject,
  refreshWorkspaceProjects,
  workspaceCommand,
  type WorkspaceScope,
} from './workspace';
import { record, type Row, V2Client } from './v2-api';
import { refreshScope, type ResourceScope } from './resource-index';
import { node, icon, action, badge, timestamp, errorText, formError, clearFormError, detailRows } from './ui';

const definitions = {
  bucket: {
    route: 'buckets',
    query: 'bucket',
    label: 'Bucket',
    title: 'Bucket',
    icon: 'buckets',
    note: 'Each bucket is a Git repository. Create a bucket, copy its clone URL, and use Git to clone or push.',
  },
  sites: {
    route: 'sites',
    query: 'sites',
    label: 'Static Sites',
    title: 'Site',
    icon: 'sites',
    note: 'Create Site metadata now. Publication uses existing verified generations. New local-folder publication is unavailable while native activation is being connected.',
  },
  fullstack: {
    route: 'fullstack',
    query: 'services',
    label: 'Fullstack',
    title: 'Fullstack service',
    icon: 'fullstack',
    note: 'Create service metadata now. Preview requires a digest-pinned image, verified provenance and configured Akash Sandbox capabilities. Mainnet is unavailable.',
  },
  appforge: {
    route: 'appforge',
    query: 'appforge/apps',
    label: 'AppForge',
    title: 'AppForge application',
    icon: 'appforge',
    note: 'Create application metadata, then edit artifact references and publish immutable metadata. Binary and media upload is unavailable here.',
  },
} as const;
type Kind = keyof typeof definitions;
interface Resource {
  kind: Kind;
  project: Row;
  row: Row;
}
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const kindOf = (value: unknown): Kind | null =>
  typeof value === 'string' && Object.hasOwn(definitions, value) ? (value as Kind) : null;
const navigate = (url: string) => window.dispatchEvent(new CustomEvent('permahub:navigate', { detail: url }));
const currentDestination = () => destinationFromPath(location.pathname);
const destinationKind = () =>
  (Object.keys(definitions) as Kind[]).find((kind) => definitions[kind].route === currentDestination());
const sameWorkspace = (scope: WorkspaceScope) => {
  const current = getWorkspaceScope();
  return current?.client === scope.client && current.workspace.id === scope.workspace.id;
};
function scopedUrl(destination: Destination, projectId?: string, resourceId?: string): string {
  const params = new URLSearchParams(),
    scope = getWorkspaceScope();
  if (scope) params.set('workspace', String(scope.workspace.id));
  if (projectId) params.set('project', projectId);
  if (resourceId) params.set('resource', resourceId);
  return `/${destination}${params.size ? `?${params}` : ''}`;
}
function resourceUrl(resource: Resource): string {
  return scopedUrl(definitions[resource.kind].route, String(resource.project.id), String(resource.row.id));
}
function resourceLink(resource: Resource, className = '') {
  const link = node('a', String(resource.row.name), className);
  link.href = resourceUrl(resource);
  link.dataset.resourceOpen = String(resource.row.id);
  return link;
}
function openAccount() {
  byId<HTMLDialogElement>('account-dialog').showModal();
}
document.addEventListener('click', (event) => {
  const target = event.target as Element;
  if (target.closest('[data-account-open]')) openAccount();
  const resource = target.closest<HTMLAnchorElement>('a[data-resource-open]');
  if (resource && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    navigate(resource.href);
    byId<HTMLDialogElement>('find-dialog').close();
    byId<HTMLDialogElement>('navigation-dialog').close();
  }
  const create = target.closest<HTMLElement>('[data-create-open]');
  if (create && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    const kind = kindOf(create.dataset.createOpen) || destinationKind();
    navigate(
      `${scopedUrl('create')}${getWorkspaceScope() ? '&' : '?'}${kind ? `kind=${kind}` : ''}`.replace(/[?&]$/, ''),
    );
  }
});

let resources: Resource[] = [];
let scopes: ResourceScope<Kind>[] = [];
let usageRead = new AbortController();
let contextClient: V2Client | null = null,
  contextWorkspace = '',
  contextProjects = '';
let resourceRead = new AbortController(),
  restoring = false;
const starred = new Set<string>(); // Viewer preference, limited to this authorized page session.
const resourceKey = (resource: Resource) => `${resource.project.workspace_id ?? contextWorkspace}:${resource.row.id}`;
const indices = [...document.querySelectorAll<HTMLElement>('[data-resource-index]')].map((root) => ({
  root,
  kind: root.dataset.resourceIndex!,
  query: '',
  filter: 'all',
  view: root.dataset.resourceIndex === 'all' ? 'projects' : 'list',
  project: '',
  sort: root.querySelector('[data-index-sort]') ? 'name' : '',
}));
async function allPages(client: V2Client, kind: string, payload: Row, signal: AbortSignal): Promise<Row[]> {
  const rows: Row[] = [];
  let cursor: string | null = null;
  do {
    const page = await client.query(kind, { ...payload, limit: 100, ...(cursor ? { cursor } : {}) }, signal);
    rows.push(...page.items);
    cursor = page.next_cursor;
    if (rows.length > 10_000) throw new Error('Too many resources. Narrow this workspace using the API.');
  } while (cursor);
  return rows;
}
function starButton(resource: Resource) {
  const key = resourceKey(resource);
  function update(item: HTMLButtonElement) {
    const selected = starred.has(key);
    item.setAttribute('aria-label', `${selected ? 'Unstar' : 'Star'} ${resource.row.name}`);
    item.setAttribute('aria-pressed', String(selected));
  }
  const button = action('', () => {
    if (starred.has(key)) starred.delete(key);
    else starred.add(key);
    document.querySelectorAll<HTMLButtonElement>('.star-button').forEach((item) => {
      if (item.dataset.starKey === key) update(item);
    });
    renderStarred();
  });
  button.className = 'star-button';
  button.dataset.starKey = key;
  update(button);
  button.append(icon('star'));
  return button;
}
function renderResource(resource: Resource) {
  const row = node('div', '', 'resource-row');
  const glyph = node('span', '', 'resource-icon');
  glyph.append(icon(definitions[resource.kind].icon));
  const title = node('div', '', 'resource-name');
  title.append(
    resourceLink(resource),
    node('small', `${definitions[resource.kind].label} · ${resource.project.slug}`, 'muted'),
  );
  const state = typeof resource.row.status === 'string' ? resource.row.status : 'Metadata recorded';
  row.append(
    glyph,
    title,
    badge(state),
    node('span', timestamp(resource.row.updated_at ?? resource.row.created_at), 'resource-meta muted'),
    starButton(resource),
  );
  return row;
}
function empty(title: string, copy: string, button?: HTMLButtonElement) {
  const target = node('div', '', 'empty');
  target.append(node('h3', title), node('p', copy));
  if (button) target.append(button);
  return target;
}
function renderIndices() {
  const scope = getWorkspaceScope();
  for (const index of indices) {
    const target = index.root.querySelector<HTMLElement>('[data-index-results]')!;
    const count = index.root.querySelector<HTMLElement>('[data-index-count]')!;
    target.dataset.view = index.view;
    const relevant = scopes.filter(
      ({ kind }) => (index.kind === 'all' || index.kind === kind) && (index.filter === 'all' || index.filter === kind),
    );
    const loading = !!scope && (projectListState === 'loading' || relevant.some((item) => item.pending));
    const failures = relevant.filter((item) => item.failure && !item.pending);
    index.root.setAttribute('aria-busy', String(loading));
    target.replaceChildren();
    if (!scope) {
      target.append(
        empty(
          'Your resources belong here.',
          'Connect your identity to load this workspace. Public legacy records remain accessible separately.',
          action('Connect workspace', openAccount, 'primary'),
        ),
      );
      count.textContent = 'No authorized workspace loaded.';
      continue;
    }
    if (projectListState === 'failed') {
      target.append(
        empty(
          'Projects unavailable.',
          'Refresh your workspace in Account to try again.',
          action('Open account', openAccount),
        ),
      );
      count.textContent = 'Resources unavailable.';
      continue;
    }
    for (const failed of failures) {
      const warning = node('div', '', 'inline-alert error-summary');
      warning.setAttribute('role', 'alert');
      const label = `${definitions[failed.kind].label} · ${failed.project.slug}`;
      const retry = action(
        failures.length === 1 ? 'Retry resources' : `Retry ${label}`,
        () => void loadResources(failed),
      );
      retry.disabled = scopes.some((item) => item.pending);
      const text = node(
        'p',
        `${label} unavailable. ${failed.rows.length ? 'Showing previous results. ' : ''}${failed.failure}`,
      );
      text.id = `resource-failure-${index.kind}-${failed.project.id}`;
      retry.setAttribute('aria-describedby', text.id);
      warning.append(text, retry);
      target.append(warning);
    }
    const query = index.query.toLocaleLowerCase();
    const rows = resources.filter(
      (resource) =>
        (index.kind === 'all' || index.kind === resource.kind) &&
        (index.filter === 'all' || index.filter === resource.kind) &&
        `${resource.row.name} ${resource.project.slug}`.toLocaleLowerCase().includes(query),
    );
    if (index.sort === 'name') rows.sort((a, b) => String(a.row.name).localeCompare(String(b.row.name)));
    if (index.sort === 'updated')
      rows.sort(
        (a, b) => Number(b.row.updated_at ?? b.row.created_at ?? 0) - Number(a.row.updated_at ?? a.row.created_at ?? 0),
      );
    if (
      index.view === 'projects' &&
      relevant.length &&
      (rows.length || loading || (!failures.length && Boolean(query)))
    ) {
      const tree = node('section', '', 'project-browser');
      const sidebar = node('aside', '', 'project-sidebar');
      sidebar.append(node('h3', String(scope.workspace.name)));
      const matches = relevant.filter((item) => {
        return (
          !query ||
          String(item.project.slug).toLocaleLowerCase().includes(query) ||
          rows.some((row) => row.project.id === item.project.id)
        );
      });
      const main = node('div', '', 'project-tree-main');
      for (const item of matches) {
        const jump = action(String(item.project.slug), () => {
          index.project = String(item.project.id);
          renderIndices();
          const selected = [...index.root.querySelectorAll<HTMLButtonElement>('[data-project-jump]')].find(
            (candidate) => candidate.dataset.projectJump === index.project,
          );
          selected?.focus();
        });
        jump.className = 'project-tree-item';
        jump.dataset.projectJump = String(item.project.id);
        jump.prepend(icon('folder'));
        if (index.project === item.project.id) jump.setAttribute('aria-current', 'location');
        sidebar.append(jump);
        const children = rows.filter((row) => row.project.id === item.project.id);
        const group = node('details', '', 'project-group');
        group.open = true;
        group.hidden = Boolean(
          index.project &&
            !query &&
            index.project !== item.project.id &&
            matches.some((candidate) => candidate.project.id === index.project),
        );
        const heading = node('summary');
        heading.append(
          icon('folder'),
          node('strong', String(item.project.slug)),
          node('small', definitions[item.kind].label, 'muted'),
        );
        const open = node('a', 'Open project', 'project-open');
        open.href = scopedUrl(definitions[item.kind].route, String(item.project.id));
        group.append(heading, open);
        for (const resource of children) group.append(renderResource(resource));
        if (!children.length)
          group.append(
            node(
              'p',
              item.pending ? 'Loading resources…' : item.failure ? 'Resources unavailable.' : 'No matching resources.',
              'muted',
            ),
          );
        main.append(group);
      }
      if (!main.childElementCount) main.append(node('p', loading ? 'Loading resources…' : 'No matching projects.'));
      tree.append(sidebar, main);
      target.append(tree);
      count.textContent = `${rows.length} resource${rows.length === 1 ? '' : 's'}${failures.length ? ' · Refresh incomplete' : loading ? ' · Refreshing…' : ''}`;
      continue;
    }
    if (!rows.length && (loading || failures.length)) {
      count.textContent = loading ? 'Loading resources…' : 'Resources unavailable for this view.';
      if (loading) target.append(empty('Loading your resources…', 'Reading signed metadata from your workspace.'));
      continue;
    }
    if (!rows.length) {
      const filtered = Boolean(index.query || index.filter !== 'all');
      target.append(
        empty(
          filtered ? 'No matching resources.' : 'Your next project starts here.',
          filtered
            ? 'Try another name or clear your filters.'
            : 'Create project and resource metadata. Publication and compute have their own checks.',
          action(
            filtered ? 'Clear filters' : 'Create project',
            () => {
              if (filtered) {
                index.query = '';
                index.filter = 'all';
                index.root.querySelector<HTMLInputElement>('[data-index-search]')!.value = '';
                const filter = index.root.querySelector<HTMLSelectElement>('[data-index-filter]');
                if (filter) filter.value = 'all';
                renderIndices();
              } else navigate(`/create${index.kind !== 'all' ? `?kind=${index.kind}` : ''}`);
            },
            'primary',
          ),
        ),
      );
    } else if (rows.length) {
      const list = node('div', '', 'resource-list');
      for (const resource of rows) {
        if (index.kind !== 'sites' && index.kind !== 'fullstack') {
          list.append(renderResource(resource));
          continue;
        }
        const card = node('article', '', 'deployment-card');
        const footer = node('footer', '', 'deployment-card-foot');
        const link = resourceLink(resource, 'deployment-jump');
        link.textContent = 'View deployments ↗';
        link.href += '&tab=deployments';
        footer.append(link, node('span', resource.kind === 'sites' ? 'Static site' : 'Akash Sandbox Preview', 'muted'));
        card.append(renderResource(resource), footer);
        list.append(card);
      }
      target.append(list);
    }
    count.textContent = `${rows.length} resource${rows.length === 1 ? '' : 's'}${failures.length ? ' · Refresh incomplete' : loading ? ' · Refreshing…' : ''}`;
  }
  renderFind();
}
for (const index of indices) {
  index.root.querySelector<HTMLInputElement>('[data-index-search]')!.addEventListener('input', (event) => {
    index.query = (event.target as HTMLInputElement).value;
    renderIndices();
  });
  index.root.querySelector<HTMLSelectElement>('[data-index-filter]')?.addEventListener('change', (event) => {
    index.filter = (event.target as HTMLSelectElement).value;
    renderIndices();
  });
  index.root.querySelector<HTMLSelectElement>('[data-index-sort]')?.addEventListener('change', (event) => {
    index.sort = (event.target as HTMLSelectElement).value;
    renderIndices();
  });
  index.root.querySelector('[data-index-refresh]')!.addEventListener('click', () => void loadResources());
  index.root.querySelectorAll<HTMLButtonElement>('[data-index-view]').forEach((button) =>
    button.addEventListener('click', () => {
      index.view = button.dataset.indexView!;
      index.project = '';
      index.root
        .querySelectorAll('[data-index-view]')
        .forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
      renderIndices();
    }),
  );
}
function renderStarred() {
  const list = byId('starred-resources');
  list.replaceChildren();
  for (const resource of resources.filter((item) => starred.has(resourceKey(item)))) {
    const link = resourceLink(resource, 'nav-item');
    link.prepend(icon(definitions[resource.kind].icon));
    list.append(link);
  }
  byId('starred-section').hidden = !list.childElementCount;
}
function renderOverview() {
  const recent = [...resources]
    .sort(
      (a, b) => Number(b.row.updated_at ?? b.row.created_at ?? 0) - Number(a.row.updated_at ?? a.row.created_at ?? 0),
    )
    .slice(0, 3);
  const list = byId('continue-resources');
  list.replaceChildren();
  for (const resource of recent) {
    const link = resourceLink(resource, 'task-option');
    link.prepend(icon(definitions[resource.kind].icon));
    link.append(node('small', `${definitions[resource.kind].label} · ${resource.project.slug}`, 'muted'));
    list.append(link);
  }
  byId('continue-section').hidden = !recent.length;
  const attention = byId('attention-resources');
  attention.replaceChildren();
  for (const resource of resources) {
    const due = resource.row.renewal_prepare_at ?? resource.row.prepare_at;
    if (resource.row.status !== 'failed' && !(typeof due === 'number' && due <= Date.now() / 1000)) continue;
    const row = node('div', '', 'attention-row');
    row.append(
      icon('warning'),
      resourceLink(resource),
      node(
        'span',
        resource.row.status === 'failed'
          ? 'Inspect the failed resource'
          : `Renewal preparation due · ${timestamp(due)}`,
        'muted',
      ),
    );
    attention.append(row);
  }
  byId('attention-section').hidden = !attention.childElementCount;
}
async function loadUsage(scope: WorkspaceScope) {
  usageRead.abort();
  usageRead = new AbortController();
  const { signal } = usageRead;
  const target = byId('overview-usage');
  target.textContent = 'Loading measurements…';
  try {
    const page = await scope.client.query('usage', {}, signal);
    if (signal.aborted || !sameWorkspace(scope)) return;
    target.replaceChildren();
    const storage = accountStorage(page.storage);
    const workspaceStorage = storage?.workspaces.find((item) => item.workspace_id === scope.workspace.id);
    if (storage)
      target.append(detailRows([['Account storage total', formatMeterValue('bytes', storage.attributed_bytes)]]));
    if (workspaceStorage) {
      target.append(
        detailRows([
          ['Workspace storage', formatMeterValue('bytes', workspaceStorage.attributed_bytes)],
          ['Verified over lifetime', formatMeterValue('bytes', workspaceStorage.verified_bytes)],
          ['Preparing', formatMeterValue('bytes', workspaceStorage.preparing_bytes)],
        ]),
        node(
          'p',
          'Includes older verified generations and renewals. These totals measure registered content, not physical storage.',
          'muted small',
        ),
      );
    } else target.append(node('p', 'Workspace storage totals unavailable.', 'muted small'));
    if (!page.items.length && !record(workspaceStorage))
      target.append(node('p', 'No usage meters observed. This does not mean zero usage.', 'muted'));
    for (const meter of page.items.slice(0, 3))
      target.append(
        node('p', `${meter.meter}: ${meter.used ?? 'Unknown'} used · ${meter.reserved ?? 'Unknown'} reserved`, 'small'),
      );
    target.append(
      node(
        'p',
        page.policy_status === 'POLICY_UNCONFIGURED'
          ? 'Plan limits not configured.'
          : 'Limits and reservations are available in Usage.',
        'muted small',
      ),
    );
  } catch (error) {
    if (sameWorkspace(scope) && !signal.aborted)
      target.textContent = `Measurements unavailable. ${errorText(error)} Open Usage to retry.`;
  }
}
async function loadResources(retry?: ResourceScope<Kind>) {
  const scope = getWorkspaceScope();
  if (!scope || projectListState !== 'ready') return;
  if (retry && (!scopes.includes(retry) || scopes.some((item) => item.pending))) return;
  resourceRead.abort();
  resourceRead = new AbortController();
  const { signal } = resourceRead;
  if (!retry) {
    const prior = new Map(scopes.map((item) => [item.project.id, item]));
    scopes = [];
    for (const project of getWorkspaceProjects()) {
      const kind = kindOf(project.kind);
      if (!kind) continue;
      const old = prior.get(project.id);
      const rows = old?.kind === kind && old.project.version === project.version ? old.rows : [];
      scopes.push({ kind, project, rows, pending: true });
    }
  } else retry.pending = true;
  const requested = retry ? [retry] : scopes;
  function renderSnapshot() {
    resources = scopes.flatMap(({ kind, project, rows }) => rows.map((row) => ({ kind, project, row })));
    renderOverview();
    renderStarred();
    renderIndices();
  }
  renderSnapshot();
  // Coalesce fast responses into one repaint without waiting for a slow sibling.
  let frame = 0;
  const publish = () => {
    frame = 0;
    if (!signal.aborted && sameWorkspace(scope)) renderSnapshot();
  };
  for (let start = 0; start < requested.length; start += 4) {
    await Promise.all(
      requested.slice(start, start + 4).map(async (item) => {
        await refreshScope(
          item,
          () => allPages(scope.client, definitions[item.kind].query, { project_id: item.project.id }, signal),
          signal,
          errorText,
        );
        if (!signal.aborted && !frame) frame = requestAnimationFrame(publish);
      }),
    );
    if (signal.aborted || !sameWorkspace(scope)) return;
  }
}

function populateProjectContexts() {
  const scope = getWorkspaceScope();
  document.querySelectorAll<HTMLSelectElement>('[data-project-context]').forEach((picker) => {
    const rows = getWorkspaceProjects().filter((project) => project.kind === picker.dataset.projectContext);
    picker.replaceChildren(new Option(scope ? 'Choose a project' : 'Connect a workspace first', ''));
    for (const row of rows) picker.append(new Option(String(row.slug), String(row.id)));
    picker.value =
      scope && scope.project && scope.project.kind === picker.dataset.projectContext ? String(scope.project.id) : '';
    picker.disabled = !scope;
  });
}
document.querySelectorAll<HTMLSelectElement>('[data-project-context]').forEach((picker) =>
  picker.addEventListener('change', () => {
    const projectId = picker.value,
      scope = getWorkspaceScope(),
      url = new URL(location.href);
    if (scope) url.searchParams.set('workspace', String(scope.workspace.id));
    if (projectId) url.searchParams.set('project', projectId);
    else url.searchParams.delete('project');
    url.searchParams.delete('resource');
    history.replaceState(null, '', url.pathname + url.search);
    selectWorkspaceProject(projectId);
  }),
);
async function restoreRoute() {
  if (restoring) return;
  const params = new URLSearchParams(location.search),
    scope = getWorkspaceScope();
  if (!scope) return;
  const workspace = params.get('workspace'),
    project = params.get('project');
  if (workspace && project && (scope.workspace.id !== workspace || scope.project?.id !== project)) {
    restoring = true;
    try {
      const found = await selectWorkspaceContext(workspace, project);
      if (!found) {
        byId('notice').hidden = false;
        byId('notice').textContent =
          'This route is outside the connected workspace. Choose an authorized project to continue.';
      }
    } catch (error) {
      byId('notice').hidden = false;
      byId('notice').textContent = errorText(error);
    } finally {
      restoring = false;
    }
  }
  const kind = destinationKind(),
    current = getWorkspaceScope();
  if (!project && kind && current && current.project?.kind !== kind) {
    const matching = getWorkspaceProjects().find((item) => item.kind === kind);
    if (matching) selectWorkspaceProject(String(matching.id));
  }
}
function workspaceChanged() {
  const scope = getWorkspaceScope();
  byId('workspace-onboarding').hidden = !!scope;
  byId('workspace-connection').textContent = scope ? `Connected · ${connectedKeyLabel()}` : 'Connect your identity';
  byId('breadcrumb-workspace').textContent = scope ? String(scope.workspace.name) : 'Workspace';
  const nextWorkspace = String(scope?.workspace.id ?? '');
  if (contextClient !== (scope?.client ?? null) || contextWorkspace !== nextWorkspace) {
    if (contextClient !== (scope?.client ?? null)) starred.clear();
    resourceRead.abort();
    usageRead.abort();
    resources = [];
    scopes = [];
    contextProjects = '';
    contextClient = scope?.client ?? null;
    contextWorkspace = nextWorkspace;
    publication = null;
    publicationRoute = '';
    ++publicationTurn;
    createIntent = null;
    renderOverview();
    renderStarred();
    renderIndices();
    byId('overview-usage').textContent = scope
      ? 'Loading measurements…'
      : 'Connect your workspace to load measured usage. Storage and compute stay separate.';
  }
  populateProjectContexts();
  if (scope) {
    if (projectListState !== 'ready') {
      resourceRead.abort();
      contextProjects = '';
      if (projectListState === 'failed') {
        byId('overview-usage').textContent = 'Measurements unavailable. Open Usage to retry.';
        resources = [];
        scopes = [];
        renderOverview();
        renderStarred();
      }
      renderIndices();
      return;
    }
    const fingerprint = JSON.stringify(getWorkspaceProjects().map((project) => [project.id, project.version]));
    if (contextProjects !== fingerprint) {
      contextProjects = fingerprint;
      void loadResources();
      void loadUsage(scope);
    }
    void restoreRoute();
  }
  if (currentDestination() === 'create') renderCreate();
}
window.addEventListener('permahub:workspace', workspaceChanged);
window.addEventListener('permahub:resources-changed', () => {
  void loadResources();
  const scope = getWorkspaceScope();
  if (scope) void loadUsage(scope);
});

const findDialog = byId<HTMLDialogElement>('find-dialog'),
  findQuery = byId<HTMLInputElement>('find-query');
function renderFind() {
  const target = byId('find-results'),
    query = findQuery.value.toLocaleLowerCase();
  target.replaceChildren();
  for (const [id, definition] of Object.entries(destinations)) {
    if (id === 'publish' || !definition.label.toLocaleLowerCase().includes(query)) continue;
    const button = action(definition.label, () => {
      findDialog.close();
      navigate(scopedUrl(id as Destination));
    });
    button.className = 'row';
    target.append(button);
  }
  for (const resource of resources.filter((item) =>
    `${item.row.name} ${item.project.slug}`.toLocaleLowerCase().includes(query),
  )) {
    const link = resourceLink(resource, 'row');
    link.append(node('small', `${definitions[resource.kind].label} · ${resource.project.slug}`, 'muted'));
    target.append(link);
  }
  byId('find-status').textContent = target.childElementCount
    ? `${target.childElementCount} result${target.childElementCount === 1 ? '' : 's'}${getWorkspaceScope() ? ' in your workspace and pages' : ' · connect a workspace to find private resources'}.`
    : 'No matching resources or pages. Try another name.';
}
function openFind() {
  renderFind();
  findDialog.showModal();
  findQuery.focus();
}
byId('find-open').addEventListener('click', openFind);
findQuery.addEventListener('input', renderFind);
function composing(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}
findQuery.addEventListener('keydown', (event) => {
  if (composing(event)) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    byId('find-results').querySelector<HTMLElement>('button,a')?.click();
  }
});
document.addEventListener('keydown', (event) => {
  if (composing(event)) return;
  const target = event.target as HTMLElement;
  const typing =
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable;
  if (((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') || (event.key === '/' && !typing)) {
    if (document.querySelector('dialog[open]') && !findDialog.open) return;
    event.preventDefault();
    if (!findDialog.open) openFind();
  }
});

let createKind: Kind | null = null,
  createPending = false;
let createIntent: { key: string; projectId?: string; projectPayload?: Row; resourcePayload?: Row } | null = null;
const createForm = byId<HTMLFormElement>('guided-create-form'),
  projectChoice = byId<HTMLSelectElement>('create-project-choice');
function renderCreate() {
  const params = new URLSearchParams(location.search),
    kind = kindOf(params.get('kind'));
  if (kind !== createKind) {
    createKind = kind;
    createIntent = null;
    createForm.reset();
    clearFormError(createForm);
  }
  byId('create-kind-picker').hidden = !!kind;
  byId('create-config').hidden = !kind;
  if (!kind) return;
  const definition = definitions[kind],
    previous = createIntent?.projectId ?? projectChoice.value;
  byId('create-resource-title').textContent = `Create ${definition.title}`;
  byId('create-capability-note').textContent = definition.note;
  projectChoice.replaceChildren(new Option('Create a new project', 'new'));
  for (const project of getWorkspaceProjects().filter((item) => item.kind === kind))
    projectChoice.append(new Option(String(project.slug), String(project.id)));
  if ([...projectChoice.options].some((option) => option.value === previous)) projectChoice.value = previous;
  byId('create-slug-field').hidden = projectChoice.value !== 'new';
  byId<HTMLInputElement>('create-slug').required = projectChoice.value === 'new';
  byId<HTMLInputElement>('create-slug').disabled = projectChoice.value !== 'new';
  byId<HTMLButtonElement>('guided-create-submit').disabled = createPending || !getWorkspaceScope();
  byId('create-step-status').textContent = getWorkspaceScope()
    ? createPending
      ? 'A signed creation is in progress. Keep this page open.'
      : `Workspace: ${getWorkspaceScope()!.workspace.name}. Metadata only; no files are uploaded.`
    : 'Connect your workspace before creating metadata.';
}
document.querySelectorAll<HTMLButtonElement>('[data-create-kind]').forEach((button) =>
  button.addEventListener('click', () => {
    navigate(`${scopedUrl('create')}${getWorkspaceScope() ? '&' : '?'}kind=${button.dataset.createKind}`);
  }),
);
projectChoice.addEventListener('change', () => {
  createIntent = null;
  renderCreate();
});
byId('create-back').addEventListener('click', () => {
  if (!createPending) navigate(scopedUrl('create'));
});
createForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (createPending || !createKind) return;
  const kind = createKind,
    scope = getWorkspaceScope();
  if (!scope) {
    formError(createForm, new Error('Connect a workspace first.'));
    return;
  }
  clearFormError(createForm);
  const name = byId<HTMLInputElement>('create-resource-name').value.trim(),
    slug = byId<HTMLInputElement>('create-slug').value.trim();
  if (!createForm.checkValidity()) {
    const field = [...createForm.elements].find((item) => item instanceof HTMLInputElement && !item.validity.valid) as
      | HTMLInputElement
      | undefined;
    formError(
      createForm,
      new Error(
        field?.name === 'slug'
          ? 'Use a lowercase project slug with letters, numbers and internal hyphens (up to 63 characters).'
          : 'Enter a resource name (up to 128 characters).',
      ),
      field?.name,
    );
    return;
  }
  try {
    label(name, 'name');
  } catch (error) {
    formError(createForm, error);
    return;
  }
  const intentKey = JSON.stringify([scope.workspace.id, kind, projectChoice.value, name, slug]);
  // Retain captured versions across ambiguous responses. A repeated intent reuses its command identity.
  if (!createIntent || createIntent.key !== intentKey)
    createIntent = { key: intentKey, ...(projectChoice.value !== 'new' ? { projectId: projectChoice.value } : {}) };
  const intent = createIntent;
  createPending = true;
  renderCreate();
  void (async () => {
    try {
      if (!intent.projectId) {
        if (!intent.projectPayload) {
          const parsed = createProjectPayload({
            idempotency_key: 'validate',
            expected_version: scope.workspace.version,
            workspace_id: scope.workspace.id,
            slug,
            kind,
          });
          const { idempotency_key: _, ...payload } = parsed;
          intent.projectPayload = payload;
        }
        const project = await workspaceCommand(
          '/api/v2/projects',
          'projects.create',
          intent.projectPayload,
          scope.client,
        );
        if (!sameWorkspace(scope)) return;
        intent.projectId = project.resource_id;
        await refreshWorkspaceProjects();
        if (!sameWorkspace(scope)) return;
        // Keep the exact resource intent even if the second command fails after project creation.
        intent.key = JSON.stringify([scope.workspace.id, kind, intent.projectId, name, slug]);
        projectChoice.value = intent.projectId;
      }
      const project = getWorkspaceProjects().find((item) => item.id === intent.projectId);
      if (!project || project.kind !== kind)
        throw new Error('The selected project is unavailable. Refresh workspace settings and choose it again.');
      if (!intent.resourcePayload)
        intent.resourcePayload = {
          expected_version: project.version,
          project_id: project.id,
          name: label(name, 'name'),
        };
      const result = await workspaceCommand(
        `/api/v2/${definitions[kind].query}`,
        `${definitions[kind].query.replaceAll('/', '.')}.create`,
        intent.resourcePayload,
        scope.client,
      );
      if (!sameWorkspace(scope)) return;
      createIntent = null;
      await refreshWorkspaceProjects();
      if (!sameWorkspace(scope)) return;
      selectWorkspaceProject(String(project.id));
      navigate(scopedUrl(definitions[kind].route, String(project.id), result.resource_id));
      byId('notice').hidden = false;
      byId('notice').textContent =
        `Created ${definitions[kind].title} metadata · Operation ${result.operation_id}. Publication and runtime readiness require separate evidence.`;
    } catch (error) {
      if (sameWorkspace(scope)) formError(createForm, error);
    } finally {
      createPending = false;
      if (currentDestination() === 'create') renderCreate();
    }
  })();
});

let publication: {
  scope: WorkspaceScope;
  site: Row;
  generations: Row[];
  channels: Row[];
  step: number;
  release?: string;
  releasePayload?: Row;
  activationPayload?: Row;
  fingerprint?: string;
  pending: boolean;
  completed: boolean;
} | null = null;
let publicationRoute = '',
  publicationTurn = 0;
const publicationForm = byId<HTMLFormElement>('publication-form');
function publicationStep(step: number) {
  if (!publication) return;
  publication.step = step;
  document.querySelectorAll<HTMLElement>('[data-publish-step]').forEach((item) => {
    item.hidden = Number(item.dataset.publishStep) !== step;
  });
  byId('publication-steps')
    .querySelectorAll('li')
    .forEach((item, index) => {
      if (index + 1 === step) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    });
  byId('publication-back').textContent = step === 1 ? 'Back to Site' : 'Back';
  byId('publication-next').textContent = step === 3 ? 'Publish release' : 'Continue';
  byId<HTMLButtonElement>('publication-next').disabled =
    publication.pending || publication.completed || !publication.generations.length;
  byId<HTMLButtonElement>('publication-back').disabled = publication.pending;
}
async function loadPublication() {
  const scope = getWorkspaceScope(),
    params = new URLSearchParams(location.search),
    siteId = params.get('resource');
  if (!scope || !siteId || scope.project?.kind !== 'sites') {
    byId('publication-context').textContent = 'Connect the authorized workspace and select a Site before publishing.';
    byId<HTMLButtonElement>('publication-next').disabled = true;
    return;
  }
  const route = `${scope.client === contextClient}:${scope.workspace.id}:${scope.project.id}:${siteId}`;
  if (publicationRoute === route && publication) return;
  publicationRoute = route;
  const turn = ++publicationTurn;
  publication = null;
  publicationForm.reset();
  clearFormError(publicationForm);
  byId('publication-status').textContent = 'Loading verified content and channel evidence…';
  byId<HTMLButtonElement>('publication-next').disabled = true;
  try {
    const [sites, generations, channels] = await Promise.all([
      allPages(scope.client, 'sites', { project_id: scope.project.id, resource_id: siteId }, scope.signal),
      allPages(scope.client, 'generations', { project_id: scope.project.id, resource_id: siteId }, scope.signal),
      allPages(scope.client, 'sites/channels', { project_id: scope.project.id, resource_id: siteId }, scope.signal),
    ]);
    if (turn !== publicationTurn || !sameWorkspace(scope)) return;
    const site = sites.find((item) => item.id === siteId);
    if (!site) throw new Error('This Site is unavailable to the connected identity.');
    const verified = generations.filter((item) => item.state === 'verified');
    publication = { scope, site, generations: verified, channels, step: 1, pending: false, completed: false };
    const picker = byId<HTMLSelectElement>('publication-generation');
    picker.replaceChildren();
    for (const generation of verified)
      picker.append(
        new Option(`${generation.id} · checked ${timestamp(generation.verified_at)}`, String(generation.id)),
      );
    if (!verified.length) picker.append(new Option('No verified Site content available', ''));
    byId('publication-context').textContent = `${scope.workspace.name} / ${scope.project.slug} / ${site.name}`;
    const channel = channels.find((item) => item.branch === 'main');
    byId('publication-current').replaceChildren(
      detailRows([
        ['Site', String(site.name)],
        ['Main active release', String(channel?.active_release_id ?? channel?.release_id ?? 'None')],
        ['Routing', String(channel?.route_state ?? 'Not observed')],
      ]),
    );
    byId('publication-status').textContent = verified.length
      ? 'Choose content verified for this Site. Activation performs another verification.'
      : 'No verified content is available for this Site. Register and verify existing references in the Site workspace; new local-folder upload is unavailable.';
    publicationStep(1);
  } catch (error) {
    if (turn === publicationTurn && sameWorkspace(scope)) {
      publicationRoute = '';
      formError(publicationForm, error);
      byId('publication-status').textContent =
        'Return to the Site and retry after checking its content and connection.';
    }
  }
}
byId('publication-back').addEventListener('click', () => {
  if (publication?.pending) return;
  if (publication && publication.step > 1) publicationStep(publication.step - 1);
  else {
    const scope = getWorkspaceScope();
    navigate(
      scopedUrl(
        'sites',
        String(scope?.project?.id ?? ''),
        String(publication?.site.id ?? new URLSearchParams(location.search).get('resource') ?? ''),
      ),
    );
  }
});
publicationForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const state = publication;
  if (!state || state.pending || state.completed) return;
  clearFormError(publicationForm);
  const generationId = byId<HTMLSelectElement>('publication-generation').value;
  if (!state.generations.some((item) => item.id === generationId)) {
    formError(publicationForm, new Error('Choose verified content belonging to this Site.'), 'generation_id');
    return;
  }
  if (state.step === 1) {
    publicationStep(2);
    byId('publication-label').focus();
    return;
  }
  const releaseLabel = byId<HTMLInputElement>('publication-label').value.trim(),
    branch = byId<HTMLInputElement>('publication-branch').value.trim();
  if (!releaseLabel || releaseLabel.length > 128) {
    formError(publicationForm, new Error('Enter a release label (up to 128 characters).'), 'label');
    return;
  }
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/.test(branch) ||
    branch.includes('..') ||
    branch.includes('//') ||
    branch.endsWith('/') ||
    branch.endsWith('.') ||
    branch.split('/').some((part) => part.startsWith('.') || part.endsWith('.lock'))
  ) {
    formError(publicationForm, new Error('Enter a valid channel name, such as main or preview/docs.'), 'branch');
    return;
  }
  if (state.step === 2) {
    const channel = state.channels.find((item) => item.branch === branch);
    byId('publication-review').replaceChildren(
      detailRows([
        ['Site', String(state.site.name)],
        ['Channel', branch],
        ['Content generation', generationId],
        ['Release label', releaseLabel],
        ['Current active release', String(channel?.active_release_id ?? channel?.release_id ?? 'None')],
        [
          'Effect',
          'Create release metadata, then verify and activate this channel. Content is public. Routing and TLS remain separately observed.',
        ],
      ]),
    );
    byId<HTMLInputElement>('publication-confirm').checked = false;
    publicationStep(3);
    byId('publication-review-heading').focus();
    return;
  }
  if (!byId<HTMLInputElement>('publication-confirm').checked) {
    formError(
      publicationForm,
      new Error('Review the target Site and confirm the public content before publishing.'),
      'publication-confirm',
    );
    return;
  }
  const scope = getWorkspaceScope();
  if (
    !scope ||
    scope.client !== state.scope.client ||
    scope.workspace.id !== state.scope.workspace.id ||
    scope.project?.id !== state.scope.project?.id
  ) {
    formError(publicationForm, new Error('Workspace context changed. Return to the Site and review before signing.'));
    return;
  }
  const fingerprint = JSON.stringify([generationId, releaseLabel, branch]);
  if (state.fingerprint && state.fingerprint !== fingerprint && state.releasePayload) {
    formError(
      publicationForm,
      new Error(
        'A publication was already submitted. Inspect Activity before changing this intent. Reopen Publish from the Site for a new release.',
      ),
    );
    return;
  }
  state.fingerprint = fingerprint;
  state.pending = true;
  publicationStep(3);
  void (async () => {
    try {
      if (!state.release) {
        state.releasePayload ??= {
          expected_version: state.site.version,
          generation_id: generationId,
          label: releaseLabel,
        };
        byId('publication-status').textContent = 'Signing release creation…';
        const result = await workspaceCommand(
          `/api/v2/sites/${state.site.id}/releases`,
          'sites.releases.create',
          state.releasePayload,
          scope.client,
        );
        if (!sameWorkspace(scope)) return;
        state.release = result.resource_id;
        if (result.status !== 'succeeded')
          throw new Error(
            `Release request ${result.operation_id} is ${result.status}. Inspect Activity before activation.`,
          );
      }
      state.activationPayload ??= {
        expected_version: state.channels.find((item) => item.branch === branch)?.version ?? 0,
        release_id: state.release,
        branch,
      };
      byId('publication-status').textContent =
        `Release ${state.release} recorded. Checking content before channel activation…`;
      const result = await workspaceCommand(
        `/api/v2/sites/${state.site.id}/activate`,
        'sites.activate',
        state.activationPayload,
        scope.client,
      );
      if (!sameWorkspace(scope)) return;
      state.completed = true;
      byId('publication-status').textContent =
        `${result.status === 'succeeded' ? 'Channel activation completed' : 'Activation request accepted'} · Release ${state.release} · Operation ${result.operation_id}. Routing and TLS are not independently verified here.`;
      window.dispatchEvent(new CustomEvent('permahub:resources-changed'));
    } catch (error) {
      if (sameWorkspace(scope)) {
        formError(publicationForm, error);
        byId('publication-status').textContent =
          `${state.release ? `Release metadata ${state.release} is recorded. ` : ''}Channel activation is not confirmed. Existing active content is unchanged by a failed activation. Retry keeps the same publication intent; inspect Activity after an uncertain response.`;
      }
    } finally {
      state.pending = false;
      if (publication === state) publicationStep(state.step);
    }
  })();
});
function destinationChanged() {
  if (
    currentDestination() !== 'publish' &&
    publication &&
    ((!publication.releasePayload && !publication.pending) || publication.completed)
  ) {
    publication = null;
    publicationRoute = '';
    ++publicationTurn;
  }
  void restoreRoute().then(() => {
    if (currentDestination() === 'publish') void loadPublication();
  });
  if (currentDestination() === 'create') renderCreate();
}
window.addEventListener('permahub:destination', destinationChanged);
window.addEventListener('permahub:workspace', () => {
  if (currentDestination() === 'publish') void restoreRoute().then(loadPublication);
});
workspaceChanged();
destinationChanged();
