import type { DeviceSigningKey, SigningKey } from './browser-signing';
import {
  claimAccountPayload,
  createProjectPayload,
  createWorkspacePayload,
  environment,
  slug,
  type CommandResult,
} from '@permahub/shared/contracts/v2';
import { V2Client, V2Error, record, type Row, type Page } from './v2-api';
import { pollOperation } from './operation-polling';
import { destinationFromPath } from './navigation';
import { formError, clearFormError, errorText as formErrorText } from './ui';

const node = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => node<HTMLInputElement>(id);
const select = (id: string) => node<HTMLSelectElement>(id);
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => {
  const item = document.createElement(tag);
  item.textContent = text;
  item.className = className;
  return item;
};
const time = (value: unknown) => (typeof value === 'number' ? new Date(value * 1000).toLocaleString() : 'Not observed');
const show = (value: unknown) => (value === null || value === undefined ? 'Unknown' : String(value));

export function formatMeterValue(meter: unknown, raw: unknown): string {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return show(raw);
  const name = String(meter ?? '');
  if (name.includes('bytes')) {
    if (raw >= 1024 ** 3) return `${(raw / 1024 ** 3).toFixed(2)} GiB (${raw} B)`;
    if (raw >= 1024 ** 2) return `${(raw / 1024 ** 2).toFixed(2)} MiB (${raw} B)`;
    if (raw >= 1024) return `${(raw / 1024).toFixed(1)} KiB (${raw} B)`;
    return `${raw} B`;
  }
  if (name.endsWith('_ms')) return `${(raw / 60_000).toFixed(1)} min (${raw} ms)`;
  if (name.endsWith('_uakt')) return `${(raw / 1_000_000).toFixed(3)} AKT (${raw} uAKT)`;
  return String(raw);
}

