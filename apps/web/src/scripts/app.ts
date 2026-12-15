import { OWNER_RE, normalizeDomain, cloudAlias, previewName, fromBase64, signEnvelope, type KeyFile } from '@permahub/shared';
import { importIdentity } from './key-import';
import { legacy, legacyRequest, type Binding, type Deployment, type DeploymentProject, type GitObject } from './legacy-api';
import { destinations, destinationFromPath, type Destination } from './navigation';
import { getAccountClient, getWorkspaceScope, setWorkspaceKey } from './workspace';
import { icon } from './ui';
void import('./products');
void import('./bucket-deploy');
import './builds';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ownerInput = $<HTMLInputElement>('owner');
let key: KeyFile | null = null;
let currentOwner = '', currentRepo = '', rootTree = '';
let ownerRead = new AbortController(), repoRead = new AbortController(), refRead = new AbortController(), treeRead = new AbortController();
let ownerGeneration = 0, repoGeneration = 0, refGeneration = 0, treeGeneration = 0, blobGeneration = 0;
let mutationPending = false, identityGeneration = 0;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag); node.textContent = text; node.className = className; return node;
}
function notice(message: string, error = false): void {
  const node = $('notice'); node.textContent = message; node.hidden = false; node.dataset.error = String(error);
}
function message(error: unknown): string { return error instanceof Error ? error.message : String(error); }
function isAbort(error: unknown): boolean { return error instanceof DOMException && error.name === 'AbortError'; }
async function busy(button: HTMLButtonElement | null, work: () => Promise<void>): Promise<void> {
  if (button) button.disabled = true;
  try { await work(); } catch (error) { if (!isAbort(error)) notice(message(error), true); }
  finally { if (button?.isConnected) button.disabled = false; updateSigningContext(); }
}
function panelMessage(id: string, text: string): void {
  const node = $(id); node.className = 'panel empty'; node.replaceChildren(element('p', text));
}
function canSign(): boolean { return !!key && !!currentOwner && `ed25519:${key.public_key}` === currentOwner; }
function updateSigningContext(): void {
  const owner = key ? `ed25519:${key.public_key}` : '';
  const accountConnected = !!getAccountClient();
  const signingContext = $('signing-context');
  if (signingContext) signingContext.textContent = accountConnected ? 'Account connected' : key ? canSign() ? 'Key matches explored owner' : 'Key loaded · connect account' : 'Sign in to your account';
  const identityOpen = $('identity-open');
  if (identityOpen) identityOpen.textContent = key ? 'Manage signing key' : 'Identity options';
  const keyContext = $('settings-key-context');
  if (keyContext) keyContext.textContent = key ? `Imported CLI identity in page memory: ${owner}` : 'No CLI key imported.';
  const forgetKey = $<HTMLButtonElement>('forget-key');
  if (forgetKey) forgetKey.disabled = !key;
  const reason = mutationPending ? 'A signed update is pending. Wait for its response before submitting another.' : canSign() ? 'Matching owner key loaded in memory. Server authorization is checked on submission.' : 'Explore an owner and load their matching signing key to authorize legacy changes.';
  const bindingReason = $('binding-signing-reason');
  if (bindingReason) bindingReason.textContent = reason;
  const bindingSubmit = $<HTMLButtonElement>('binding-submit');
  if (bindingSubmit) bindingSubmit.disabled = mutationPending || !canSign();
  document.querySelectorAll<HTMLButtonElement>('[data-signed-action]').forEach(button => { button.disabled = mutationPending || !canSign(); });
  document.querySelectorAll<HTMLElement>('[data-signing-reason]').forEach(node => { node.textContent = reason; });
}
window.addEventListener('permahub:workspace', updateSigningContext);
window.addEventListener('permahub:account-identity', updateSigningContext);

