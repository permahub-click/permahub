import { ContractError } from '@permahub/shared/contracts/v2';
import { V2Error } from './v2-api';
import { iconPaths, type IconName } from './icons';

export function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const item = document.createElement(tag);
  item.textContent = text;
  item.className = className;
  return item;
}
export function icon(name: IconName) {
  const item = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  item.setAttribute('viewBox', '0 0 24 24');
  item.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', iconPaths[name]);
  item.append(path);
  return item;
}
export function action(label: string, work: () => void, variant = 'quiet') {
  const button = node('button', label, `button ${variant}`);
  button.type = 'button';
  button.addEventListener('click', work);
  return button;
}
export function timestamp(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
    ? new Date(value * 1000).toLocaleString(undefined, { timeZoneName: 'short' })
    : 'Not observed';
}
export function badge(text: string, tone = '') {
  return node('span', text, `badge ${tone}`);
}
export function errorText(error: unknown): string {
  if (error instanceof ContractError) {
    const field = error.field.replace(/^payload\./, '');
    if (field === 'slug')
      return 'Use a lowercase project slug with letters, numbers and internal hyphens (up to 63 characters).';
    if (field === 'name') return 'Enter a name (up to 128 characters).';
    return `${field}: ${error.message}`;
  }
  if (error instanceof V2Error) {
    const guidance: Record<string, string> = {
      POLICY_UNCONFIGURED: 'This operation needs configured policy. Your existing resources are unchanged.',
      DEPENDENCY_UNAVAILABLE:
        'The required service is unavailable. You can inspect existing records and try again later.',
      CONFLICT: 'This resource changed. Refresh its evidence and review the latest version before retrying.',
      FORBIDDEN: 'This identity cannot perform that action. Check your account and workspace.',
      QUOTA_EXCEEDED: 'The operation exceeds the current allowance. Review Usage before continuing.',
    };
    return `${guidance[error.code] || error.message} (${error.code})${error.requestId ? ` · Request ${error.requestId}` : ''}${error.operationId ? ` · Operation ${error.operationId}` : ''}`;
  }
  return error instanceof Error ? error.message : String(error);
}
/** Keep errors next to the submitting form; never move focus to a hidden global notice. */
export function formError(form: HTMLFormElement, error: unknown, fieldName?: string) {
  let summary = form.querySelector<HTMLElement>('[data-form-error]');
  if (!summary) {
    summary = node('div', '', 'inline-alert error-summary');
    summary.dataset.formError = '';
    summary.id = `form-error-${crypto.randomUUID()}`;
    summary.tabIndex = -1;
    summary.setAttribute('role', 'alert');
    form.prepend(summary);
  }
  summary.hidden = false;
  summary.textContent = errorText(error);
  const field = fieldName ?? (error instanceof ContractError ? error.field.replace(/^payload\./, '') : undefined);
  if (field) {
    const input = form.elements.namedItem(field);
    if (input instanceof HTMLElement) {
      input.setAttribute('aria-invalid', 'true');
      const descriptions = (input.getAttribute('aria-describedby') || '').split(' ').filter(Boolean);
      if (!descriptions.includes(summary.id)) descriptions.push(summary.id);
      input.setAttribute('aria-describedby', descriptions.join(' '));
    }
  }
  const parent = form.closest('details');
  if (parent) parent.open = true;
  summary.focus();
}
export function clearFormError(form: HTMLFormElement) {
  const summary = form.querySelector<HTMLElement>('[data-form-error]');
  if (summary) summary.hidden = true;
  form.querySelectorAll('[aria-invalid=true]').forEach((item) => {
    item.removeAttribute('aria-invalid');
    if (!summary) return;
    const descriptions = (item.getAttribute('aria-describedby') || '')
      .split(' ')
      .filter((id) => id && id !== summary.id);
    if (descriptions.length) item.setAttribute('aria-describedby', descriptions.join(' '));
    else item.removeAttribute('aria-describedby');
  });
}
export function detailRows(values: [string, string][]) {
  const list = node('dl', '', 'detail-rows');
  for (const [name, value] of values) list.append(node('dt', name), node('dd', value));
  return list;
}
export function cloneUrlBlock(repo: { clone_url?: unknown; legacy_clone_url?: unknown }): HTMLElement {
  const block = node('p', '', 'small');
  const clone = typeof repo.clone_url === 'string' && repo.clone_url ? repo.clone_url : null;
  const legacy = typeof repo.legacy_clone_url === 'string' && repo.legacy_clone_url ? repo.legacy_clone_url : null;
  const value = clone ?? legacy;
  if (!value) {
    block.append(node('span', 'No clone URL: this repository name is outside Git transport naming rules.', 'muted'));
    return block;
  }
  block.append(node('span', clone ? 'Clone URL: ' : 'Legacy clone URL: '), node('code', value));
  const status = node('span', '', 'muted');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  const copy = action('Copy', () => {
    void copyValue(value, status);
  });
  copy.classList.add('inline-copy');
  copy.setAttribute('aria-label', clone ? 'Copy clone URL' : 'Copy legacy clone URL');
  block.append(copy, document.createTextNode(' '), status);
  return block;
}
export async function copyValue(value: string, feedback: HTMLElement) {
  try {
    await navigator.clipboard.writeText(value);
    feedback.textContent = 'Copied.';
  } catch {
    feedback.replaceChildren(node('span', 'Clipboard unavailable. Select and copy: '), node('code', value));
  }
}
export function safeHttps(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