function hasStorageTotals(value: unknown): value is Row {
  return (
    record(value) &&
    [value.verified_bytes, value.preparing_bytes, value.attributed_bytes].every(
      (n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0,
    ) &&
    Number(value.verified_bytes) + Number(value.preparing_bytes) === value.attributed_bytes
  );
}
export function accountStorage(value: unknown) {
  if (
    !hasStorageTotals(value) ||
    !currentAccount ||
    value.account_id !== currentAccount.id ||
    value.unit !== 'bytes' ||
    value.basis !== 'registered-content' ||
    !Array.isArray(value.workspaces)
  )
    return null;
  return {
    attributed_bytes: value.attributed_bytes,
    verified_bytes: value.verified_bytes,
    preparing_bytes: value.preparing_bytes,
    workspaces: value.workspaces.filter(hasStorageTotals),
  };
}
function renderEntitlementsCard(target: HTMLElement, ent: Row): void {
  const card = el('section', '', 'record-row');
  card.append(el('h3', `Plan Quotas · ${show(ent.policy_version)}`));
  const limits = [
    `Storage: ${formatMeterValue('bytes', ent.storage_bytes_limit)} / account`,
    `Egress: ${formatMeterValue('bytes', ent.egress_monthly_bytes_limit)} / month`,
    `Builds: ${show(ent.build_minutes_monthly_limit)} min / month (max ${show(ent.build_max_time_minutes)} min/build, ${show(ent.build_concurrency_limit)} concurrent)`,
    `Previews: ${show(ent.preview_concurrency_limit)} concurrent · ${show(ent.preview_lifetime_days)}d TTL · ${show(ent.preview_escrow_monthly_limit)} / month`,
    `Resources: ${show(ent.workspace_count_limit)} workspaces · ${show(ent.project_count_limit)} projects · ${show(ent.repository_count_limit)} repos · ${show(ent.writes_daily_limit)} writes/day`,
  ];
  const list = el('ul');
  for (const text of limits) list.append(el('li', text));
  card.append(list);
  target.append(card);
}

export interface WorkspaceScope {
  client: V2Client;
  workspace: Row;
  project: Row | undefined;
  signal: AbortSignal;
  generation: number;
}
let key: SigningKey | null = null,
  client: V2Client | null = null,
  connected = false;
let currentAccount: Row | null = null,
  currentRecovery: Row | null = null;
let claimingClient: V2Client | null = null;
export let projectListState: 'loading' | 'failed' | 'ready' = 'ready';
let workspaces: Row[] = [],
  projects: Row[] = [],
  scopeRead = new AbortController(),
  generation = 0;
const cursors: Record<string, string | null> = {};
const listReads = new Map<string, AbortController>();
let pending = false;
let workspaceHandleOwner = false;
// Project changes invalidate project reads, but the owner check belongs to the workspace.
let handleRead = new AbortController();
const commands = new Map<string, { fingerprint: string; key: string }>();
let operationRead = new AbortController();
select('account-environment').value = environment(import.meta.env.PUBLIC_PERMAHUB_ENV || 'sandbox');

function feedback(text: string, error = false): void {
  const target = node('account-feedback');
  target.textContent = text;
  target.dataset.error = String(error);
}
function errorText(error: unknown): string {
  if (error instanceof V2Error)
    return `${error.code}: ${error.message}${error.requestId ? ` · Request ${error.requestId}` : ''}${error.operationId ? ` · Operation ${error.operationId}` : ''}`;
  return formErrorText(error);
}
async function run(work: () => Promise<void>, form?: HTMLFormElement): Promise<void> {
  if (pending) return;
  pending = true;
  if (form) clearFormError(form);
  updateButtons();
  try {
    await work();
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) {
      feedback(errorText(error), true);
      if (form) formError(form, error);
      else if (!connected && node<HTMLDialogElement>('account-dialog').open) {
        formError(node<HTMLFormElement>('connect-form'), error);
        node<HTMLDetailsElement>('claim-details').open = true;
      }
    }
  } finally {
    pending = false;
    updateButtons();
  }
}
function updateButtons(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-key-required]').forEach((button) => {
    button.disabled = !key || pending;
  });
  node('connected-workspace')
    .querySelectorAll<HTMLButtonElement>('button')
    .forEach((button) => {
      button.disabled = pending || (button.closest('#workspace-handle-form') !== null && !workspaceHandleOwner);
    });
}
function renderHandles(): void {
  input('account-handle').value = typeof currentAccount?.handle === 'string' ? currentAccount.handle : '';
  node('account-handle-state').textContent = currentAccount?.handle
    ? `Current account handle: ${currentAccount.handle}`
    : 'Account handle unavailable. Refresh the connection to try again.';
  node<HTMLFormElement>('account-handle-form').hidden = typeof currentAccount?.handle_version !== 'number';
  const workspace = workspaces.find((row) => row.id === select('workspace-select').value);
  workspaceHandleOwner = false;
  input('workspace-handle').value = typeof workspace?.handle === 'string' ? workspace.handle : '';
  node('workspace-handle-form').hidden = true;
  node('workspace-handle-state').textContent = workspace
    ? `Current workspace handle: ${workspace.handle ?? 'Unavailable'}. Checking owner permission…`
    : 'Select a workspace to view its handle.';
  node('account-handle-feedback').textContent = '';
  node('workspace-handle-feedback').textContent = '';
}
async function loadWorkspaceHandlePermission(workspace: Row, signal: AbortSignal): Promise<void> {
  const caller = client;
  if (!caller) return;
  try {
    const permission = await caller.request(
      '/api/v2/access/query',
      'access.query',
      {
        scope: 'workspace',
        resource_id: workspace.id,
      },
      signal,
    );
    if (caller !== client || signal.aborted || select('workspace-select').value !== workspace.id) return;
    workspaceHandleOwner =
      record(permission) && permission.role === 'owner' && typeof workspace.handle_version === 'number';
    node('workspace-handle-form').hidden = !workspaceHandleOwner;
    node('workspace-handle-state').textContent =
      `Current workspace handle: ${workspace.handle ?? 'Unavailable'}. ${workspaceHandleOwner ? 'You can change this handle as the workspace owner.' : 'Only the workspace owner can change this handle.'}`;
    updateButtons();
  } catch (error) {
    if (caller === client && !signal.aborted && select('workspace-select').value === workspace.id)
      node('workspace-handle-state').textContent =
        `Current workspace handle: ${workspace.handle ?? 'Unavailable'}. Owner permission could not be checked. Refresh workspace to retry. ${errorText(error)}`;
  }
}
function invalidate(): void {
  scopeRead.abort();
  scopeRead = new AbortController();
  generation++;
  for (const controller of listReads.values()) controller.abort();
  listReads.clear();
  for (const name of ['usage', 'activity', 'operations']) {
    node(`${name}-records`).replaceChildren(el('p', 'Connect or refresh to load authorized account records.'));
    node(`${name}-more`).hidden = true;
    cursors[name] = null;
  }
  node('operation-detail').hidden = true;
  document.querySelectorAll<HTMLInputElement>('input[type="password"], input[data-secret]').forEach((field) => {
    field.value = '';
  });
  window.dispatchEvent(new CustomEvent('permahub:workspace', { detail: getWorkspaceScope() }));
}
export function getAccountClient(): V2Client | null {
  return connected ? client : null;
}
export function getAccountId(): string | null {
  return currentAccount ? String(currentAccount.id) : null;
}
export async function connectDeviceIdentity(
  device: DeviceSigningKey,
  assignment: { account_id: string; key_id: string; environment: string },
): Promise<void> {
  setWorkspaceKey(device);
  input('account-id').value = assignment.account_id;
  input('account-key-id').value = assignment.key_id;
  select('account-environment').value = environment(assignment.environment);
  await connect(newClient());
  window.dispatchEvent(new CustomEvent('permahub:account-identity', { detail: { public_key: device.public_key } }));
}
export function clearAccountIdentity(): void {
  setWorkspaceKey(null);
  window.dispatchEvent(new CustomEvent('permahub:account-identity', { detail: null }));
}
export function connectedKeyLabel(): string {
  return key && 'kind' in key ? 'Saved browser key' : 'CLI key in page memory';
}
export function getWorkspaceScope(): WorkspaceScope | null {
  const workspace = workspaces.find((item) => item.id === select('workspace-select').value);
  return client && connected && workspace
    ? {
        client,
        workspace,
        project: projects.find((item) => item.id === select('project-select').value),
        signal: scopeRead.signal,
        generation,
      }
    : null;
}
export function getWorkspaceProjects(): readonly Row[] {
  return projects;
}
export function selectWorkspaceProject(id: string): boolean {
  if (id && !projects.some((project) => project.id === id)) return false;
  if (select('project-select').value !== id) {
    select('project-select').value = id;
    invalidate();
  }
  return true;
}
/** Restore public routing IDs only after the signing account has been authorized. */
export async function selectWorkspaceContext(workspaceId: string, projectId: string): Promise<boolean> {
  if (!connected || !workspaces.some((workspace) => workspace.id === workspaceId)) return false;
  if (select('workspace-select').value !== workspaceId) {
    select('workspace-select').value = workspaceId;
    await loadProjects(projectId);
  }
  return selectWorkspaceProject(projectId);
}
function disconnect(): void {
  handleRead.abort();
  client?.dispose();
  claimingClient?.dispose();
  claimingClient = null;
  client = null;
  connected = false;
  currentAccount = null;
  currentRecovery = null;
  workspaces = [];
  projects = [];
  commands.clear();
  select('workspace-select').replaceChildren();
  select('project-select').replaceChildren();
  node('connected-workspace').hidden = true;
  node('account-state').textContent = 'Sign in with your account, or load an existing identity file.';
  node('connect-form').hidden = false;
  clearFormError(node<HTMLFormElement>('connect-form'));
  node('claim-details').hidden = false;
  node('workspace-projects').replaceChildren(el('p', 'Connect your account to load authorized project metadata.'));
  node('workspace-context').textContent = 'No signed workspace';
  renderRecovery();
  invalidate();
  updateButtons();
}
function renderRecovery(): void {
  const state = node('recovery-state'),
    form = node('recovery-configure-form'),
    cancelBtn = node('recovery-cancel-btn');
  if (!connected || !currentAccount) {
    state.textContent = 'Connect your account to inspect recovery policy.';
    form.hidden = true;
    cancelBtn.hidden = true;
    return;
  }
  const policy = record(currentRecovery?.policy) ? currentRecovery.policy : null;
  const pendingReq = record(currentRecovery?.pending_request) ? currentRecovery.pending_request : null;
  input('recovery-expected-version').value = String(currentAccount.auth_version ?? 1);
  if (!policy) {
    state.textContent =
      'No recovery key enrolled. Enroll an independent Ed25519 public key to enable 14-day timelock recovery.';
    form.hidden = false;
    cancelBtn.hidden = true;
    return;
  }
  form.hidden = true;
  if (pendingReq) {
    const review = pendingReq.admin_review_required
      ? pendingReq.admin_reviewed_at
        ? ' · Admin approved'
        : ' · Admin review required'
      : '';
    state.textContent = `Recovery pending (${show(pendingReq.id)}) · Matures ${show(pendingReq.expires_at)}${review}.`;
    cancelBtn.hidden = false;
  } else {
    state.textContent = `Recovery key enrolled (${String(policy.recovery_public_key).slice(0, 12)}…) · No pending recovery request.`;
    cancelBtn.hidden = true;
  }
}
export function setWorkspaceKey(value: SigningKey | null): void {
  disconnect();
  key = value;
  if (key) {
    input('account-id').value = `acct_${key.public_key}`;
    input('account-key-id').value = `key_${key.public_key}`;
  } else {
    input('account-id').value = '';
    input('account-key-id').value = '';
  }
  updateButtons();
}
function newClient(claim = false): V2Client {
  if (!key) throw new Error('Load your identity key first.');
  return new V2Client({
    key,
    accountId: claim ? `acct_${key.public_key}` : input('account-id').value.trim(),
    keyId: claim ? `key_${key.public_key}` : input('account-key-id').value.trim(),
    environment: environment(select('account-environment').value),
  });
}
async function connect(candidate: V2Client): Promise<void> {
  disconnect();
  client = candidate;
  const turn = generation;
  const identity = await candidate.request('/api/v2/identity/query', 'identity.query', {});
  if (client !== candidate || turn !== generation) return;
  if (
    !record(identity) ||
    !record(identity.account) ||
    typeof identity.account.id !== 'string' ||
    !Array.isArray(identity.keys)
  )
    throw new Error('Unsupported identity response');
  connected = true;
  currentAccount = identity.account;
  currentRecovery = record(identity.recovery) ? identity.recovery : null;
  renderRecovery();
  node('connected-workspace').hidden = false;
  node('connect-form').hidden = true;
  node('claim-details').hidden = true;
  node('account-state').textContent =
    `Connected ${identity.account.id} · ${show(identity.account.status)} · authorization version ${show(identity.account.auth_version)}. Workspace roles are checked for each action.`;
  await loadWorkspaces();
  feedback('Account connected with a signed identity query.');
}
async function allPages(kind: string, payload: Row): Promise<Row[]> {
  if (!client) throw new Error('Connect your account first.');
  const caller = client,
    signal = scopeRead.signal,
    items: Row[] = [];
  let cursor: string | null = null;
  do {
    const page = await caller.query(kind, { ...payload, limit: 100, ...(cursor ? { cursor } : {}) }, signal);
    items.push(...page.items);
    cursor = page.next_cursor;
    if (items.length > 10_000) throw new Error('Too many records to select here. Use a narrower API query.');
  } while (cursor);
  return items;
}
function option(target: HTMLSelectElement, value: string, label: string): void {
  const item = el('option', label);
  item.value = value;
  target.append(item);
}
async function loadWorkspaces(preferred?: string): Promise<void> {
  const turn = generation,
    previous = preferred ?? select('workspace-select').value,
    previousProject = select('project-select').value;
  const rows = await allPages('workspaces', {});
  if (turn !== generation) return;
  if (
    !rows.every((row) => typeof row.id === 'string' && typeof row.name === 'string' && typeof row.version === 'number')
  )
    throw new Error('Unsupported workspace metadata');
  workspaces = rows;
  const picker = select('workspace-select');
  picker.replaceChildren();
  for (const row of rows) option(picker, String(row.id), `${row.name} · v${row.version}`);
  if (rows.some((row) => row.id === previous)) picker.value = previous;
  await loadProjects(previousProject);
}
export async function refreshWorkspaceProjects(): Promise<void> {
  await loadWorkspaces();
}
async function loadProjects(preferred?: string): Promise<void> {
  projectListState = 'loading';
  projects = [];
  select('project-select').replaceChildren();
  node('workspace-projects').replaceChildren(el('p', 'Loading projects…'));
  invalidate();
  if (destinationFromPath(location.pathname) === 'usage')
    void loadList('usage').catch((error) => feedback(errorText(error), true));
  const workspace = workspaces.find((row) => row.id === select('workspace-select').value),
    turn = generation;
  node('workspace-context').textContent = workspace ? String(workspace.name) : 'No workspace selected';
  handleRead.abort();
  handleRead = new AbortController();
  renderHandles();
  if (workspace) void loadWorkspaceHandlePermission(workspace, handleRead.signal);
  if (!workspace) {
    node('workspace-projects').replaceChildren(el('p', 'Create a workspace to organize your projects.'));
    return;
  }
  let rows: Row[];
  try {
    rows = await allPages('projects', { workspace_id: workspace.id });
    if (turn !== generation) return;
    if (
      !rows.every(
        (row) =>
          typeof row.id === 'string' &&
          typeof row.slug === 'string' &&
          typeof row.kind === 'string' &&
          typeof row.version === 'number' &&
          (row.workspace_id === undefined || row.workspace_id === workspace.id),
      )
    )
      throw new Error('Unsupported project metadata');
  } catch (error) {
    if (turn !== generation) return;
    projectListState = 'failed';
    node('workspace-projects').replaceChildren(el('p', 'Projects unavailable. Refresh your workspace to try again.'));
    window.dispatchEvent(new CustomEvent('permahub:workspace', { detail: getWorkspaceScope() }));
    throw error;
  }
  projectListState = 'ready';
  projects = rows;
  const picker = select('project-select');
  option(picker, '', 'Choose a project');
  const list = node('workspace-projects');
  list.replaceChildren();
  if (!rows.length)
    list.append(
      el('p', 'No projects in this workspace. Create a Bucket, Static Sites, Fullstack or AppForge project above.'),
    );
  for (const row of rows) {
    option(picker, String(row.id), `${row.slug} · ${row.kind}`);
    const item = el('section', '', 'row');
    item.append(
      el('strong', String(row.slug)),
      el('span', `${row.kind} · ${row.status} · v${row.version}`),
      el('code', String(row.id)),
    );
    list.append(item);
  }
  if (preferred && rows.some((row) => row.id === preferred)) picker.value = preferred;
  window.dispatchEvent(new CustomEvent('permahub:workspace', { detail: getWorkspaceScope() }));
}
// Preserve a command key after an ambiguous transport result. Re-submitting the
// unchanged intent signs a fresh nonce but cannot silently create a second effect.
export async function workspaceCommand(
  path: string,
  action: string,
  payload: Row,
  target = client,
): Promise<CommandResult> {
  if (!target) throw new Error('Connect your account first.');
  const fingerprint = JSON.stringify(payload),
    previous = commands.get(path);
  const command = previous?.fingerprint === fingerprint ? previous : { fingerprint, key: crypto.randomUUID() };
  commands.set(path, command);
  const result = await target.command(path, action, { ...payload, idempotency_key: command.key });
  commands.delete(path);
  if (result.status === 'accepted' || result.status === 'running')
    void inspectOperation(result.operation_id).catch((error) => {
      if (!operationRead.signal.aborted) feedback(errorText(error), true);
    });
  return result;
}
export function commandFeedback(result: CommandResult): void {
  feedback(
    `${result.status === 'succeeded' ? 'Metadata command completed' : 'Request accepted'} · Operation ${result.operation_id} · Resource ${result.resource_id} · v${result.resource_version}. External publication and runtime readiness require separate evidence.`,
  );
}

