import {
  opaqueId,
  integer,
  label,
  strictObject,
  text,
  optional,
  literal,
  enumeration,
} from '@permahub/shared/contracts/v2';
import { getWorkspaceScope, refreshWorkspaceProjects, workspaceCommand, type WorkspaceScope } from './workspace';
import { record, V2Error, type Row } from './v2-api';
import { action, detailRows, timestamp, safeHttps, formError, clearFormError, cloneUrlBlock, icon } from './ui';
import { readReferences, hydrateReferences } from './references';

// Exact public interface: packages/worker/src/modules/products/API.md. No
// provider protocol, credential material or inferred v1 write adapter lives here.
const definitions = {
  bucket: { project: 'bucket', path: 'bucket', action: 'bucket', queries: ['bucket/git', 'generations'] },
  sites: {
    project: 'sites',
    path: 'sites',
    action: 'sites',
    queries: ['generations', 'sites/releases', 'sites/channels', 'sites/history'],
  },
  fullstack: {
    project: 'fullstack',
    path: 'services',
    action: 'services',
    queries: ['services/releases', 'workloads'],
  },
  appforge: {
    project: 'appforge',
    path: 'appforge/apps',
    action: 'appforge.apps',
    queries: ['appforge/drafts', 'appforge/releases', 'appforge/links', 'generations'],
  },
} as const;
type Kind = keyof typeof definitions;
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
};
const display = (value: unknown) =>
  value === null || value === undefined
    ? 'Unknown'
    : typeof value === 'object'
      ? JSON.stringify(value, null, 2)
      : String(value);