// Real links remain usable without JS. Same-document route changes retain an imported
// key only in this page's memory; no key is serialized into history or browser storage.
function showDestination(destination: Destination, focus = false): void {
  document.querySelectorAll<HTMLElement>('[data-surface]').forEach(node => { node.hidden = node.dataset.surface !== destination; });
  document.querySelectorAll<HTMLAnchorElement>('[data-route]').forEach(link => {
    if (link.dataset.route === destination) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
  $('breadcrumb').textContent = destinations[destination].label;
  $('page-title').textContent = destinations[destination].label;
  $('page-description').textContent = destinations[destination].description;
  document.title = `${destinations[destination].label} · Permahub`;
  document.querySelectorAll<HTMLElement>('[data-legacy-explorer]').forEach(node => { node.hidden = !['buckets', 'sites'].includes(destination); });
  window.dispatchEvent(new CustomEvent('permahub:destination', { detail: destination }));
  $<HTMLDialogElement>('navigation-dialog').close();
  if (focus) { $('workspace').focus(); window.scrollTo({ top: 0 }); }
}
function navigate(value: string): void {
  const url = new URL(value, location.href);
  if (url.origin !== location.origin) return;
  if (currentOwner && !url.searchParams.has('owner')) url.searchParams.set('owner', currentOwner);
  history.pushState(null, '', url.pathname + url.search + url.hash);
  showDestination(destinationFromPath(url.pathname), true);
}
document.addEventListener('click', event => {
  const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-route]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault(); navigate(link.href);
});
window.addEventListener('permahub:navigate', event => navigate((event as CustomEvent<string>).detail));
window.addEventListener('popstate', () => {
  showDestination(destinationFromPath(location.pathname), true);
  const owner = new URLSearchParams(location.search).get('owner') ?? '';
  if (OWNER_RE.test(owner) && owner !== currentOwner) { ownerInput.value = owner; void busy(null, () => refresh(false)); }
  else if (!owner && currentOwner) clearScope();
});
$('navigation-open').addEventListener('click', () => $<HTMLDialogElement>('navigation-dialog').showModal());

const themeSelect = $<HTMLSelectElement>('theme-select');
try { const saved = localStorage.getItem('permahub-theme'); if (saved === 'light' || saved === 'dark') themeSelect.value = saved; } catch { /* Optional convenience. */ }
themeSelect.addEventListener('change', () => {
  const theme = themeSelect.value;
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme; else delete document.documentElement.dataset.theme;
  try {
    if (theme === 'system') localStorage.removeItem('permahub-theme'); else localStorage.setItem('permahub-theme', theme);
    $('theme-status').textContent = `Appearance set to ${theme}.`;
  } catch { $('theme-status').textContent = `Appearance set to ${theme} for this page. Browser storage is unavailable.`; }
});

const visitedFolders = new Map<string, string>();
function clearBrowser(): void {
  visitedFolders.clear();
  $('git-folders').replaceChildren();
  $('git-path').replaceChildren();
  $('tree-title').textContent = 'Files';
  $('tree-up').hidden = true;
  $<HTMLInputElement>('git-search').value = '';
}
function cancelRepoReads(): void {
  clearBrowser();
  repoRead.abort(); refRead.abort(); treeRead.abort(); ++repoGeneration; ++refGeneration; ++treeGeneration;
  currentRepo = ''; rootTree = ''; $('repo-detail').hidden = true;
}
function clearScope(): void {
  ownerRead.abort(); ++ownerGeneration; cancelRepoReads();
  currentOwner = ''; ownerInput.value = ''; if (!getWorkspaceScope()) $('workspace-context').textContent = 'No owner selected';
  $<HTMLFormElement>('domain-form').reset();
  for (const id of ['repositories', 'deployment-list', 'domain-list']) panelMessage(id, 'Explore an owner to load public records.');
  $('key-status').textContent = key ? 'Imported CLI key remains in page memory. Public owner scope cleared.' : 'No CLI key imported.'; updateSigningContext();
}
async function refresh(updateUrl = true): Promise<void> {
  const owner = ownerInput.value.trim();
  if (!OWNER_RE.test(owner)) throw new Error('Enter a valid ed25519 owner identity');
  const changed = currentOwner !== owner;
  ownerRead.abort(); ownerRead = new AbortController(); cancelRepoReads();
  if (changed) $<HTMLFormElement>('domain-form').reset();
  currentOwner = owner; ownerInput.value = owner;
  const turn = ++ownerGeneration, signal = ownerRead.signal;
  if (!getWorkspaceScope()) $('workspace-context').textContent = `Public explorer · ${owner}`;
  updateSigningContext();
  if (updateUrl) { const url = new URL(location.href); url.searchParams.set('owner', owner); history.replaceState(null, '', url.pathname + url.search); }
  const ids = ['repositories', 'deployment-list', 'domain-list'];
  for (const id of ids) { panelMessage(id, 'Loading public owner records…'); $(id).setAttribute('aria-busy', 'true'); }
  const results = await Promise.allSettled([legacy.repos(owner, signal), legacy.deployments(owner, signal), legacy.bindings(owner, signal)]);
  if (turn !== ownerGeneration) return;
  let failures = 0;
  results.forEach((result, index) => {
    const id = ids[index]!; $(id).removeAttribute('aria-busy');
    try {
      if (result.status === 'rejected') throw result.reason;
      if (index === 0) renderRepos(result.value as string[]);
      else if (index === 1) renderDeployments(result.value as DeploymentProject[]);
      else renderBindings(result.value as Binding[]);
    } catch (error) { failures++; panelMessage(id, `Records unavailable: ${message(error)}. Explore the owner again to retry.`); }
  });
  updateSigningContext();
  notice(failures ? `Owner read completed with ${failures} unavailable service${failures > 1 ? 's' : ''}. See the affected panels.` : 'Public owner records loaded. This scope does not grant signing authority.', failures > 0);
}
$('owner-form').addEventListener('submit', event => {
  event.preventDefault(); void busy((event as SubmitEvent).submitter as HTMLButtonElement, () => refresh());
});

function renderRepos(repos: string[]): void {
  if (!repos.length) { panelMessage('repositories', 'No repositories returned for this owner. Push with git-remote-permahub to create a repository.'); return; }
  const list = $('repositories'); list.className = 'panel'; list.replaceChildren();
  for (const repo of repos) {
    const button = element('button', '', 'row'); button.append(element('strong', repo), element('span', 'Explore repository →', 'muted'));
    button.addEventListener('click', () => void busy(button, () => openRepo(repo))); list.append(button);
  }
}
window.addEventListener('permahub:public-repo', (event) => {
  const { owner, repo } = (event as CustomEvent<{ owner: string; repo: string }>).detail;
  if (!OWNER_RE.test(owner) || !repo || destinationFromPath(location.pathname) !== 'buckets') return;
  void busy(null, async () => {
    if (currentOwner !== owner) {
      ownerInput.value = owner;
      await refresh();
    }
    if (currentOwner === owner) await openRepo(repo);
  });
});
async function openRepo(repo: string): Promise<void> {
  clearBrowser();
  repoRead.abort(); refRead.abort(); treeRead.abort();
  repoRead = new AbortController(); ++refGeneration; ++treeGeneration;
  const turn = ++repoGeneration, owner = currentOwner;
  currentRepo = repo; $('repo-title').textContent = repo; $('repo-detail').hidden = false;
  $('repo-detail').scrollIntoView({block:'start'});
  $('repo-state').textContent = 'Loading repository refs…';
  $('repo-remote').textContent = `git clone permahub://${owner}/${repo}`;
  const select = $<HTMLSelectElement>('ref-select'); select.replaceChildren();
  $('commits').replaceChildren(); $('tree').replaceChildren(); $('file-content').hidden = true;
  try {
    const snapshot = await legacy.refs(owner, repo, repoRead.signal);
    if (turn !== repoGeneration || owner !== currentOwner) return;
    for (const [name, sha] of Object.entries(snapshot.refs)) { const option = element('option', name); option.value = sha; option.selected = snapshot.head === name; select.append(option); }
    if (!select.options.length) { $('repo-state').textContent = 'This repository has no refs.'; return; }
    await loadRef(select.value);
  } catch (error) { if (turn === repoGeneration && !isAbort(error)) $('repo-state').textContent = `Repository unavailable: ${message(error)}`; throw error; }
}
$<HTMLSelectElement>('ref-select').addEventListener('change', event => void busy(null, () => loadRef((event.target as HTMLSelectElement).value)));
async function loadRef(sha: string): Promise<void> {
  clearBrowser();
  refRead.abort(); treeRead.abort(); refRead = new AbortController(); ++treeGeneration;
  const turn = ++refGeneration, repoTurn = repoGeneration, signal = refRead.signal;
  const valid = () => turn === refGeneration && repoTurn === repoGeneration;
  $('git-head').replaceChildren(); $('git-history').removeAttribute('open');
  const commits = $('commits'); commits.replaceChildren(); $('tree').replaceChildren(); $('file-content').hidden = true; $('tree-up').hidden = true; rootTree = '';
  $('repo-state').textContent = 'Loading reference…';
  try {
    let object: GitObject = await legacy.object(sha, signal), depth = 0;
    while (object.type === 'tag') {
      if (++depth > 16) throw new Error('Annotated tag nesting is too deep');
      const target = /^object ([0-9a-f]{40})$/m.exec(object.text!)?.[1];
      if (!target) throw new Error('Invalid annotated tag');
      object = await legacy.object(target, signal);
    }
    if (!valid()) return;
    if (object.type === 'tree') { rootTree = object.git_sha1; await loadTree(rootTree, ''); return; }
    if (object.type === 'blob') { showBlob(object); return; }
    if (object.type !== 'commit') throw new Error('Unsupported reference object');
    rootTree = /^tree ([0-9a-f]{40})$/m.exec(object.text!)?.[1] ?? '';
    const tree = rootTree;
    const renderHistory = async (start: GitObject | null, append: boolean): Promise<void> => {
      let itemObject = start;
      if (!append) commits.replaceChildren();
      for (let index = 0; index < 20 && itemObject; index++) {
        if (!valid()) return;
        if (itemObject.type !== 'commit') throw new Error('Commit history contains an invalid object');
        const [headers, ...body] = itemObject.text!.split('\n\n');
        const item = element('div', '', 'commit'); item.append(element('span', body.join('\n\n').trim().split('\n')[0] || '(empty commit message)'));
        const author = /^author (.+) <[^>]*> ([0-9]+) [+-][0-9]{4}$/m.exec(headers!);
        const digest = element('code', itemObject.git_sha1.slice(0, 10)); digest.title = itemObject.git_sha1;
        item.append(digest, element('small', `${author?.[1] ?? 'Unknown author'}${author ? ` · ${new Date(Number(author[2]) * 1000).toLocaleDateString()}` : ''}`)); commits.append(item);
        if (!append && index === 0) $('git-head').replaceChildren(item.cloneNode(true));
        const parent: string | undefined = /^parent ([0-9a-f]{40})$/m.exec(headers!)?.[1];
        if (!parent) break;
        if (index === 19) {
          const more = element('button', 'Load older commits', 'button quiet');
          more.addEventListener('click', () => void busy(more, async () => {
            const previous = await legacy.object(parent, signal); if (!valid()) return;
            more.remove(); await renderHistory(previous, true);
          })); commits.append(more); break;
        }
        itemObject = await legacy.object(parent, signal);
      }
    };
    if (valid() && tree) await loadTree(tree, '');
    if (valid()) await renderHistory(object, false);
  } catch (error) { if (valid() && !isAbort(error)) $('repo-state').textContent = `Reference unavailable: ${message(error)}`; throw error; }
  finally { if (valid() && $('repo-state').textContent === 'Loading reference…') $('repo-state').textContent = 'Reference loaded from the legacy API.'; }
}
async function loadTree(sha: string, path: string): Promise<void> {
  treeRead.abort(); treeRead = new AbortController();
  const turn = ++treeGeneration, refTurn = refGeneration, repoTurn = repoGeneration;
  const object = await legacy.object(sha, treeRead.signal);
  if (turn !== treeGeneration || refTurn !== refGeneration || repoTurn !== repoGeneration) return;
  if (object.type !== 'tree') throw new Error('Expected a Git tree');
  const list = $('tree'); list.replaceChildren(); $('file-content').hidden = true; $('tree-title').textContent = path || 'Files'; $('tree-up').hidden = !path;
  $('git-table').hidden = false; $('git-code').hidden = true;
  visitedFolders.set(path, sha);
  for (const entry of object.entries!) {
    if (entry.mode === '40000') visitedFolders.set(path + entry.name + '/', entry.sha);
  }
  const folders = $('git-folders');
  folders.replaceChildren();
  for (const [folder, id] of [...visitedFolders].sort(([a], [b]) => a.localeCompare(b))) {
    const button = element('button', folder.split('/').filter(Boolean).pop() ?? currentRepo, 'tree-item');
    button.style.paddingInlineStart = Math.min(folder.split('/').length, 8) * 0.6 + 'rem';
    button.translate = false;
    button.title = folder || currentRepo;
    if (folder === path) button.setAttribute('aria-current', 'location');
    button.prepend(icon('folder'));
    button.addEventListener('click', () => void busy(button, () => loadTree(id, folder)));
    folders.append(button);
  }
  for (const entry of object.entries!) {
    if (entry.mode === '40000' || entry.mode === '160000') continue;
    const file = element('button', entry.name, 'tree-item repo-file-leaf');
    file.translate = false;
    file.style.paddingInlineStart = Math.min(path.split('/').length + 1, 8) * 0.6 + 'rem';
    file.prepend(icon('file'));
    file.addEventListener('click', () => {
      const row = [...$('tree').querySelectorAll<HTMLButtonElement>('button')]
        .find((candidate) => candidate.getAttribute('aria-label') === entry.name);
      row?.click();
    });
    folders.append(file);
  }
  const crumbs = $('git-path');
  crumbs.replaceChildren();
  let ancestor = '';
  for (const name of [currentRepo, ...path.split('/').filter(Boolean)]) {
    if (crumbs.childElementCount) ancestor += name + '/';
    const prefix = ancestor;
    const link = element('button', name, 'button quiet');
    link.translate = false;
    link.addEventListener('click', () => void busy(link, () => loadTree(visitedFolders.get(prefix)!, prefix)));
    crumbs.append(link);
  }
  $<HTMLInputElement>('git-search').value = '';
  for (const entry of object.entries!) {
    const dir = entry.mode === '40000', submodule = entry.mode === '160000';
    if (submodule) { list.append(element('p', `${entry.name} · Git submodule · use the Git client to inspect this reference`, 'muted')); continue; }
    const button = element('button', '', 'tree-item repo-file-row');
    const nameCell = element('span', '', 'repo-file-name');
    nameCell.append(icon(dir ? 'folder' : 'file'), element('span', `${entry.name}${dir ? '/' : ''}`));
    button.append(nameCell, element('span', dir ? 'Folder' : 'File', 'muted'), element('code', entry.sha.slice(0, 8)));
    button.setAttribute('aria-label', `${entry.name}${dir ? '/' : ''}`);
    button.translate = false;
    button.addEventListener('click', () => void busy(button, async () => {
      const blobTurn = ++blobGeneration;
      if (dir) await loadTree(entry.sha, `${path}${entry.name}/`);
      else {
        const blob = await legacy.object(entry.sha, treeRead.signal);
        if (turn === treeGeneration && refTurn === refGeneration && repoTurn === repoGeneration && blobTurn === blobGeneration) {
          crumbs.querySelector('[data-blob]')?.remove();
          const filename = element('code', entry.name);
          filename.dataset.blob = '';
          crumbs.append(filename);
          showBlob(blob);
          $('file-content').focus();
        }
      }
    })); list.append(button);
  }
}
$('git-search').addEventListener('input', () => {
  const query = $<HTMLInputElement>('git-search').value.toLocaleLowerCase();
  if (query && $('tree').childElementCount) { $('git-table').hidden = false; $('git-code').hidden = true; }
  for (const row of $('tree').children) (row as HTMLElement).hidden = !row.textContent?.toLocaleLowerCase().includes(query);
});
function showBlob(object: GitObject): void {
  if (object.type !== 'blob' || object.base64 === undefined) throw new Error('Expected file contents');
  const data = fromBase64(object.base64), pre = $('file-content');
  $('git-table').hidden = true;
  $('git-code').hidden = false;
  pre.hidden = false;
  try {
    if (data.includes(0)) throw new Error('Binary');
    const source = new TextDecoder('utf-8', { fatal: true }).decode(data);
    const lines = source.split('\n');
    if (lines.length > 5000) {
      pre.textContent = source;
      $('git-code-info').textContent = `${lines.length} lines · ${data.length.toLocaleString()} bytes`;
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const [i, line] of lines.entries()) {
      const row = element('span', '', 'repo-code-line');
      const number = element('span', String(i + 1), 'muted');
      number.setAttribute('aria-hidden', 'true');
      row.append(number, element('code', line + (i + 1 < lines.length ? '\n' : '')));
      fragment.append(row);
    }
    pre.replaceChildren(fragment);
    $('git-code-info').textContent = `${lines.length} lines · ${data.length.toLocaleString()} bytes`;
  } catch {
    pre.textContent = `Binary file · ${data.length.toLocaleString()} bytes`;
    $('git-code-info').textContent = '';
  }
}
$('tree-up').addEventListener('click', () => {
  const folder = $('git-folders').querySelector<HTMLElement>('[aria-current]')?.title ?? '';
  const parent = folder.replace(/[^/]+\/$/, '');
  const sha = visitedFolders.get(parent) ?? rootTree;
  if (sha) void busy(null, () => loadTree(sha, parent));
});
$('git-history-toggle').addEventListener('click', () => {
  const history = $<HTMLDetailsElement>('git-history');
  history.open = !history.open;
});

async function mutate(action: string, path: string, payload: Record<string, unknown>, expectedOwner: string): Promise<void> {
  if (!key || !canSign() || currentOwner !== expectedOwner) throw new Error('Load the key matching the explored owner before making changes');
  if (mutationPending) throw new Error('A signed update is already pending');
  const signingKey = key;
  mutationPending = true; updateSigningContext();
  try {
    const envelope = await signEnvelope(signingKey, action, path, payload);
    if (key !== signingKey || currentOwner !== expectedOwner) throw new Error('Signing context changed. No update was submitted.');
    await legacyRequest(path, envelope);
  } finally { mutationPending = false; updateSigningContext(); }
}
function confirmRollback(release: Deployment): Promise<boolean> {
  const dialog = $<HTMLDialogElement>('confirmation-dialog');
  $('confirmation-description').textContent = `Project ${release.project}, branch ${release.branch}, release ${release.id}. Manifest: ${release.manifest_tx_id}. Owner: ${currentOwner}.`;
  dialog.returnValue = ''; dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }));
}
function renderDeployments(projects: DeploymentProject[]): void {
  if (!projects.length) { panelMessage('deployment-list', 'No static deployments returned for this owner. New local-folder publication is unavailable while native activation is being connected.'); return; }
  const list = $('deployment-list'); list.className = 'panel'; list.replaceChildren();
  for (const project of projects) {
    const group = element('section', '', 'deployment-project'); group.append(element('h3', project.project));
    for (const release of project.history) {
      const active = project.active.some(item => item.id === release.id), row = element('div', '', 'row'), details = element('div');
      details.append(element('strong', `${release.branch} · release ${release.id}`), element('small', new Date(release.created_at * 1000).toLocaleString()), element('code', release.manifest_tx_id)); row.append(details);
      const controls = element('div', '', 'row-controls');
      if (active) {
        const domain = release.branch === 'main' ? release.project : previewName(release.branch, release.project);
        const link = element('a', 'Open site ↗', 'button quiet'); link.href = `https://${normalizeDomain(domain)}`; link.target = '_blank'; link.rel = 'noopener noreferrer';
        controls.append(element('span', 'Active pointer · v1', 'state-label'), link);
      } else {
        const reasonId = `rollback-reason-${release.id}`, reason = element('small', '', 'muted'); reason.id = reasonId; reason.dataset.signingReason = '';
        const rollback = element('button', 'Signed rollback', 'button quiet'); rollback.dataset.signedAction = ''; rollback.setAttribute('aria-describedby', reasonId);
        rollback.addEventListener('click', () => void busy(rollback, async () => {
          const owner = currentOwner, scope = ownerGeneration;
          if (!await confirmRollback(release)) return;
          if (scope !== ownerGeneration) throw new Error('Owner scope changed. Reload the release before signing.');
          await mutate('deploy', '/api/v1/deploy', { project: release.project, branch: release.branch, rollback_id: release.id }, owner);
          if (currentOwner !== owner) { notice('Legacy rollback accepted for the previous owner. Explore that owner to inspect the active pointer.'); return; }
          await refresh(); notice('Legacy rollback accepted by the API. Inspect the refreshed active pointer; asset retrievability was not independently checked.');
        })); controls.append(rollback, reason);
      }
      row.append(controls); group.append(row);
    }
    list.append(group);
  }
}
function renderBindings(bindings: Binding[]): void {
  if (!bindings.length) { panelMessage('domain-list', 'No legacy binding records returned for this owner. Existing binding updates require a matching signing key.'); return; }
  const list = $('domain-list'); list.className = 'panel'; list.replaceChildren();
  for (const record of bindings) {
    const row = element('div', '', 'row'), details = element('div');
    const fqdn = normalizeDomain(record.fqdn), cloud = normalizeDomain(record.cloud_fqdn ?? cloudAlias(fqdn));
    const link = element('a', `https://${cloud}`); link.href = `https://${cloud}`; link.target = '_blank'; link.rel = 'noopener noreferrer';
    details.append(element('strong', fqdn), link, element('small', record.manifest_tx_id ?? `${record.repo ?? 'Unknown repository'} · ${record.branch ?? 'Unknown branch'}`));
    const status = element('span', record.mode === 'permanent' ? 'Non-expiring legacy binding' : 'Expiry not reported', 'state-label');
    if (record.expires_at !== null) { status.dataset.expires = String(record.expires_at); status.title = new Date(record.expires_at * 1000).toISOString(); }
    row.append(details, status); list.append(row);
  }
  countdowns();
}
function countdowns(): void {
  document.querySelectorAll<HTMLElement>('[data-expires]').forEach(node => {
    const seconds = Math.max(0, Number(node.dataset.expires) - Math.floor(Date.now() / 1000));
    node.textContent = seconds ? `Binding expires in ${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m` : 'Binding expired';
  });
}
setInterval(countdowns, 30_000);
$('domain-form').addEventListener('submit', event => {
  event.preventDefault(); void busy((event as SubmitEvent).submitter as HTMLButtonElement, async () => {
    const owner = currentOwner, data = new FormData(event.target as HTMLFormElement);
    await mutate('flashns', '/api/v1/flashns', { fqdn: normalizeDomain(String(data.get('subdomain'))), manifest_tx_id: String(data.get('manifest')), mode: String(data.get('mode')), ttl: Number(data.get('ttl')) }, owner);
    if (owner !== currentOwner) { notice('Legacy binding update accepted for the previous owner. Explore that owner to inspect its records.'); return; }
    await refresh(); notice('Legacy binding update accepted. Inspect the refreshed mapping; DNS ownership, routing and TLS were not independently verified.');
  });
});