node('connect-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void run(() => connect(newClient()));
});
node('claim-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void run(async () => {
    if (!key) throw new Error('Load an identity key first.');
    const candidate = newClient(true),
      originalKey = key;
    claimingClient = candidate;
    const values = new FormData(event.target as HTMLFormElement);
    const parsed = claimAccountPayload({
      idempotency_key: 'validate',
      expected_version: 0,
      legacy_owner: `ed25519:${key.public_key}`,
      workspace_name: String(values.get('workspace_name')),
    });
    const { idempotency_key: _, ...payload } = parsed;
    const result = await workspaceCommand('/api/v2/accounts/claim', 'accounts.claim', payload, candidate);
    if (key !== originalKey) {
      candidate.dispose();
      return;
    }
    input('account-id').value = `acct_${key.public_key}`;
    input('account-key-id').value = `key_${key.public_key}`;
    claimingClient = null;
    await connect(candidate);
    commandFeedback(result);
  });
});
node('workspace-create-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void run(async () => {
    const caller = client,
      turn = generation,
      values = new FormData(event.target as HTMLFormElement);
    const parsed = createWorkspacePayload({
      idempotency_key: 'validate',
      expected_version: 0,
      name: String(values.get('name')),
    });
    const { idempotency_key: _, ...payload } = parsed;
    const result = await workspaceCommand('/api/v2/workspaces', 'workspaces.create', payload);
    if (caller !== client || turn !== generation) return;
    await loadWorkspaces(result.resource_id);
    commandFeedback(result);
  });
});
node('project-create-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget as HTMLFormElement;
  void run(async () => {
    const scope = getWorkspaceScope();
    if (!scope) throw new Error('Select a workspace first.');
    const values = new FormData(form);
    const parsed = createProjectPayload({
      idempotency_key: 'validate',
      expected_version: scope.workspace.version,
      workspace_id: scope.workspace.id,
      slug: String(values.get('slug')).trim(),
      kind: String(values.get('kind')),
    });
    const { idempotency_key: _, ...payload } = parsed;
    const result = await workspaceCommand('/api/v2/projects', 'projects.create', payload);
    if (scope.generation !== generation) return;
    await loadWorkspaces();
    select('project-select').value = result.resource_id;
    // Route restoration runs synchronously on workspace events, so publish the
    // new context in the URL before observers can restore the previous project.
    reflectProjectSelection();
    window.dispatchEvent(new CustomEvent('permahub:workspace', { detail: getWorkspaceScope() }));
    commandFeedback(result);
  }, form);
});
function reflectProjectSelection(): void {
  const scope = getWorkspaceScope();
  if (!scope) return;
  const url = new URL(location.href);
  url.searchParams.set('workspace', String(scope.workspace.id));
  if (scope.project && scope.project.workspace_id === scope.workspace.id)
    url.searchParams.set('project', String(scope.project.id));
  else url.searchParams.delete('project');
  url.searchParams.delete('resource');
  window.history.replaceState(null, '', url.pathname + url.search);
}
select('workspace-select').addEventListener('change', () => {
  reflectProjectSelection();
  void loadProjects().catch((error) => {
    if (!(error instanceof DOMException && error.name === 'AbortError')) feedback(errorText(error), true);
  });
});
select('project-select').addEventListener('change', () => {
  reflectProjectSelection();
  invalidate();
});
for (const kind of ['account', 'workspace'] as const) {
  node(`${kind}-handle-form`).addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    void run(async () => {
      const caller = client,
        scope = getWorkspaceScope(),
        turn = generation;
      if (!caller || !currentAccount) throw new Error('Connect your account first.');
      if (kind === 'workspace' && (!scope || !workspaceHandleOwner))
        throw new Error('Only the selected workspace owner can change its handle.');
      const source = kind === 'account' ? currentAccount : scope!.workspace;
      if (typeof source.handle_version !== 'number') throw new Error('Refresh the current handle before saving.');
      const handle = slug(String(new FormData(form).get('handle') ?? '').trim(), 'payload.handle');
      const result = await workspaceCommand(
        kind === 'account' ? '/api/v2/accounts/handle' : `/api/v2/workspaces/${source.id}/handle`,
        kind === 'account' ? 'accounts.handle.set' : 'workspaces.handle.set',
        { handle, expected_version: source.handle_version },
        caller,
      );
      if (caller !== client || turn !== generation) return;
      if (kind === 'account') {
        const identity = await caller.request('/api/v2/identity/query', 'identity.query', {});
        if (caller !== client || turn !== generation || !record(identity) || !record(identity.account)) return;
        currentAccount = identity.account;
      }
      await loadWorkspaces(String(scope?.workspace.id ?? ''));
      node(`${kind}-handle-feedback`).textContent =
        `Handle saved as ${handle}. Previous URLs still resolve. Operation ${result.operation_id}.`;
      feedback(`Handle saved as ${handle}.`);
    }, form);
  });
}
node('workspace-refresh').addEventListener('click', () => void run(() => loadWorkspaces()));
node('account-disconnect').addEventListener('click', disconnect);
for (const id of ['account-id', 'account-key-id', 'account-environment'])
  node(id).addEventListener('change', () => {
    if (client) disconnect();
  });

