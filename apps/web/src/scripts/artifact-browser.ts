import { action, icon, node } from './ui';
import { record } from './v2-api';

/** Folders are projections of manifest paths, never remote storage operations. */
export function artifactBrowser(manifest: unknown): HTMLElement {
  const root = node('section', '', 'artifact-browser');
  const entries = record(manifest) && Array.isArray(manifest.artifacts) ? manifest.artifacts : null;
  if (!entries || !entries.every((entry) => record(entry) && typeof entry.path === 'string')) {
    root.append(node('p', 'Manifest unavailable.'));
    return root;
  }
  function render(parts: string[], restore?: string): void {
    root.replaceChildren(node('p', 'Read-only folders from manifest paths.', 'muted'));
    const crumbs = node('div', '', 'browser-crumbs');
    const path = ['Files', ...parts];
    path.forEach((name, depth) => {
      if (depth) crumbs.append(node('span', '/'));
      const button = action(name, () => render(parts.slice(0, depth), parts[depth]));
      if (depth) button.translate = false;
      if (depth === parts.length) button.setAttribute('aria-current', 'location');
      crumbs.append(button);
    });
    const prefix = parts.length ? parts.join('/') + '/' : '';
    const list = node('div', '', 'artifact-list');
    const folders = new Set<string>();
    for (const entry of entries!) {
      if (!entry.path.startsWith(prefix)) continue;
      const rest = entry.path.slice(prefix.length);
      if (rest.includes('/')) { folders.add(rest.split('/')[0]); continue; }
      const details = node('details', '', 'record-row');
      const title = node('summary');
      title.append(icon('file'), node('span', rest), node('small', String(entry.kind ?? ''), 'muted'));
      title.translate = false;
      details.append(title, node('code', String(entry.image ?? entry.locator ?? entry.path)));
      list.append(details);
    }
    for (const folder of [...folders].sort().reverse()) {
      const button = action(folder, () => render([...parts, folder]));
      button.prepend(icon('folder'));
      button.translate = false;
      button.dataset.folder = folder;
      list.prepend(button);
    }
    if (!list.childElementCount) list.append(node('p', 'No artifact references.'));
    root.append(crumbs, list);
    if (root.isConnected) {
      const back = [...list.querySelectorAll<HTMLButtonElement>('[data-folder]')].find((el) => el.dataset.folder === restore);
      (back ?? crumbs.querySelector<HTMLButtonElement>('[aria-current]'))?.focus();
    }
  }
  render([]);
  return root;
}