function openIdentity(): void {
  $<HTMLDialogElement>('account-dialog').close();
  $<HTMLDialogElement>('identity-dialog').showModal();
}
for (const id of ['identity-open', 'settings-identity-open']) $(id).addEventListener('click', openIdentity);
document.addEventListener('click', event => {
  if ((event.target as Element).closest('[data-identity-open]')) openIdentity();
});
let identityImportPending = false;
$('identity-import-form').addEventListener('submit', event => {
  event.preventDefault(); if (identityImportPending) return;
  void busy($<HTMLButtonElement>('key-import-submit'), async () => {
  const input = $<HTMLInputElement>('key-file'), passphrase = $<HTMLInputElement>('key-passphrase'), file = input.files?.[0]; if (!file) return;
  identityImportPending = true;
  const turn = ++identityGeneration;
  try {
    if (file.size > 16384) throw new Error('Key file is too large');
    $('key-status').textContent = 'Unlocking identity locally…';
    const candidate = await importIdentity(JSON.parse(await file.text()), passphrase.value);
    if (turn !== identityGeneration) return;
    key = { version: 1, algorithm: 'ed25519', private_key: candidate.private_key, public_key: candidate.public_key };
    setWorkspaceKey(key);
    $('key-status').textContent = `Loaded ed25519:${key.public_key} in page memory only.`;
    if (!ownerInput.value) ownerInput.value = `ed25519:${key.public_key}`;
    $<HTMLDialogElement>('identity-dialog').close();
    $<HTMLDialogElement>('account-dialog').showModal();
    $('account-feedback').textContent = 'Identity loaded locally. Connect this account, or set it up for the first time.';
    notice('Signing key loaded in memory. Connect or set up its account in workspace settings.');
  } catch (error) { $('key-status').textContent = message(error); $('key-status').focus(); }
  finally { input.value = ''; passphrase.value = ''; identityImportPending = false; updateSigningContext(); }
}); });
$('forget-key').addEventListener('click', () => { key = null; setWorkspaceKey(null); ++identityGeneration; $<HTMLInputElement>('key-file').value = ''; $<HTMLInputElement>('key-passphrase').value = ''; $('key-status').textContent = 'Imported CLI key cleared.'; updateSigningContext(); notice('Imported CLI key cleared from page memory.'); });
// Page disposal, including back/forward cache, must not retain an imported identity.
window.addEventListener('pagehide', () => { key = null; setWorkspaceKey(null); ++identityGeneration; $<HTMLInputElement>('key-file').value = ''; $<HTMLInputElement>('key-passphrase').value = ''; ownerRead.abort(); cancelRepoReads(); updateSigningContext(); });
window.addEventListener('pageshow', event => { if (event.persisted) { $('key-status').textContent = 'Signing key cleared when this page was left.'; updateSigningContext(); } });
showDestination(destinationFromPath(location.pathname)); updateSigningContext();
const initialOwner = new URLSearchParams(location.search).get('owner');
if (initialOwner && OWNER_RE.test(initialOwner)) { ownerInput.value = initialOwner; void busy(null, () => refresh(false)); }
// Load workspace discovery and guided workflows as a separate asset within the static-host limit.
void import('./dashboard');
void import('./account-auth');
void import('./access');