function renderTable(target: HTMLElement, page: Page, kind: string, append: boolean): void {
  if (!append) target.replaceChildren();
  if (kind === 'usage' && !append) {
    target.append(
      el(
        'p',
        page.policy_status === 'POLICY_UNCONFIGURED'
          ? 'Plan limits not configured. Affected chargeable operations remain blocked; reads and cleanup remain available.'
          : 'Policy records are shown as returned. Unapproved limits remain unconfigured.',
      ),
    );
    const storage = accountStorage(page.storage);
    const card = el('section', '', 'record-row');
    card.append(el('h3', 'Lifetime storage · account'));
    if (storage) {
      card.append(
        el('p', `Total counted toward quota: ${formatMeterValue('bytes', storage.attributed_bytes)}`),
        el(
          'p',
          `Verified: ${formatMeterValue('bytes', storage.verified_bytes)} · Preparing: ${formatMeterValue('bytes', storage.preparing_bytes)}`,
        ),
      );
    } else card.append(el('p', 'Storage totals unavailable. Refresh usage to try again.'));
    card.append(
      el(
        'p',
        'Every verified generation counts, including older versions and renewals. Switching the active version or limiting rollback history does not free quota. Preparing bytes also count until resolved.',
        'muted small',
      ),
    );
    target.append(card);
    const ent = (page as Page & { entitlements?: Row | null }).entitlements;
    if (ent && record(ent)) renderEntitlementsCard(target, ent);
  }
  if (!page.items.length && !append)
    target.append(
      el(
        'p',
        kind === 'usage'
          ? 'No usage meters observed. This does not mean zero usage.'
          : 'No records returned for this account.',
      ),
    );
  target.append(el('p', `Observed ${time(page.observed_at)}`, 'muted'));
  for (const row of page.items) {
    const section = el('section', '', 'record-row');
    if (kind === 'usage') {
      const used = typeof row.used === 'number' ? row.used : 0;
      const reserved = typeof row.reserved === 'number' ? row.reserved : 0;
      const limit =
        row.approved_at && typeof row.limit_amount === 'number' && row.limit_amount > 0 ? row.limit_amount : null;
      const total = used + reserved;
      const pct = limit ? Math.min(100, Math.round((total / limit) * 100)) : null;
      const badge = pct === null ? '' : pct >= 100 ? ' · LIMIT REACHED' : pct >= 80 ? ' · NEAR LIMIT' : '';

      section.append(el('h3', `${show(row.meter)} · ${show(row.credit_kind)}${badge}`));
      if (limit !== null && pct !== null) {
        const bar = el('progress');
        bar.max = limit;
        bar.value = Math.min(total, limit);
        bar.setAttribute('aria-label', `${show(row.meter)} usage ${pct}%`);
        section.append(bar);
      }
      section.append(
        el(
          'p',
          `Window ${show(row.window)} · Consumed ${formatMeterValue(row.meter, row.used)} · Reserved ${formatMeterValue(row.meter, row.reserved)} · Limit ${limit !== null ? `${formatMeterValue(row.meter, limit)} (${pct}%)` : 'Not configured'}`,
        ),
      );
      section.append(
        el(
          'small',
          `Policy ${show(row.policy_version)} · Approved ${time(row.approved_at)} · Amounts retain the server meter's units; provider gas and escrow are separate.`,
        ),
      );
    } else if (kind === 'activity') {
      section.append(
        el('strong', show(row.event_type)),
        el('p', `Actor ${show(row.actor)} · ${time(row.created_at)}`),
        el('code', `Resource ${show(row.resource_id)} · Operation ${show(row.operation_id)}`),
      );
    } else {
      section.append(
        el('strong', `${show(row.type)} · ${show(row.status)}`),
        el('p', `Created ${time(row.created_at)} · Deadline ${time(row.deadline_at)}`),
      );
      const inspect = el('button', `Inspect ${show(row.operation_id)}`, 'button quiet');
      inspect.addEventListener('click', () => void run(() => inspectOperation(String(row.operation_id))));
      section.append(inspect);
      if (row.error_code) section.append(el('p', String(row.error_code)));
    }
    target.append(section);
  }
}
async function loadList(kind: string, append = false): Promise<void> {
  if (!client || !connected) throw new Error('Connect your account to query private records.');
  listReads.get(kind)?.abort();
  const read = new AbortController();
  listReads.set(kind, read);
  const caller = client,
    turn = generation,
    target = node(`${kind}-records`);
  target.setAttribute('aria-busy', 'true');
  try {
    const page = await caller.query(
      kind,
      { limit: 50, ...(append && cursors[kind] ? { cursor: cursors[kind] } : {}) },
      read.signal,
    );
    if (turn !== generation || caller !== client || read.signal.aborted) return;
    cursors[kind] = page.next_cursor;
    renderTable(target, page, kind, append);
    node(`${kind}-more`).hidden = !page.next_cursor;
  } catch (error) {
    if (turn === generation && !read.signal.aborted) {
      if (!append) target.replaceChildren(el('p', `Records unavailable: ${errorText(error)}. Use Refresh to retry.`));
      throw error;
    }
  } finally {
    if (listReads.get(kind) === read) target.removeAttribute('aria-busy');
  }
}
async function inspectOperation(id: string): Promise<void> {
  if (!client) return;
  operationRead.abort();
  operationRead = new AbortController();
  const caller = client,
    signal = AbortSignal.any([operationRead.signal, scopeRead.signal]);
  await pollOperation(
    () => caller.query('operations', { operation_id: id, limit: 1 }, signal),
    (page) => renderOperation(id, page),
    signal,
  );
}
function renderOperation(id: string, page: { items: Row[]; steps?: Row[] }): void {
  const target = node('operation-detail');
  target.hidden = false;
  target.replaceChildren(el('h3', `Operation ${id}`));
  for (const row of page.items)
    target.append(el('p', `${show(row.type)} · ${show(row.status)} · Resource ${show(row.resource_id)}`));
  const steps = el('ol');
  for (const step of page.steps ?? []) {
    const item = el('li', `${show(step.step)} · ${show(step.state)} · ${time(step.updated_at)}`);
    steps.append(item);
  }
  target.append(steps);
  if (!steps.children.length)
    target.append(
      el('p', 'No external operation steps recorded. Metadata completion does not assert provider readiness.'),
    );
}
for (const kind of ['usage', 'activity', 'operations']) {
  node(`${kind}-refresh`).addEventListener('click', () => void run(() => loadList(kind)));
  node(`${kind}-more`).addEventListener('click', () => void run(() => loadList(kind, true)));
}
window.addEventListener('permahub:destination', (event) => {
  const destination = (event as CustomEvent<string>).detail;
  if (!connected) return;
  if (destination === 'usage') void run(() => loadList('usage'));
  if (destination === 'activity')
    void run(async () => {
      await loadList('activity');
      await loadList('operations');
    });
});
node('recovery-configure-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void run(async () => {
    if (!client || !currentAccount) throw new Error('Connect your account first.');
    const values = new FormData(event.target as HTMLFormElement);
    const recoveryKey = String(values.get('recovery_public_key') ?? '')
      .trim()
      .toLowerCase();
    const accountId = String(currentAccount.id);
    const result = await client.command(
      `/api/v2/accounts/${accountId}/recovery/configure`,
      'accounts.recovery.configure',
      {
        recovery_public_key: recoveryKey,
        expected_version: Number(currentAccount.auth_version),
      },
    );
    node('recovery-feedback').textContent = `Recovery key enrolled · Operation ${result.operation_id}.`;
    await connect(newClient());
  });
});

