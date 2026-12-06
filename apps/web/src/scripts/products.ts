import { opaqueId, integer, label } from '@permahub/shared/contracts/v2';
import { getWorkspaceScope, refreshWorkspaceProjects, workspaceCommand, type WorkspaceScope } from './workspace';
import { record, V2Error, type Row } from './v2-api';

// Exact public interface: packages/worker/src/modules/products/API.md. No
// provider protocol, credential material or inferred v1 write adapter lives here.
const definitions = {
  bucket: { project: 'bucket', path: 'bucket', action: 'bucket', queries: ['bucket/repos', 'generations'] },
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
    make('strong', `Akash Sandbox Monitor · ${active} running · ${ready} ready · ${unknown} reconciling/unknown`),
    make(
      'p',
      'Bounded testnet policy: 5 AKT (5,000,000 uAKT) monthly escrow cap · max 7-day preview TTL · Mainnet blocked.',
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
  if (endpointUrl) {
    const link = make('a', `Preview endpoint: ${endpointUrl}`);
    link.href = endpointUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    details.append(link);
  }
}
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
    pending = false;
  const scope = () => {
    const current = getWorkspaceScope();
    return current?.project?.kind === definition.project ? current : null;
  };
  const active = () => resources.find((row) => row.id === picker.value);
  function buttons(): void {
    root.querySelectorAll<HTMLButtonElement>('button[type="submit"]').forEach((button) => {
      button.disabled =
        pending || !scope() || (button.closest('form')?.dataset.productCommand !== 'create' && !active());
    });
  }
  function clear(): void {
    mainChannel = undefined;
    read.abort();
    read = new AbortController();
    turn++;
    resources = [];
    picker.replaceChildren();
    find('[data-product-details]').hidden = true;
    find('[data-product-records]').replaceChildren();
    feedback.textContent = '';
    find('[data-resource-evidence]').replaceChildren();
    buttons();
  }
  async function load(): Promise<void> {
    const previous = picker.value;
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
      find('[data-product-details]').hidden = !rows.length;
      if (!rows.length) feedback.textContent = 'No resources in this project. Create one to start managing metadata.';
      else await history(context, revision);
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
  async function history(context: WorkspaceScope, revision: number): Promise<void> {
    mainChannel = undefined;
    const resource = active();
    if (!resource) return;
    const resourceId = resource.id,
      target = find('[data-product-records]');
    target.replaceChildren();
    find('[data-resource-evidence]').replaceChildren(
      make('p', `${resource.name} · Resource ${resource.id} · v${resource.version}`),
    );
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
    if (revision !== turn || context.generation !== getWorkspaceScope()?.generation || resourceId !== active()?.id)
      return;
    results.forEach((result, index) => {
      const section = make('section', '', 'section-block');
      section.append(make('h3', definition.queries[index]!));
      if (result.status === 'rejected') section.append(make('p', `History unavailable: ${reason(result.reason)}`));
      else {
        const { page } = result.value;
        if (result.value.query === 'sites/channels') {
          mainChannel = page.items.find((row) => row.branch === 'main');
          const status = root.querySelector('[data-binding-state]');
          if (status)
            status.textContent = mainChannel
              ? `Main channel v${mainChannel.version} · ${mainChannel.fqdn || 'No assigned hostname'} · ${mainChannel.route_state}`
              : 'Activate a verified release on main before binding a hostname.';
        }
        section.append(make('p', `Observed ${new Date(page.observed_at * 1000).toLocaleString()}`, 'muted'));
        if (!page.items.length) section.append(make('p', 'No records returned. No external success is inferred.'));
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
        for (const row of page.items.filter(visible)) {
          const details = make('details', '', 'record-row');
          details.append(
            make(
              'summary',
              `${display(row.id ?? row.app_id ?? row.branch)} · ${display(row.state ?? row.desired_state ?? row.label ?? row.version)}`,
            ),
          );
          const list = make('dl');
          for (const [name, value] of Object.entries(row)) {
            list.append(make('dt', name), make('dd', display(value)));
          }
          if (result.value.query === 'workloads') renderWorkloadStatus(details, row);
          details.append(list);
          const choose = recordSelection(result.value.query, row);
          if (choose) details.append(choose);
          section.append(details);
        }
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
                const details = make('details', '', 'record-row');
                details.append(
                  make('summary', display(row.id ?? row.app_id ?? row.branch)),
                  make('pre', JSON.stringify(row, null, 2)),
                );
                const choose = recordSelection(result.value.query, row);
                if (choose) details.append(choose);
                section.insertBefore(details, more);
              }
              if (next.next_cursor) cursor = next.next_cursor;
              else more.remove();
            } catch (error) {
              if (!read.signal.aborted) feedback.textContent = reason(error);
            } finally {
              more.disabled = false;
            }
          });
          section.append(more);
        }
      }
      target.append(section);
    });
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
      void (async () => {
        pending = true;
        buttons();
        feedback.dataset.error = 'false';
        feedback.textContent = 'Signing request locally…';
        try {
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
              case 'repository':
                path += '/repos';
                action = 'bucket.repos.create';
                payload = {
                  ...payload,
                  name: string('name'),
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
                  manifest: { schema_version: 1, artifacts: json('artifacts') },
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
        } catch (error) {
          if (context.generation === getWorkspaceScope()?.generation) {
            feedback.textContent = reason(error);
            feedback.dataset.error = 'true';
          }
        } finally {
          pending = false;
          buttons();
        }
      })();
    }),
  );
  picker.addEventListener('change', () => {
    read.abort();
    read = new AbortController();
    const context = scope();
    if (context)
      void history(context, ++turn).catch((error) => {
        feedback.textContent = reason(error);
      });
  });
  find('[data-product-refresh]').addEventListener('click', () => void load());
  controllers.push(load);
  buttons();
}
window.addEventListener('permahub:workspace', () => {
  for (const load of controllers) void load();
});