function reason(error: unknown): string {
  return error instanceof V2Error
    ? `${error.code}: ${error.message}${error.requestId ? ` · Request ${error.requestId}` : ''}. Refresh after version conflicts; check operations before retrying an uncertain outcome.`
    : error instanceof Error
      ? error.message
      : String(error);
}
function renderSandboxMonitor(section: HTMLElement, rows: Row[]): void {
  const active = rows.filter((r) => r.desired_state === 'running').length;
  const ready = rows.filter((r) => r.runtime_state === 'ready' || r.observed_state === 'ready').length;
  const unknown = rows.filter(
    (r) => r.desired_state === 'running' && (r.runtime_state === 'unknown' || !r.runtime_state),
  ).length;
  const banner = make('section', '', 'record-row');
  banner.append(
    make(
      'strong',
      `Akash Sandbox Monitor · ${active} requested running · ${ready} observed ready · ${unknown} reconciling/unknown`,
    ),
    make(
      'p',
      'Akash Sandbox Preview only. Configured policy and reservations appear in Usage; unknown provider observations do not prove readiness. Mainnet is unavailable.',
      'muted',
    ),
  );
  section.append(banner);
}
function renderWorkloadStatus(details: HTMLElement, row: Row): void {
  const parts = [
    `Network: ${display(row.network ?? 'akash-sandbox')}`,
    `Chain: ${display(row.chain_state ?? row.observed_state ?? 'unknown')}`,
    `Lease: ${display(row.lease_state ?? 'unknown')}`,
    `Runtime: ${display(row.runtime_state ?? 'unknown')}`,
  ];
  if (typeof row.expires_at === 'number') {
    const remaining = row.expires_at - Math.floor(Date.now() / 1000);
    parts.push(
      remaining > 0
        ? `Expires: ${new Date(row.expires_at * 1000).toLocaleString()} (${Math.ceil(remaining / 3600)}h left)`
        : `Expired: ${new Date(row.expires_at * 1000).toLocaleString()}`,
    );
  }
  details.append(make('p', parts.join(' · '), 'muted'));
  const endpointUrl =
    typeof row.endpoint_url === 'string'
      ? row.endpoint_url
      : record(row.endpoint) && typeof row.endpoint.url === 'string'
        ? row.endpoint.url
        : null;
  const safeEndpoint = safeHttps(endpointUrl);
  if (safeEndpoint) {
    const link = make('a', `Preview endpoint: ${safeEndpoint}`);
    link.href = safeEndpoint;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    details.append(link);
  }
}
// Validate the public draft objects before replacing any editor fields. Unknown
// fields or unsupported references must never be silently dropped on the next save.
const forgeMetadata = strictObject({
  name: label,
  description: optional(text(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]{0,4096}$/u, 4096)),
  homepage: optional(text(/^https:\/\/[^\s@]+$/, 512)),
});
const forgeReferenceFields = {
  path: (value: unknown) => {
    const path = text(/^[^\x00-\x20\x7f\\?#%]+$/, 512)(value);
    if (path.startsWith('/') || path.split('/').some((part) => !part || part === '.' || part === '..'))
      throw new Error('Unsupported artifact path.');
    return path;
  },
  sha256: text(/^[0-9a-f]{64}$/, 64),
  size: integer,
};
const forgeStorageReference = strictObject({
  ...forgeReferenceFields,
  kind: enumeration(['archive', 'source', 'document'] as const),
  backend: literal('irys'),
  network: literal('irys-devnet'),
  locator: text(/^[A-Za-z0-9_-]{1,128}$/, 128),
});
const forgeImageReference = strictObject({
  ...forgeReferenceFields,
  kind: literal('oci-image'),
  image: text(
    /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?\/[a-z0-9]+(?:[._/-][a-z0-9]+)*@sha256:[0-9a-f]{64}$/,
    512,
  ),
});
const forgeManifest = strictObject({
  schema_version: literal(1),
  artifacts: (value: unknown) => {
    if (!Array.isArray(value) || !value.length || value.length > 128) throw new Error('Unsupported artifacts.');
    const artifacts = value.map((item) => {
      if (record(item) && item.kind === 'oci-image') {
        const artifact = forgeImageReference(item);
        if (!artifact.image.endsWith(`@sha256:${artifact.sha256}`)) throw new Error('Unsupported image digest.');
        return artifact;
      }
      return forgeStorageReference(item);
    });
    if (new Set(artifacts.map((item) => item.path)).size !== artifacts.length)
      throw new Error('Duplicate artifact paths.');
    return artifacts;
  },
});
const controllers: (() => Promise<void>)[] = [];
for (const root of document.querySelectorAll<HTMLElement>('[data-product]')) {
  const kind = root.dataset.product as Kind,
    definition = definitions[kind];
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const picker = find<HTMLSelectElement>('[data-resource-select]'),
    feedback = find('[data-product-feedback]');
  let resources: Row[] = [],
    mainChannel: Row | undefined,
    read = new AbortController(),
    turn = 0,
    pending = false,
    draftState: 'loading' | 'ready' | 'preserved' = 'loading';
  const scope = () => {
    const current = getWorkspaceScope();
    return current?.project?.kind === definition.project ? current : null;
  };
  const active = () => resources.find((row) => row.id === picker.value);
  function buttons(): void {
    // Initial draft hydration can replace every field, including typed references.
    if (kind === 'appforge')
      find<HTMLFieldSetElement>('[data-draft-fields]').disabled = pending || draftState === 'loading';
    root.querySelectorAll<HTMLButtonElement>('button[type="submit"]').forEach((button) => {
      const command = button.closest('form')?.dataset.productCommand;
      button.disabled =
        pending ||
        !scope() ||
        (command !== 'create' && !active()) ||
        (kind === 'appforge' && (command === 'draft' || command === 'forge-release') && draftState !== 'ready');
    });
  }
  function clear(): void {
    root.closest('[data-surface]')?.removeAttribute('data-resource-opened');
    mainChannel = undefined;
    draftState = 'loading';
    read.abort();
    read = new AbortController();
    turn++;
    resources = [];
    picker.replaceChildren();
    find('[data-product-details]').hidden = true;
    find('[data-product-records]').replaceChildren();
    feedback.textContent = '';
    find('[data-resource-evidence]').replaceChildren();
    find('[data-resource-summary]').replaceChildren();
    buttons();
  }
  async function load(): Promise<void> {
    const destination = location.pathname.replace(/\/$/, '').split('/').pop();
    const routeKind = kind === 'bucket' ? 'buckets' : kind;
    const requested = destination === routeKind ? new URLSearchParams(location.search).get('resource') : null;
    const previous = requested ?? picker.value;
    clear();
    const context = scope(),
      revision = turn;
    find('[data-product-context]').textContent = context
      ? `${context.workspace.name} / ${context.project!.slug} · Free · project v${context.project!.version}`
      : `Connect an account and select a ${definition.project} project above.`;
    if (!context) return;
    root.setAttribute('aria-busy', 'true');
    try {
      const rows: Row[] = [];
      let cursor: string | null = null;
      do {
        const page = await context.client.query(
          definition.path,
          { project_id: context.project!.id, limit: 100, ...(cursor ? { cursor } : {}) },
          read.signal,
        );
        rows.push(...page.items);
        cursor = page.next_cursor;
        if (rows.length > 10_000) throw new Error('Resource selector limit exceeded. Narrow your API query.');
      } while (cursor);
      if (revision !== turn || context.generation !== getWorkspaceScope()?.generation) return;
      if (
        !rows.every(
          (row) => typeof row.id === 'string' && typeof row.name === 'string' && typeof row.version === 'number',
        )
      )
        throw new Error('Unsupported resource metadata');
      resources = rows;
      for (const row of rows) {
        const option = make('option', `${row.name} · v${row.version}`);
        option.value = String(row.id);
        picker.append(option);
      }
      if (rows.some((row) => row.id === previous)) picker.value = previous;
      else if (requested) {
        picker.prepend(new Option('Requested resource is unavailable', ''));
        picker.value = '';
        feedback.textContent =
          'This resource is unavailable in the selected project. Choose an authorized resource to continue.';
      }
      find('[data-product-details]').hidden = !rows.length;
      if (!rows.length) feedback.textContent = 'No resources in this project. Create one to start managing metadata.';
      else if (active()) await history(context, revision);
    } catch (error) {
      if (revision === turn && !read.signal.aborted) {
        feedback.textContent = reason(error);
        feedback.dataset.error = 'true';
      }
    } finally {
      if (revision === turn) {
        root.removeAttribute('aria-busy');
        buttons();
      }
    }
  }
  function showSummary(context: WorkspaceScope, pages: Map<string, Row[]>): void {
    const target = find('[data-resource-summary]'),
      resource = active();
    target.replaceChildren();
    if (!resource) return;
    if (kind === 'sites') {
      const channels = pages.get('sites/channels') || [],
        releases = pages.get('sites/releases') || [];
      const main = channels.find((row) => row.branch === 'main');
      const activeRelease = releases.find((row) => row.id === main?.active_release_id);
      target.append(
        make('h3', 'Active content'),
        detailRows([
          ['Main channel', String(main?.active_release_id ?? 'No active release')],
          ['Release label', String(activeRelease?.label ?? 'Not observed')],
          [
            'Content generation',
            String(activeRelease?.active_generation_id ?? activeRelease?.generation_id ?? 'Not observed'),
          ],
          ['Content checked', timestamp(activeRelease?.verified_at)],
          ['Routing', String(main?.route_state ?? 'Not observed')],
          ['TLS', 'Not independently observed'],
        ]),
      );
      const publish = action(
        'Publish Site release',
        () => {
          const params = new URLSearchParams({
            workspace: String(context.workspace.id),
            project: String(context.project!.id),
            resource: String(resource.id),
          });
          window.dispatchEvent(new CustomEvent('permahub:navigate', { detail: `/publish?${params}` }));
        },
        'primary',
      );
      publish.dataset.publishOpen = '';
      target.append(publish);
      if (!pages.has('sites/channels') || !pages.has('sites/releases'))
        target.append(
          make(
            'p',
            'Some channel or release evidence is unavailable. Refresh before changing content.',
            'inline-alert warning',
          ),
        );
      if (releases.some((row) => row.generation_state === 'failed'))
        target.append(
          make(
            'p',
            'A release has failed content verification. Inspect its evidence below; the latest release is not necessarily the active release.',
            'inline-alert warning',
          ),
        );
    } else if (kind === 'fullstack') {
      const workloads = (pages.get('workloads') || []).filter((row) => row.service_id === resource.id);
      const latest = [...workloads].sort((a, b) => Number(b.created_at) - Number(a.created_at))[0];
      target.append(make('h3', 'Preview observations'));
      if (!latest) {
        target.append(
          make(
            'p',
            'No Preview workload observed. Register a digest-pinned release and review capabilities before requesting compute.',
            'muted',
          ),
        );
        return;
      }
      const pipeline = make('div', '', 'task-grid');
      for (const [title, text] of [
        ['Requested', `Desired: ${display(latest.desired_state)} · generation ${display(latest.desired_generation)}`],
        [
          'Provider observation',
          `Chain: ${display(latest.chain_state ?? 'unknown')} · lease: ${display(latest.lease_state ?? 'unknown')}`,
        ],
        [
          'Application readiness',
          `Runtime: ${display(latest.runtime_state ?? 'unknown')} · endpoint reachability: ${display(latest.endpoint_reachable)}`,
        ],
      ]) {
        const card = make('section', '', 'panel detail');
        card.append(make('h3', title), make('p', text));
        pipeline.append(card);
      }
      target.append(
        pipeline,
        make(
          'p',
          `Last observed ${timestamp(latest.observed_at)} · ${display(latest.observation_status)}. Desired state and provider evidence are independent.`,
          'muted',
        ),
      );
      if (latest.desired_state === 'running')
        target.append(action('Stop Preview', () => void stopWorkload(context, latest)));
    } else if (kind === 'appforge') {
      const drafts = pages.get('appforge/drafts'),
        draft = drafts?.[0],
        releases = pages.get('appforge/releases') || [];
      target.append(
        make('h3', 'Application metadata'),
        detailRows([
          ['Draft', drafts ? (draft ? `Version ${draft.version}` : 'Not saved') : 'Unavailable'],
          ['Immutable releases', String(releases.length)],
          ['Referenced bytes', 'Availability requires separate verification'],
        ]),
      );
      const form = find<HTMLFormElement>('[data-product-command=draft]');
      try {
        // A failed query is not an empty draft. Parse all fields before touching
        // the form, including on a refresh of an already loaded draft/version.
        if (!drafts || drafts.length > 1) throw new Error('Draft unavailable.');
        const version = draft ? integer(draft.version) : 0;
        const loadedVersion =
          form.dataset.resource === String(resource.id) ? Number(form.dataset.savedVersion ?? 0) : 0;
        if (version < loadedVersion) throw new Error('Draft read is older than the loaded version.');
        if (draft && (!version || draft.id !== resource.id || draft.app_id !== resource.id))
          throw new Error('Unsupported draft identity or version.');
        const metadata = forgeMetadata(draft ? draft.metadata : { name: resource.name });
        const artifacts = draft ? forgeManifest(draft.manifest).artifacts : [];
        if (form.dataset.resource !== String(resource.id) || form.dataset.savedVersion !== String(version)) {
          hydrateReferences(form, metadata, artifacts, version);
          form.dataset.resource = String(resource.id);
          form.dataset.savedVersion = String(version);
        }
        const publish = find<HTMLFormElement>('[data-product-command=forge-release]');
        publish.querySelector<HTMLInputElement>('[name=draft_version]')!.value = version ? String(version) : '';
        draftState = 'ready';
      } catch {
        // Keep the selected draft available for copying after a failed refresh.
        // A different resource must finish its initial read before edits are allowed.
        draftState = form.dataset.resource === String(resource.id) ? 'preserved' : 'loading';
        target.append(
          make(
            'p',
            'Draft fields could not be loaded. Your entries are preserved. Refresh before saving or publishing.',
            'inline-alert warning',
          ),
        );
      }
      buttons();
    } else {
      target.append(
        make('h3', 'Stored content'),
        detailRows([
          ['Active generation', String(resource.active_generation_id ?? 'None')],
          ['Git repository', (pages.get('bucket/git') || []).length === 1 ? 'Ready' : 'Unavailable'],
          ['Transport', 'Bucket permissions apply to Git reads and writes'],
        ]),
      );
      const git = pages.get('bucket/git')?.[0];
      if (git) {
        target.append(
          cloneUrlBlock(git),
          detailRows([
            ['Visibility', String(git.visibility)],
            ['Default branch', String(git.default_branch)],
          ]),
        );
        if (git.visibility === 'public' && typeof git.legacy_owner === 'string' && typeof git.name === 'string') {
          target.append(
            action(
              'Browse repository code',
              () => {
                window.dispatchEvent(
                  new CustomEvent('permahub:public-repo', {
                    detail: { owner: git.legacy_owner, repo: git.name },
                  }),
                );
              },
              'primary',
            ),
          );
        } else if (git.visibility === 'private') {
          target.append(make('p', 'Clone with an authorized account to browse private repository files.', 'muted'));
        }
        const form = find<HTMLFormElement>('[data-product-command=git-configure]');
        form.querySelector<HTMLSelectElement>('[name=visibility]')!.value = String(git.visibility);
        form.querySelector<HTMLInputElement>('[name=default_branch]')!.value = String(git.default_branch);
      }
    }
  }
  async function stopWorkload(context: WorkspaceScope, workload: Row): Promise<void> {
    if (pending) return;
    const dialog = document.getElementById('action-dialog') as HTMLDialogElement;
    const title = document.getElementById('action-title')!,
      content = document.getElementById('action-content')!;
    title.textContent = 'Stop Preview?';
    content.replaceChildren(
      make(
        'p',
        `Service ${active()?.name} · Workload ${workload.id} · Release ${workload.desired_release_id} · Akash Sandbox.`,
      ),
      make(
        'p',
        'This closes the deployment. It cannot be resumed. A later deployment creates new compute resources. An accepted stop request is not confirmed closure or settlement.',
      ),
    );
    const controls = make('form', '', 'actions');
    controls.method = 'dialog';
    const cancel = make('button', 'Cancel', 'button quiet');
    cancel.value = 'cancel';
    cancel.autofocus = true;
    const confirm = make('button', 'Request Stop', 'button danger');
    confirm.value = 'confirm';
    controls.append(cancel, confirm);
    content.append(controls);
    dialog.returnValue = '';
    dialog.showModal();
    cancel.focus();
    const allowed = await new Promise<boolean>((resolve) =>
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }),
    );
    if (!allowed || context.generation !== getWorkspaceScope()?.generation) return;
    pending = true;
    buttons();
    try {
      const result = await workspaceCommand(
        `/api/v2/workloads/${workload.id}/stop`,
        'workloads.stop',
        { expected_version: workload.version, reason: 'user' },
        context.client,
      );
      if (context.generation !== getWorkspaceScope()?.generation) return;
      await load();
      feedback.textContent = `Stop request ${result.status} · Operation ${result.operation_id}. Inspect provider observations for confirmed closure; settlement is separate.`;
    } catch (error) {
      feedback.textContent = reason(error);
      feedback.dataset.error = 'true';
    } finally {
      pending = false;
      buttons();
    }
  }
  async function history(context: WorkspaceScope, revision: number): Promise<void> {
    mainChannel = undefined;
    draftState = 'loading';
    buttons();
    const resource = active();
    if (!resource) return;
    const resourceId = resource.id,
      target = find('[data-product-records]');
    target.replaceChildren();
    const detail = find('[data-resource-evidence]');
    const route = location.pathname.replace(/\/$/, '').split('/').pop();
    const explicit =
      route === kind &&
      ['sites', 'fullstack', 'appforge'].includes(kind) &&
      new URLSearchParams(location.search).get('resource') === resourceId;
    detail.replaceChildren();
    if (explicit) {
      root.closest('[data-surface]')?.setAttribute('data-resource-opened', '');
      const crumb = make('nav', '', 'resource-detail-crumbs');
      crumb.setAttribute('aria-label', 'Resource path');
      const back = make('a', kind === 'sites' ? 'Static Sites' : kind === 'fullstack' ? 'Fullstack' : 'AppForge');
      const params = new URLSearchParams(location.search);
      params.delete('resource');
      params.delete('tab');
      back.href = location.pathname + (params.size ? '?' + params : '');
      back.dataset.route = kind;
      crumb.append(back, make('span', '›', 'muted'), make('strong', String(resource.name)));
      detail.append(crumb);
    }
    const title = make('h2', String(resource.name));
    title.translate = false;
    detail.append(title, make('p', `Resource ${resource.id} · v${resource.version}`, 'muted'));
    const filters = (query: string): Row => ({
      project_id: context.project!.id,
      ...(['workloads', 'appforge/links'].includes(query) ? {} : { resource_id: resourceId }),
    });
    const results = await Promise.allSettled(
      definition.queries.map(async (query) => ({
        query,
        page: await context.client.query(query, { ...filters(query), limit: 50 }, read.signal),
      })),
    );
    const artifacts = kind === 'appforge' ? await import('./artifact-browser') : undefined;
    if (revision !== turn || context.generation !== getWorkspaceScope()?.generation || resourceId !== active()?.id)
      return;
    const pages = new Map(
      results.flatMap((result) =>
        result.status === 'fulfilled' ? [[result.value.query, result.value.page.items] as [string, Row[]]] : [],
      ),
    );
    showSummary(context, pages);
    const activePreview = (pages.get('workloads') ?? []).filter(
      (row) =>
        row.service_id === resourceId &&
        row.desired_state === 'running' &&
        (row.runtime_state === 'ready' || row.observed_state === 'ready') &&
        (typeof row.expires_at !== 'number' || row.expires_at > Date.now() / 1000),
    );
    const siteChannel = pages.get('sites/channels')?.find((row) => row.branch === 'main');
    const labelFor = (row: Row) => display(row.label ?? row.fqdn ?? row.branch ?? row.id);
    function deploymentSummary(query: string) {
      const box = make('section', '', 'active-deployment');
      box.append(make('h4', query === 'workloads' ? 'Observed running previews' : 'Active deployment'));
      if (query === 'workloads') {
        for (const row of activePreview)
          box.append(
            detailRows([
              ['Workload', labelFor(row)],
              ['Observed status', display(row.runtime_state ?? row.observed_state)],
              ['Last observed', timestamp(row.observed_at)],
            ]),
          );
        if (!activePreview.length) box.append(make('p', 'No running Preview has been observed ready.', 'muted'));
      } else if (siteChannel?.active_release_id) {
        const release = pages.get('sites/releases')?.find((row) => row.id === siteChannel.active_release_id);
        box.append(
          detailRows([
            ['Release', display(release?.label ?? siteChannel.active_release_id)],
            ['Channel', 'main'],
            ['Routing', display(siteChannel.route_state)],
          ]),
        );
      } else
        box.append(
          make(
            'p',
            pages.has('sites/channels')
              ? 'No release is active on main.'
              : 'Active release information is unavailable.',
            'muted',
          ),
        );
      return box;
    }
    const labels: Record<string, string> = {
      'sites/history': 'Deployments',
      'sites/releases': 'Releases',
      'sites/channels': 'Domains',
      'services/releases': 'Releases',
      workloads: 'Deployments',
      'appforge/drafts': 'Files',
      'appforge/releases': 'Releases',
      'appforge/links': 'Project deployment links',
      generations: 'Storage generations',
    };
    const nav = make('div', '', 'history-nav');
    nav.setAttribute('role', 'group');
    nav.setAttribute('aria-label', 'Resource views');
    const panels: HTMLElement[] = [];
    function selectPanel(selected: number, persist = false) {
      panels.forEach((panel, i) => {
        panel.hidden = selected !== i;
        nav.querySelector(`[data-panel-index="${i}"]`)?.setAttribute('aria-pressed', String(i === selected));
      });
      if (persist && explicit && panels[selected]?.dataset.tab) {
        const url = new URL(location.href);
        url.searchParams.set('tab', panels[selected]!.dataset.tab!);
        window.history.replaceState(null, '', url);
      }
    }
    const keys: Record<string, string> = {
      'sites/history': 'deployments',
      workloads: 'deployments',
      'sites/channels': 'domains',
      'appforge/drafts': 'files',
      'services/releases': 'releases',
      'sites/releases': 'releases',
      'appforge/releases': 'releases',
      'appforge/links': 'links',
      generations: 'storage',
    };
    if (kind !== 'bucket') target.append(nav);
    results.forEach((result, index) => {
      const section = make('section', '', 'section-block');
      const query = definition.queries[index]!;
      const deployment = query === 'sites/history' || query === 'workloads';
      const domains = query === 'sites/channels';
      section.dataset.tab = keys[query] ?? '';
      if (deployment || domains) section.classList.add('cloud-detail');
      if (kind !== 'bucket') {
        const label = labels[query] ?? query;
        const button = action(label, () => selectPanel(index, true));
        button.dataset.panelIndex = String(index);
        section.id = 'history-' + kind + '-' + index;
        button.setAttribute('aria-controls', section.id);
        nav.append(button);
        panels.push(section);
        if (!deployment && !domains) section.append(make('h4', label));
      } else
        section.append(make('h3', definition.queries[index] === 'bucket/git' ? 'Git' : definition.queries[index]!));
      if (deployment) section.append(deploymentSummary(query), make('h3', 'Deployment history'));
      if (domains) section.append(make('h3', 'Assigned Site hostnames and channels'));
      if (result.status === 'rejected') section.append(make('p', `History unavailable: ${reason(result.reason)}`));
      else {
        const { page } = result.value;
        const repoRecords = result.value.query === 'bucket/git';
        const metadata = (row: Row): Row =>
          repoRecords
            ? Object.fromEntries(
                Object.entries(row).filter(([name]) => name !== 'clone_url' && name !== 'legacy_clone_url'),
              )
            : row;
        if (result.value.query === 'sites/channels') {
          mainChannel = page.items.find((row) => row.branch === 'main');
          const status = root.querySelector('[data-binding-state]');
          if (status)
            status.textContent = mainChannel
              ? `Main channel v${mainChannel.version} · ${mainChannel.fqdn || 'No assigned hostname'} · ${mainChannel.route_state}`
              : 'Activate a verified release on main before binding a hostname.';
        }
        section.append(make('p', `Observed ${new Date(page.observed_at * 1000).toLocaleString()}`, 'muted'));
        if (!page.items.some((row) => query !== 'workloads' || row.service_id === resourceId))
          section.append(make('p', 'No records returned. No external success is inferred.'));
        const visible = (row: Row) => result.value.query !== 'workloads' || row.service_id === resourceId;
        if (result.value.query === 'workloads') renderSandboxMonitor(section, page.items.filter(visible));
        if (result.value.query === 'appforge/links')
          section.append(
            make(
              'p',
              'Deployment associations in the selected project; each link names its immutable AppForge release and workload.',
              'muted',
            ),
          );
        const table = deployment || domains ? make('div', '', 'cloud-record-table') : section;
        if (table !== section) {
          const header = make('div', '', 'cloud-record-cols');
          for (const title of domains
            ? ['Hostname / channel', 'Routing', 'Last updated']
            : ['Version / deployment', 'Status / action', 'Deployed'])
            header.append(make('span', title));
          table.append(header);
          section.append(table);
        }
        const renderRow = (row: Row) => {
          const details = make('details', '', 'record-row');
          details.append(
            make(
              'summary',
              `${display(row.id ?? row.app_id ?? row.branch)} · ${display(row.state ?? row.desired_state ?? row.label ?? row.version)}`,
            ),
          );
          if (deployment || domains) {
            const summary = details.querySelector('summary')!;
            const status = display(row.runtime_state ?? row.observed_state ?? row.route_state ?? row.action);
            const value = row.created_at ?? row.updated_at ?? row.observed_at;
            const label = make('strong', labelFor(row));
            label.translate = false;
            summary.replaceChildren(
              label,
              make('span', status, 'deployment-status'),
              make('span', timestamp(value), 'muted'),
            );
          } else if (kind !== 'bucket') {
            const summary = details.querySelector('summary')!;
            summary.replaceChildren(
              make('strong', display(row.label ?? row.fqdn ?? row.branch ?? row.id)),
              make(
                'small',
                [
                  row.action,
                  row.runtime_state,
                  row.route_state,
                  row.manifest_state,
                  row.generation_state,
                  row.created_at ? timestamp(row.created_at) : undefined,
                ]
                  .filter(Boolean)
                  .join(' · '),
                'muted',
              ),
            );
          }
          if (query === 'sites/channels' && typeof row.fqdn === 'string' && /^[a-z0-9.-]+$/i.test(row.fqdn)) {
            const visit = make('a', 'Visit site', 'button quiet');
            visit.href = 'https://' + row.fqdn;
            visit.target = '_blank';
            visit.rel = 'noopener noreferrer';
            details.append(visit);
          }
          if (artifacts && query === 'appforge/releases') {
            details.classList.add('release-card');
            const summary = details.querySelector('summary')!;
            const title = make('strong', labelFor(row));
            title.translate = false;
            summary.replaceChildren(icon('appforge'), title, make('small', timestamp(row.created_at), 'muted'));
            if (record(row.metadata) && typeof row.metadata.description === 'string') {
              const description = make('p', row.metadata.description);
              description.translate = false;
              details.append(description);
            }
            const assets = make('details', '', 'release-assets');
            const assetCount =
              record(row.manifest) && Array.isArray(row.manifest.artifacts) ? row.manifest.artifacts.length : null;
            assets.open = true;
            assets.append(
              make('summary', assetCount === null ? 'Assets' : `Assets (${assetCount})`),
              artifacts.artifactBrowser(row.manifest),
            );
            details.append(assets);
          }
          if (artifacts && query === 'appforge/drafts') section.append(artifacts.artifactBrowser(row.manifest));
          if (repoRecords) details.append(cloneUrlBlock(row));
          const list = make('dl');
          for (const [name, value] of Object.entries(metadata(row))) {
            list.append(make('dt', name), make('dd', display(value)));
          }
          if (result.value.query === 'workloads') renderWorkloadStatus(details, row);
          if (query === 'appforge/releases') {
            const evidence = make('details');
            evidence.append(make('summary', 'Release metadata'), list);
            details.append(evidence);
          } else details.append(list);
          const choose = recordSelection(result.value.query, row);
          if (choose) details.append(choose);
          return details;
        };
        for (const row of page.items.filter(visible)) table.append(renderRow(row));
        if (page.next_cursor) {
          const more = make('button', 'Load more records', 'button quiet');
          let cursor = page.next_cursor;
          more.addEventListener('click', async () => {
            more.disabled = true;
            try {
              const next = await context.client.query(
                result.value.query,
                { ...filters(result.value.query), cursor, limit: 50 },
                read.signal,
              );
              if (revision !== turn || resourceId !== active()?.id) return;
              for (const row of next.items.filter(visible)) {
                const details = renderRow(row);
                table.insertBefore(details, more);
              }
              if (next.next_cursor) cursor = next.next_cursor;
              else more.remove();
            } catch (error) {
              if (!read.signal.aborted) feedback.textContent = reason(error);
            } finally {
              more.disabled = false;
            }
          });
          table.append(more);
        }
      }
      target.append(section);
    });
    if (explicit && (kind === 'sites' || kind === 'fullstack')) {
      const overview = make('section', '', 'panel detail');
      overview.dataset.tab = 'overview';
      overview.id = 'overview-' + kind;
      const summary = find('[data-resource-summary]');
      const overviewPosition = panels.length;
      const overviewButton = action('Overview', () => selectPanel(overviewPosition, true));
      overviewButton.dataset.panelIndex = String(overviewPosition);
      overviewButton.setAttribute('aria-controls', overview.id);
      panels.push(overview);
      nav.append(overviewButton);
      target.append(overview);
      overview.append(...summary.childNodes);
      const toolbar = make('div', '', 'resource-header-actions');
      const openControls = (command: string) => {
        const group = root.querySelector(`[data-product-command="${command}"]`)?.closest('details');
        if (!group) return;
        group.open = true;
        group.querySelector('summary')?.focus();
        group.scrollIntoView({ block: 'start' });
      };
      const url =
        kind === 'sites' && typeof siteChannel?.fqdn === 'string' && /^[a-z0-9.-]+$/i.test(siteChannel.fqdn)
          ? safeHttps('https://' + siteChannel.fqdn)
          : null;
      if (url) {
        const visit = make('a', 'Visit site ↗', 'button primary');
        visit.href = url;
        visit.target = '_blank';
        visit.rel = 'noopener noreferrer';
        toolbar.append(visit);
      }
      toolbar.prepend(
        action(
          'New deployment',
          () => openControls(kind === 'sites' ? 'site-release' : 'preview'),
          url ? 'quiet' : 'primary',
        ),
      );
      toolbar.append(
        action('Deploy from Bucket Git', () => {
          const panel = root.closest('[data-surface]')?.querySelector<HTMLElement>('[data-bucket-deploy]');
          panel?.focus({ preventScroll: true });
          panel?.scrollIntoView({ block: 'start' });
        }),
      );
      detail.append(toolbar);
    }
    if (kind === 'fullstack') {
      const panel = make('section', '', 'cloud-detail');
      panel.id = 'domains-fullstack';
      panel.dataset.tab = 'domains';
      panel.append(make('h3', 'Preview URLs'));
      const urls = make('div', '', 'active-deployment');
      urls.append(make('h4', 'Provider endpoints'));
      for (const row of activePreview) {
        const endpoint = safeHttps(
          typeof row.endpoint_url === 'string'
            ? row.endpoint_url
            : record(row.endpoint) && typeof row.endpoint.url === 'string'
              ? row.endpoint.url
              : null,
        );
        if (!endpoint) continue;
        const box = make('p');
        const link = make('a', endpoint);
        link.href = endpoint;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        box.append(make('strong', 'Preview · '), link);
        urls.append(box);
      }
      if (urls.childElementCount === 1) urls.append(make('p', 'No provider Preview URL has been observed.', 'muted'));
      panel.append(
        urls,
        make('h3', 'Custom domains and routes'),
        make('p', 'Custom domains and routes are not available for Sandbox Preview.', 'panel detail muted'),
      );
      const position = panels.length;
      const button = action('Domains', () => selectPanel(position, true));
      button.dataset.panelIndex = String(position);
      button.setAttribute('aria-controls', panel.id);
      nav.append(button);
      panels.push(panel);
      target.append(panel);
    }
    if (kind === 'sites' || kind === 'fullstack') {
      const settings = make('section', '', 'section-block management-settings');
      settings.id = 'settings-' + kind;
      settings.dataset.tab = 'settings';
      const body = make('div', '', 'settings-body');
      const menu = make('nav', '', 'settings-rail');
      menu.setAttribute('aria-label', 'Settings sections');
      const settingsGroups: [string, string, string[]][] = [
        [
          'Runtime and secrets',
          kind === 'sites'
            ? 'Static Sites do not run server-side code.'
            : 'Runtime sizing is declared on an immutable OCI release. Runtime secrets are not configured here.',
          kind === 'fullstack' ? ['service-release'] : [],
        ],
        [
          'Bindings',
          kind === 'sites'
            ? 'Manage the hostname assigned to the verified main release.'
            : 'No custom domain or binding manager is available for Sandbox Preview.',
          kind === 'sites' ? ['site-binding'] : [],
        ],
        [
          'Deployments and builds',
          'Use the supported Permahub operations below.',
          kind === 'sites' ? ['generation', 'site-release', 'site-activate'] : ['preview', 'workload-change', 'stop'],
        ],
      ];
      for (const [i, [heading, copy, commands]] of settingsGroups.entries()) {
        const group = make('section', '', 'settings-group');
        group.id = `${settings.id}-${i}`;
        const jump = action(heading, () => group.scrollIntoView({ block: 'start' }));
        menu.append(jump);
        group.append(make('h3', heading));
        const card = make('div', '', 'panel detail');
        card.append(make('p', copy, 'muted'));
        for (const command of commands) {
          const target = root.querySelector(`[data-product-command="${command}"]`)?.closest('details');
          const summary = target?.querySelector('summary');
          const commandLabels: Record<string, string> = {
            'service-release': 'Manage OCI release',
            'site-binding': 'Manage hostname',
            generation: 'Manage content generations',
            'site-release': 'Manage site releases',
            'site-activate': 'Manage release activation',
            preview: 'Configure Preview',
            'workload-change': 'Change Preview',
            stop: 'End Preview',
          };
          if (!target || !summary) continue;
          card.append(
            action(commandLabels[command] ?? 'Open controls', () => {
              target.open = true;
              summary.focus();
              summary.scrollIntoView({ block: 'center' });
            }),
          );
        }
        group.append(card);
        body.append(group);
      }
      settings.append(body, menu);
      const position = panels.length;
      const button = action('Settings', () => selectPanel(position, true));
      button.dataset.panelIndex = String(position);
      button.setAttribute('aria-controls', settings.id);
      nav.append(button);
      panels.push(settings);
      target.append(settings);
    }
    if (panels.length) {
      const order =
        kind === 'sites'
          ? ['overview', 'deployments', 'releases', 'domains', 'settings', 'storage']
          : kind === 'fullstack'
            ? ['overview', 'deployments', 'releases', 'domains', 'settings']
            : ['files', 'releases', 'links', 'storage'];
      for (const name of order) {
        const index = panels.findIndex((panel) => panel.dataset.tab === name);
        const button = nav.querySelector(`[data-panel-index="${index}"]`);
        if (button) nav.append(button);
      }
      const requestedTab = explicit ? new URLSearchParams(location.search).get('tab') : null;
      const initial = panels.findIndex((panel) => panel.dataset.tab === requestedTab);
      selectPanel(
        initial >= 0
          ? initial
          : panels.findIndex((panel) => panel.dataset.tab === (kind === 'appforge' ? 'files' : 'deployments')),
      );
    }
  }
  function recordSelection(query: string, row: Row): HTMLButtonElement | null {
    const field =
      query === 'generations'
        ? 'generation_id'
        : query.endsWith('/releases')
          ? 'release_id'
          : query === 'workloads'
            ? 'workload_id'
            : null;
    if (!field || typeof row.id !== 'string') return null;
    const choose = make(
      'button',
      field === 'release_id'
        ? 'Use this release'
        : field === 'generation_id'
          ? 'Use this generation'
          : 'Use this workload',
      'button quiet',
    );
    choose.type = 'button';
    choose.addEventListener('click', () => {
      root.querySelectorAll<HTMLInputElement>(`[name=${field}]`).forEach((input) => {
        input.value = String(row.id);
      });
      if (field === 'workload_id' || field === 'generation_id') {
        const selector =
          field === 'workload_id'
            ? '[data-product-command=stop], [data-product-command=workload-change]'
            : '[data-product-command=verify-generation]';
        root.querySelectorAll<HTMLFormElement>(selector).forEach((form) => {
          const version = form.querySelector<HTMLInputElement>('[name=expected_version]');
          if (version) version.value = String(row.version);
        });
      }
      feedback.textContent = 'Record selected. Review the target action and version before signing.';
    });
    return choose;
  }
  root.querySelectorAll<HTMLFormElement>('[data-product-command]').forEach((form) =>
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (pending) return;
      const context = scope();
      if (!context) {
        feedback.textContent = 'Select a matching authorized project first.';
        return;
      }
      const resource = active(),
        values = new FormData(form),
        command = form.dataset.productCommand;
      const string = (name: string) => String(values.get(name) ?? '');
      const id = (name: string) => opaqueId(string(name));
      const number = (name: string) => integer(Number(string(name)));
      const json = (name: string) => {
        try {
          const value: unknown = JSON.parse(string(name));
          if (!Array.isArray(value) || !value.length) throw new Error();
          return value;
        } catch {
          throw new Error(`Enter a nonempty valid JSON array for ${name}.`);
        }
      };
      clearFormError(form);
      void (async () => {
        pending = true;
        buttons();
        feedback.dataset.error = 'false';
        feedback.textContent = 'Signing request locally…';
        try {
          if (kind === 'appforge' && (command === 'draft' || command === 'forge-release') && draftState !== 'ready')
            throw new Error('Refresh and load the current draft before saving or publishing.');
          let path = `/api/v2/${definition.path}`,
            action = `${definition.action}.create`,
            payload: Row =
              command === 'create'
                ? {
                    expected_version: context.project!.version,
                    project_id: context.project!.id,
                    name: label(string('name')),
                  }
                : {};
          if (command !== 'create') {
            if (!resource) throw new Error('Select a resource first.');
            const resourceId = opaqueId(resource.id);
            path += `/${resourceId}`;
            payload = { expected_version: resource.version };
            switch (command) {
              case 'site-binding':
                if (!mainChannel) throw new Error('Activate a verified main channel before binding.');
                path += '/bindings';
                action = 'sites.bindings.create';
                payload = {
                  expected_version: integer(mainChannel.version),
                  fqdn: `${string('subdomain').trim().toLowerCase()}.permahub.click`,
                };
                break;
              case 'git-configure':
                path += '/git/configure';
                action = 'bucket.git.configure';
                payload = {
                  ...payload,
                  visibility: string('visibility'),
                  default_branch: string('default_branch'),
                };
                break;
              case 'generation':
                path += '/generations';
                action = `${kind}.generations.create`;
                payload = {
                  ...payload,
                  network: 'irys-devnet',
                  contents: json('contents'),
                  ...(string('predecessor_id') ? { predecessor_id: id('predecessor_id') } : {}),
                };
                break;
              case 'verify-generation':
                path = `/api/v2/generations/${id('generation_id')}/verify`;
                action = 'generations.verify';
                payload.expected_version = number('expected_version');
                break;
              case 'renew':
                path += '/renew';
                action = `${kind}.renew`;
                break;
              case 'activate-bucket':
                path += '/activate';
                action = 'bucket.activate';
                payload = { expected_version: number('expected_version'), generation_id: id('generation_id') };
                break;
              case 'site-release':
                path += '/releases';
                action = 'sites.releases.create';
                payload = { ...payload, label: label(string('label')), generation_id: id('generation_id') };
                break;
              case 'site-activate': {
                const intent = string('intent') === 'rollback' ? 'rollback' : 'activate';
                path += `/${intent}`;
                action = `sites.${intent}`;
                payload = {
                  expected_version: number('expected_version'),
                  release_id: id('release_id'),
                  branch: string('branch'),
                };
                break;
              }
              case 'service-release':
                path += '/releases';
                action = 'services.releases.create';
                payload = {
                  ...payload,
                  label: label(string('label')),
                  image: string('image'),
                  spec: {
                    cpu_millis: number('cpu_millis'),
                    memory_mib: number('memory_mib'),
                    ephemeral_disk_mib: number('ephemeral_disk_mib'),
                    replicas: number('replicas'),
                    port: number('port'),
                    platform: string('platform'),
                  },
                };
                break;
              case 'preview': {
                const intent = string('intent') === 'preview' ? 'preview' : 'workloads';
                path += `/${intent}`;
                action = intent === 'preview' ? 'services.preview' : 'workloads.create';
                const expires = Math.floor(new Date(`${string('expires_at')}Z`).getTime() / 1000);
                if (!Number.isSafeInteger(expires) || expires <= Date.now() / 1000)
                  throw new Error('Choose a future UTC expiry.');
                payload = { ...payload, release_id: id('release_id'), network: 'akash-sandbox', expires_at: expires };
                break;
              }
              case 'stop':
                path = `/api/v2/workloads/${id('workload_id')}/stop`;
                action = 'workloads.stop';
                payload = { expected_version: number('expected_version'), reason: 'user' };
                break;
              case 'workload-change': {
                const intent = string('intent') === 'renew' ? 'renew' : 'update';
                const expires = Math.floor(new Date(`${string('expires_at')}Z`).getTime() / 1000);
                if (!Number.isSafeInteger(expires) || expires <= Date.now() / 1000)
                  throw new Error('Choose a future UTC expiry.');
                path = `/api/v2/workloads/${id('workload_id')}/${intent}`;
                action = `workloads.${intent}`;
                payload = {
                  expected_version: number('expected_version'),
                  release_id: id('release_id'),
                  network: 'akash-sandbox',
                  expires_at: expires,
                };
                break;
              }
              case 'draft':
                path += '/drafts';
                action = 'appforge.drafts.save';
                payload = {
                  expected_version: number('expected_version'),
                  metadata: {
                    name: label(string('name')),
                    ...(string('description') ? { description: string('description') } : {}),
                    ...(string('homepage') ? { homepage: string('homepage') } : {}),
                  },
                  manifest: { schema_version: 1, artifacts: readReferences(form) },
                };
                break;
              case 'forge-release':
                path += '/releases';
                action = 'appforge.releases.create';
                payload = { ...payload, label: label(string('label')), draft_version: number('draft_version') };
                break;
              case 'forge-verify': {
                const intent = string('intent') === 'backup' ? 'backup' : 'verify';
                path = `/api/v2/appforge/releases/${id('release_id')}/${intent}`;
                action = intent === 'backup' ? 'appforge.backup' : 'appforge.releases.verify';
                payload = { expected_version: 1 };
                break;
              }
              case 'forge-preview': {
                const spec: unknown = JSON.parse(string('spec'));
                if (!record(spec)) throw new Error('Enter a runtime specification object.');
                const expires = Math.floor(new Date(`${string('expires_at')}Z`).getTime() / 1000);
                if (!Number.isSafeInteger(expires) || expires <= Date.now() / 1000)
                  throw new Error('Choose a future UTC expiry.');
                path = `/api/v2/appforge/releases/${id('release_id')}/deploy-preview`;
                action = 'appforge.preview.deploy';
                payload = {
                  expected_version: number('expected_version'),
                  artifact_path: string('artifact_path'),
                  service_id: id('service_id'),
                  spec,
                  network: 'akash-sandbox',
                  expires_at: expires,
                };
                break;
              }
              default:
                throw new Error('Unsupported product command');
            }
          }
          const result = await workspaceCommand(path, action, payload, context.client);
          if (context.generation !== getWorkspaceScope()?.generation) return;
          const text = `${result.status === 'succeeded' ? 'Metadata command completed' : 'Request accepted'} · Operation ${result.operation_id} · Resource ${result.resource_id} · v${result.resource_version}. Provider confirmation, referenced-byte verification and runtime readiness are separate evidence.`;
          if (command === 'create') await refreshWorkspaceProjects();
          else await load();
          feedback.textContent = text;
          window.dispatchEvent(new CustomEvent('permahub:resources-changed'));
        } catch (error) {
          if (context.generation === getWorkspaceScope()?.generation) {
            feedback.textContent = reason(error);
            feedback.dataset.error = 'true';
            formError(form, error);
          }
        } finally {
          pending = false;
          buttons();
        }
      })();
    }),
  );
  picker.addEventListener('change', () => {
    const context = scope();
    if (context) {
      const url = new URL(location.href);
      url.searchParams.set('workspace', String(context.workspace.id));
      url.searchParams.set('project', String(context.project!.id));
      if (picker.value) url.searchParams.set('resource', picker.value);
      else url.searchParams.delete('resource');
      window.history.replaceState(null, '', url.pathname + url.search);
    }
    root.querySelectorAll<HTMLFormElement>('[data-product-command]').forEach((form) => {
      if (form.dataset.productCommand !== 'create') {
        // Hydration replaces AppForge draft fields only after a complete valid read.
        if (form.dataset.productCommand !== 'draft') form.reset();
        clearFormError(form);
      }
    });
    read.abort();
    read = new AbortController();
    if (context)
      void history(context, ++turn).catch((error) => {
        feedback.textContent = reason(error);
      });
  });
  find('[data-product-refresh]').addEventListener('click', () => void load());
  window.addEventListener('permahub:destination', () => {
    const route = kind === 'bucket' ? 'buckets' : kind;
    if (location.pathname.replace(/\/$/, '') === `/${route}` && scope()) void load();
  });
  controllers.push(load);
  buttons();
}
window.addEventListener('permahub:workspace', () => {
  for (const load of controllers) void load();
});

// The dashboard can restore the account before this lazy chunk finishes loading.
if (getWorkspaceScope()) for (const load of controllers) void load();
