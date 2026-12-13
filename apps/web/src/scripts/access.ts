import { REPOSITORY_INPUT_PATTERN } from '@permahub/shared';
import { getAccountClient, getAccountId, getWorkspaceScope, refreshWorkspaceProjects, workspaceCommand } from './workspace';
import { record, type Row, type V2Client } from './v2-api';
import { action, node, timestamp, errorText, formError, clearFormError, badge, cloneUrlBlock } from './ui';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const scopeSelect = byId<HTMLSelectElement>('access-scope');
const resourceSelect = byId<HTMLSelectElement>('access-resource');
let workspaces: Row[] = [], buckets: Row[] = [];
let access: Row | null = null;
let loading = new AbortController();
let pending = false;
const DAY = 86_400;
const roles = { viewer: 'Viewer', collaborator: 'Contributor', admin: 'Admin', owner: 'Owner' } as const;
const roleLabel = (role: unknown) => roles[role as keyof typeof roles] || String(role);
const rows = (value: unknown): Row[] => Array.isArray(value) && value.every(record) ? value : [];
function feedback(text: string, error = false): void {
  const target = byId('access-state'); target.textContent = text; target.dataset.error = String(error);
}
async function run(work: () => Promise<void>, form?: HTMLFormElement, button?: HTMLButtonElement): Promise<void> {
  if (pending) return;
  pending = true;
  if (form) clearFormError(form);
  const submit = button ?? form?.querySelector<HTMLButtonElement>('[type=submit]');
  if (submit) submit.disabled = true;
  try { await work(); }
  catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) {
      feedback(errorText(error), true); if (form) formError(form, error);
    }
  } finally { pending = false; if (submit?.isConnected) submit.disabled = false; }
}
function client(): V2Client {
  const current = getAccountClient(); if (!current) throw new Error('Sign in to manage sharing.'); return current;
}
async function all(kind: string, signal: AbortSignal): Promise<Row[]> {
  const current = client(), result: Row[] = []; let cursor: string | null = null;
  do {
    const page = await current.query(kind, { limit: 100, ...(cursor ? { cursor } : {}) }, signal);
    result.push(...page.items); cursor = page.next_cursor;
    if (result.length >= 10_000) throw new Error('Too many resources. Narrow your selection using the API.');
  } while (cursor);
  return result;
}
function choices(): void {
  const previous = resourceSelect.value;
  resourceSelect.replaceChildren();
  for (const row of scopeSelect.value === 'workspace' ? workspaces : buckets) {
    const option = node('option', String(row.name)); option.value = String(row.id); resourceSelect.append(option);
  }
  const preferred = scopeSelect.value === 'workspace' ? String(getWorkspaceScope()?.workspace.id ?? '') : '';
  if ([...resourceSelect.options].some(option => option.value === previous)) resourceSelect.value = previous;
  else if (preferred && [...resourceSelect.options].some(option => option.value === preferred)) resourceSelect.value = preferred;
}
async function refresh(): Promise<void> {
  loading.abort(); loading = new AbortController();
  const current = getAccountClient(), signal = loading.signal;
  access = null; byId('access-details').hidden = true;
  if (!current) {
    workspaces = []; buckets = []; choices();
    feedback('Sign in to see your permissions.');
    byId('personal-buckets').replaceChildren(node('p', 'Sign in to load personal buckets.'));
    byId('access-inbox').replaceChildren(node('p', 'Sign in to view invitations.'));
    byId('access-trash').replaceChildren();
    return;
  }
  feedback('Loading your resources and permissions…');
  const results = await Promise.all([all('workspaces', signal), all('bucket', signal)]);
  if (signal.aborted || current !== getAccountClient()) return;
  [workspaces, buckets] = results; choices(); renderPersonal();
  await loadAccess();
}
async function loadAccess(): Promise<void> {
  const id = resourceSelect.value, scope = scopeSelect.value;
  access = null; byId('access-details').hidden = true;
  if (!id) { feedback('No resources in this scope. Create a workspace or a personal bucket first.'); return; }
  const current = client();
  const value = await current.request('/api/v2/access/query', 'access.query', { scope, resource_id: id }, loading.signal);
  if (current !== getAccountClient() || resourceSelect.value !== id || scopeSelect.value !== scope) return;
  if (!record(value) || typeof value.version !== 'number' || !Array.isArray(value.members)) throw new Error('Unsupported permissions response.');
  access = value; renderAccess();
}
function memberAction(label: string, work: () => Promise<void>, allowed = true, reason = ''): HTMLButtonElement {
  const button = action(label, () => void run(work, undefined, button));
  button.disabled = !allowed;
  if (reason) { button.title = reason; button.setAttribute('aria-label', `${label}. ${reason}`); }
  return button;
}
function scopePayload(): Row {
  if (!access) throw new Error('Refresh the selected resource first.');
  return { scope: access.scope, resource_id: access.resource_id, expected_version: access.version };
}
async function mutate(path: string, command: string, payload: Row): Promise<void> {
  const current = client();
  await workspaceCommand(path, command, payload, current);
  if (current !== getAccountClient()) return;
  await loadAccess();
  feedback('Permissions updated.');
}
function renderAccess(): void {
  if (!access) return;
  const inherited = typeof access.inherited_from === 'string';
  const manager = !inherited && ['owner', 'admin'].includes(String(access.role));
  const owner = access.role === 'owner';
  byId('access-details').hidden = false;
  feedback(`Your role: ${roleLabel(access.role)}. ${inherited ? 'Permissions come from the workspace.' : 'Permissions are checked again when you submit an action.'}`);
  const inheritance = byId('access-inheritance'); inheritance.replaceChildren();
  if (inherited) inheritance.append(memberAction('Manage workspace permissions', async () => {
    const workspaceId = String(access!.inherited_from); scopeSelect.value = 'workspace'; choices(); resourceSelect.value = workspaceId; await loadAccess();
  }));
  const members = byId('access-members'); members.replaceChildren(node('h3', 'Members'));
  for (const member of rows(access.members)) {
    const section = node('section', '', 'record-row');
    section.append(node('strong', String(member.account_id)), badge(roleLabel(member.role)), node('p', `In this role since ${timestamp(member.role_since)}`, 'small muted'));
    const eligibleAt = typeof member.eligible_at === 'number' ? member.eligible_at : null;
    const eligible = (access.scope === 'bucket' && !inherited) || (eligibleAt !== null && eligibleAt <= Math.floor(Date.now() / 1000));
    if (eligibleAt !== null) section.append(node('p', eligible ? 'Eligible for the next role.' : `Next role unlocks ${timestamp(eligibleAt)}.`, 'small muted'));
    if (manager && member.role !== 'owner' && member.account_id !== getAccountId()) {
      const controls = node('div', '', 'actions');
      if (member.role === 'viewer') controls.append(memberAction('Make contributor', () => mutate('/api/v2/access/members/role', 'access.members.role', { ...scopePayload(), account_id: member.account_id, role: 'collaborator' }), eligible, eligible ? '' : 'Requires three continuous days as viewer'));
      if (member.role === 'collaborator' && access.scope === 'workspace') controls.append(memberAction(owner ? 'Make admin' : 'Nominate admin', () => mutate('/api/v2/access/members/role', 'access.members.role', { ...scopePayload(), account_id: member.account_id, role: 'admin' }), eligible, eligible ? '' : 'Requires seven continuous days as contributor'));
      if (member.role === 'collaborator' || member.role === 'admin' && owner) controls.append(memberAction('Set viewer', () => mutate('/api/v2/access/members/role', 'access.members.role', { ...scopePayload(), account_id: member.account_id, role: 'viewer' })));
      if (member.role === 'admin' && owner) controls.append(memberAction('Set contributor', () => mutate('/api/v2/access/members/role', 'access.members.role', { ...scopePayload(), account_id: member.account_id, role: 'collaborator' })));
      if (member.role !== 'admin' || owner) controls.append(memberAction('Remove member', () => mutate('/api/v2/access/members/remove', 'access.members.remove', { ...scopePayload(), account_id: member.account_id })));
      section.append(controls);
    }
    members.append(section);
  }
  byId('access-invite-form').hidden = !manager;
  const pendingList = byId('access-pending'); pendingList.replaceChildren();
  const invitations = rows(access.invitations);
  if (invitations.length) pendingList.append(node('h3', 'Pending invitations'));
  for (const invitation of invitations) pendingList.append(node('p', `${invitation.recipient_email || invitation.recipient_account_id} · ${roleLabel(invitation.role)} · Expires ${timestamp(invitation.expires_at)}`));
  for (const promotion of rows(access.pending_promotions)) {
    const section = node('section', '', 'record-row');
    section.append(node('h3', 'Admin nomination'), node('p', `${promotion.account_id} · Nominated by ${promotion.requested_by}`));
    if (owner) section.append(memberAction('Approve admin nomination', () => mutate(`/api/v2/access/promotions/${promotion.id}/approve`, 'access.promotions.approve', { expected_version: promotion.version })));
    else section.append(node('p', 'Waiting for the workspace owner to approve.', 'muted'));
    pendingList.append(section);
  }
  const transfer = byId<HTMLFormElement>('access-transfer-form');
  transfer.hidden = inherited || !owner || access.scope !== 'workspace';
  const target = transfer.elements.namedItem('account_id') as HTMLSelectElement; target.replaceChildren();
  for (const member of rows(access.members).filter(member => member.role === 'admin')) {
    const eligibleAt = Number(member.role_since) + 7 * DAY;
    const option = node('option', `${member.account_id}${eligibleAt > Date.now() / 1000 ? ` · Available ${timestamp(eligibleAt)}` : ''}`);
    option.value = String(member.account_id); option.disabled = eligibleAt > Date.now() / 1000; target.append(option);
  }
  transfer.querySelector<HTMLButtonElement>('[type=submit]')!.disabled = ![...target.options].some(option => !option.disabled);
  const deletionAllowed = access.scope === 'workspace' ? owner : owner || access.role === 'admin';
  byId('access-delete-form').hidden = !deletionAllowed;
  byId('access-delete-help').textContent = access.scope === 'workspace'
    ? 'Only you, as owner, can delete this workspace. You can restore it for 28 days. Its resources become unavailable until restored.'
    : owner ? 'You can restore this bucket for 24 hours. Owner bucket deletion is limited to one batch per hour (up to 20 buckets).' : 'Admins can delete one bucket per 25 hours. Only the workspace owner can restore it within 24 hours. Restoring does not reset the delete limit.';
  const batch = byId('access-batch-options'); batch.replaceChildren();
  if (access.scope === 'bucket' && owner) {
    batch.append(node('p', 'Optional: include other buckets you own in this batch.', 'muted small'));
    for (const bucket of buckets.filter(bucket => bucket.id !== access!.resource_id && (bucket.access_role || bucket.role) === 'owner')) {
      const label = node('label', '', 'check-label'); const checkbox = node('input'); checkbox.type = 'checkbox'; checkbox.name = 'bucket_id'; checkbox.value = String(bucket.id); label.append(checkbox, node('span', String(bucket.name))); batch.append(label);
    }
  }
}
async function inbox(): Promise<void> {
  const page = await client().query('access/invitations');
  const target = byId('access-inbox'); target.replaceChildren();
  if (!page.items.length) target.append(node('p', 'No pending invitations.', 'muted'));
  for (const invitation of page.items) {
    const section = node('section', '', 'record-row');
    section.append(node('strong', String(invitation.resource_name || invitation.resource_id)), node('p', `${roleLabel(invitation.role)} · Expires ${timestamp(invitation.expires_at)}`));
    section.append(memberAction('Accept invitation', async () => {
      await workspaceCommand(`/api/v2/access/invitations/${invitation.id}/accept`, 'access.invitations.accept', { expected_version: invitation.version }, client());
      await refreshWorkspaceProjects(); await inbox(); await refresh();
    })); target.append(section);
  }
}
async function trash(): Promise<void> {
  const page = await client().query('access/trash');
  const target = byId('access-trash'); target.replaceChildren();
  if (!page.items.length) target.append(node('p', 'No deleted resources.', 'muted'));
  for (const item of page.items) {
    const expired = Number(item.restore_until) <= page.observed_at;
    const section = node('section', '', 'record-row');
    section.append(node('strong', String(item.name || item.resource_id)), node('p', `${item.kind} · Deleted ${timestamp(item.deleted_at)} · ${expired ? 'Recovery expired' : `Restore before ${timestamp(item.restore_until)}`}`));
    section.append(memberAction('Restore', async () => {
      const root = item.kind === 'workspace' ? 'workspaces' : 'bucket';
      await workspaceCommand(`/api/v2/${root}/${item.resource_id}/restore`, `${root}.restore`, { expected_version: item.version }, client());
      await refreshWorkspaceProjects(); await trash(); await refresh();
    }, !expired, expired ? 'The recovery deadline has passed' : ''));
    target.append(section);
  }
}
function renderPersonal(): void {
  const target = byId('personal-buckets'); target.replaceChildren();
  const personal = buckets.filter(bucket => bucket.scope === 'standalone' || bucket.access_scope === 'standalone');
  if (!personal.length) target.append(node('p', 'No personal buckets yet. Create a private bucket below, or accept an invitation in Settings.', 'muted'));
  for (const bucket of personal) {
    const section = node('section', '', 'record-row');
    section.append(node('strong', String(bucket.name)), badge(roleLabel(bucket.access_role || bucket.role || 'member')));
    section.append(memberAction('Members and sharing', async () => {
      window.dispatchEvent(new CustomEvent('permahub:navigate', { detail: '/settings' }));
      scopeSelect.value = 'bucket'; choices(); resourceSelect.value = String(bucket.id); await loadAccess(); byId('access-panel').scrollIntoView({ block: 'start' });
    }));
    const repos = node('details', '', 'section-block'); repos.append(node('summary', 'Repositories'));
    const records = node('div'); repos.append(records);
    repos.addEventListener('toggle', () => {
      if (!repos.open) return;
      void run(async () => {
        const page = await client().query('bucket/repos', { resource_id: bucket.id });
        records.replaceChildren();
        for (const repo of page.items) {
          const item = node('section', '', 'record-row');
          item.append(node('strong', `${repo.name} · ${repo.visibility}`), cloneUrlBlock(repo));
          records.append(item);
        }
        if (!page.items.length) records.append(node('p', 'No repositories yet.', 'muted'));
      });
    });
    section.append(repos);
    if (['owner', 'collaborator', 'admin'].includes(String(bucket.access_role || bucket.role))) {
      const form = node('form', '', 'link-form');
      const nameLabel = node('label', 'Repository name'); const name = node('input'); name.name = 'name'; name.required = true; name.pattern = REPOSITORY_INPUT_PATTERN; name.maxLength = 63; name.title = 'Use 1–63 lowercase letters, digits or internal hyphens'; nameLabel.append(name);
      const submit = node('button', 'Create private repository', 'button quiet'); submit.type = 'submit';
      form.append(nameLabel, submit);
      form.addEventListener('submit', event => {
        event.preventDefault(); void run(async () => {
          await workspaceCommand(`/api/v2/bucket/${bucket.id}/repos`, 'bucket.repos.create', { expected_version: bucket.version, name: name.value.trim(), default_branch: 'main', visibility: 'private' }, client());
          await refresh(); feedback('Private repository created.');
        }, form);
      }); repos.append(form);
    }
    target.append(section);
  }
}
byId<HTMLFormElement>('access-invite-form').addEventListener('submit', event => {
  event.preventDefault(); const form = event.currentTarget as HTMLFormElement;
  void run(async () => {
    const values = new FormData(form);
    await mutate('/api/v2/access/invitations', 'access.invitations.create', { ...scopePayload(), email: String(values.get('email')).trim(), role: values.get('role') });
    form.reset(); form.querySelector<HTMLElement>('[data-invite-feedback]')!.textContent = 'Invitation created. Ask the recipient to sign in and open Your invitations in Settings.';
  }, form);
});
byId<HTMLFormElement>('access-transfer-form').addEventListener('submit', event => {
  event.preventDefault(); const form = event.currentTarget as HTMLFormElement;
  void run(async () => {
    if (!access) return;
    await mutate(`/api/v2/workspaces/${access.resource_id}/transfer`, 'workspaces.transfer', { expected_version: access.version, account_id: new FormData(form).get('account_id') });
    form.reset(); await refreshWorkspaceProjects(); await refresh();
  }, form);
});
byId<HTMLFormElement>('access-delete-form').addEventListener('submit', event => {
  event.preventDefault(); const form = event.currentTarget as HTMLFormElement;
  void run(async () => {
    if (!access) return;
    const scope = access.scope, id = access.resource_id;
    if (scope === 'workspace') await workspaceCommand(`/api/v2/workspaces/${id}/delete`, 'workspaces.delete', { expected_version: access.version }, client());
    else await workspaceCommand('/api/v2/bucket/delete', 'bucket.delete', { expected_version: 0, resource_ids: [id, ...new FormData(form).getAll('bucket_id')] }, client());
    form.reset(); await refreshWorkspaceProjects(); await refresh(); await trash(); feedback('Resource deleted. Review Recently deleted for its recovery deadline.');
  }, form);
});
byId<HTMLFormElement>('personal-bucket-create').addEventListener('submit', event => {
  event.preventDefault(); const form = event.currentTarget as HTMLFormElement;
  void run(async () => {
    const result = await workspaceCommand('/api/v2/bucket/standalone', 'bucket.standalone.create', { expected_version: 0, name: String(new FormData(form).get('name')).trim() }, client());
    form.reset(); await refresh();
    form.querySelector<HTMLElement>('[data-personal-feedback]')!.textContent = 'Personal bucket created. Manage its members above.';
    scopeSelect.value = 'bucket'; choices(); resourceSelect.value = result.resource_id;
  }, form);
});
scopeSelect.addEventListener('change', () => { choices(); void run(loadAccess); });
resourceSelect.addEventListener('change', () => void run(loadAccess));
byId('access-refresh').addEventListener('click', () => void run(refresh));
byId('personal-buckets-refresh').addEventListener('click', () => void run(refresh));
byId('access-inbox-refresh').addEventListener('click', () => void run(inbox));
byId('access-trash-refresh').addEventListener('click', () => void run(trash));
window.addEventListener('permahub:workspace', () => { void refresh().catch(error => { if (!(error instanceof DOMException && error.name === 'AbortError')) feedback(errorText(error), true); }); });
window.addEventListener('permahub:account-identity', () => { void refresh().catch(error => feedback(errorText(error), true)); });
window.addEventListener('permahub:destination', event => {
  if ((event as CustomEvent<string>).detail === 'settings' && getAccountClient()) void run(async () => { await refresh(); await inbox(); await trash(); });
});
void refresh().catch(error => feedback(errorText(error), true));
