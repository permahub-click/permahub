import { node, action, formError } from './ui';
import { record, type Row } from './v2-api';

function field(parent: HTMLElement, label: string, name: string, value = '', type = 'text') {
  const wrapper = node('label', label),
    input = node('input');
  input.name = name;
  input.type = type;
  input.value = value;
  input.autocomplete = 'off';
  input.dataset.referenceField = name;
  wrapper.append(input);
  parent.append(wrapper);
  return input;
}
export function addReference(form: HTMLFormElement, value: Row = {}) {
  const target = form.querySelector<HTMLElement>('[data-reference-rows]')!;
  if (target.childElementCount >= 128) {
    formError(form, new Error('A manifest supports up to 128 references.'));
    return;
  }
  const row = node('fieldset', '', 'reference-row');
  row.dataset.referenceRow = '';
  row.append(node('legend', `Artifact reference ${target.childElementCount + 1}`));
  const grid = node('div', '', 'form-grid'),
    kindLabel = node('label', 'Reference kind'),
    kind = node('select');
  kind.dataset.referenceField = 'kind';
  kind.name = 'reference_kind';
  for (const [id, label] of [
    ['document', 'Document'],
    ['source', 'Source'],
    ['archive', 'Archive'],
    ['oci-image', 'OCI image'],
  ])
    kind.append(new Option(label, id));
  kind.value = typeof value.kind === 'string' ? value.kind : 'document';
  kindLabel.append(kind);
  grid.append(kindLabel);
  const path = field(grid, 'Artifact path', 'path', String(value.path ?? ''));
  path.maxLength = 512;
  const location = field(
    grid,
    kind.value === 'oci-image' ? 'Digest-pinned OCI image' : 'Existing Irys Devnet object ID',
    'locator',
    String(value.image ?? value.locator ?? ''),
  );
  const digest = field(grid, 'SHA-256 (64 lowercase hex characters)', 'sha256', String(value.sha256 ?? ''));
  digest.maxLength = 64;
  const size = field(grid, 'Size in bytes', 'size', String(value.size ?? ''), 'number');
  size.min = '0';
  size.step = '1';
  row.append(grid);
  const remove = action('Remove reference', () => {
    const neighbor = row.nextElementSibling ?? row.previousElementSibling;
    row.remove();
    form.dataset.referenceSource = 'fields';
    [...target.children].forEach((item, index) => {
      item.querySelector('button')!.setAttribute('aria-label', `Remove artifact reference ${index + 1}`);
      item.querySelector('legend')!.textContent = `Artifact reference ${index + 1}`;
    });
    (neighbor?.querySelector('button') ?? form.querySelector<HTMLButtonElement>('[data-reference-add]'))?.focus();
  });
  remove.setAttribute('aria-label', `Remove artifact reference ${target.childElementCount + 1}`);
  row.append(remove);
  row.addEventListener('input', () => {
    form.dataset.referenceSource = 'fields';
  });
  kind.addEventListener('change', () => {
    form.dataset.referenceSource = 'fields';
    location.parentElement!.firstChild!.textContent =
      kind.value === 'oci-image' ? 'Digest-pinned OCI image' : 'Existing Irys Devnet object ID';
  });
  target.append(row);
  return path;
}
export function readReferences(form: HTMLFormElement): Row[] {
  if (form.dataset.referenceSource === 'json') {
    const raw = form.querySelector<HTMLTextAreaElement>('[name=artifacts]')!.value;
    let items: unknown;
    try {
      items = JSON.parse(raw);
    } catch {
      throw new Error('Enter a valid JSON array for artifact references.');
    }
    if (!Array.isArray(items) || !items.length || items.length > 128 || !items.every(record))
      throw new Error('Provide between 1 and 128 artifact references.');
    return items;
  }
  const rows = [...form.querySelectorAll<HTMLElement>('[data-reference-row]')];
  if (!rows.length) throw new Error('Add at least one artifact reference.');
  const paths = new Set<string>();
  return rows.map((row, index) => {
    const value = (name: string) =>
      row.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-reference-field=${name}]`)!.value.trim();
    const path = value('path'),
      kind = value('kind'),
      locator = value('locator'),
      sha256 = value('sha256'),
      size = Number(value('size'));
    if (
      !path ||
      path.startsWith('/') ||
      /[\x00-\x20\x7f\\?#%]/.test(path) ||
      path.split('/').some((part) => !part || part === '.' || part === '..')
    )
      throw new Error(`Reference ${index + 1}: enter a normalized relative artifact path, such as README.md.`);
    if (paths.has(path)) throw new Error(`Reference ${index + 1}: each artifact path must be unique.`);
    paths.add(path);
    if (!/^[0-9a-f]{64}$/.test(sha256))
      throw new Error(`Reference ${index + 1}: SHA-256 must contain exactly 64 lowercase hexadecimal characters.`);
    if (!value('size') || !Number.isSafeInteger(size) || size < 0)
      throw new Error(`Reference ${index + 1}: enter a nonnegative whole size in bytes.`);
    if (kind === 'oci-image') {
      if (
        !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?\/[a-z0-9]+(?:[._/-][a-z0-9]+)*@sha256:[0-9a-f]{64}$/.test(
          locator,
        ) ||
        !locator.endsWith(`@sha256:${sha256}`)
      )
        throw new Error(`Reference ${index + 1}: use an OCI image pinned to the same SHA-256 digest.`);
      return { kind, path, image: locator, sha256, size };
    }
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(locator))
      throw new Error(`Reference ${index + 1}: enter an existing Irys Devnet object ID.`);
    return { kind, path, backend: 'irys', network: 'irys-devnet', locator, sha256, size };
  });
}
export function hydrateReferences(form: HTMLFormElement, metadata: Row, artifacts: Row[], version: number) {
  for (const name of ['name', 'description', 'homepage']) {
    const input = form.elements.namedItem(name);
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)
      input.value = typeof metadata[name] === 'string' ? String(metadata[name]) : '';
  }
  form.querySelector<HTMLInputElement>('[name=expected_version]')!.value = String(version);
  form.querySelector('[data-reference-rows]')!.replaceChildren();
  for (const artifact of artifacts.length ? artifacts : [{}]) addReference(form, artifact);
  form.querySelector<HTMLTextAreaElement>('[name=artifacts]')!.value = artifacts.length
    ? JSON.stringify(artifacts, null, 2)
    : '';
  form.dataset.referenceSource = 'fields';
}
for (const form of document.querySelectorAll<HTMLFormElement>('form[data-product-command=draft]')) {
  addReference(form);
  form.querySelector('[data-reference-add]')!.addEventListener('click', () => {
    form.dataset.referenceSource = 'fields';
    addReference(form)?.focus();
  });
  form.querySelector('[name=artifacts]')!.addEventListener('input', () => {
    form.dataset.referenceSource = 'json';
  });
}