node('recovery-cancel-btn').addEventListener('click', () => {
  void run(async () => {
    if (!client || !currentAccount) throw new Error('Connect your account first.');
    const accountId = String(currentAccount.id);
    const result = await client.command(`/api/v2/accounts/${accountId}/recovery/cancel`, 'accounts.recovery.cancel', {
      expected_version: Number(currentAccount.auth_version),
    });
    node('recovery-feedback').textContent = `Pending recovery cancelled (vetoed) · Operation ${result.operation_id}.`;
    await connect(newClient());
  });
});

for (const kind of ['request', 'finalize'] as const) {
  node(`recovery-${kind}-btn`).addEventListener('click', () => {
    void run(async () => {
      if (!key) throw new Error('Load your enrolled recovery key first.');
      const accountId = input('account-id').value.trim();
      const expectedVersion = Number(input('recovery-expected-version').value);
      if (!accountId) throw new Error('Enter the target Account ID above.');
      const recoveryClient = new V2Client({
        key,
        accountId,
        keyId: `key_${key.public_key}`,
        environment: environment(select('account-environment').value),
      });
      try {
        const result = await recoveryClient.command(
          `/api/v2/accounts/${accountId}/recovery/${kind}`,
          `accounts.recovery.${kind}`,
          { expected_version: expectedVersion },
        );
        node('recovery-feedback').textContent =
          kind === 'request'
            ? `Recovery requested (14-day timelock started) · Operation ${result.operation_id}.`
            : `Recovery finalized · Owner key rotated · Operation ${result.operation_id}.`;
      } finally {
        recoveryClient.dispose();
      }
    });
  });
}
window.addEventListener('pagehide', () => {
  key = null;
  disconnect();
});
