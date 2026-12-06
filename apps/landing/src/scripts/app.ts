const NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const apiUrl = new URL(import.meta.env.PUBLIC_PERMAHUB_API_URL || 'https://api.permahub.click');

function normalizeDomain(value: string): string {
  const name = value.toLowerCase().replace(/\.$/, '');
  const fqdn = name.includes('.') ? name : `${name}.permahub.click`;
  if (fqdn.length > 253 || !fqdn.split('.').every(label => NAME.test(label))) throw new Error('Use DNS-safe labels of 1–63 characters.');
  return fqdn;
}

function cloudAlias(value: string): string {
  const fqdn = normalizeDomain(value);
  if (fqdn === 'permahub.click' || fqdn.endsWith('.permahub.click')) return fqdn;
  if (fqdn.endsWith('.permahub')) return normalizeDomain(`${fqdn}.click`);
  const split = fqdn.lastIndexOf('.');
  return normalizeDomain(`${fqdn.slice(0, split)}--${fqdn.slice(split + 1)}.permahub.click`);
}

const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-terminal-tab]'));
const panels = Array.from(document.querySelectorAll<HTMLElement>('[data-terminal-panel]'));
function selectTab(selected: HTMLButtonElement, focus = false): void {
  for (const tab of tabs) {
    const active = tab === selected;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  }
  for (const panel of panels) panel.hidden = panel.dataset.terminalPanel !== selected.dataset.terminalTab;
  if (focus) selected.focus();
}
for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', event => {
    const nextIndex = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
    if (nextIndex >= 0) {
      event.preventDefault();
      selectTab(tabs[nextIndex]!, true);
    }
  });
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy-target]')) {
  button.addEventListener('click', async () => {
    const source = document.getElementById(button.dataset.copyTarget!)!;
    const command = source.innerText.trim();
    try {
      await navigator.clipboard.writeText(command);
      button.textContent = 'Copied';
      button.classList.add('is-copied');
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(source);
      selection?.removeAllRanges();
      selection?.addRange(range);
      button.textContent = 'Select text';
    }
    window.setTimeout(() => {
      button.textContent = 'Copy';
      button.classList.remove('is-copied');
    }, 1600);
  });
}

const menuButton = document.querySelector<HTMLButtonElement>('.menu-toggle')!;
const siteNav = document.querySelector<HTMLElement>('#site-nav')!;
function closeMenu(): void {
  menuButton.setAttribute('aria-expanded', 'false');
  menuButton.setAttribute('aria-label', 'Open navigation');
  siteNav.classList.remove('is-open');
}
menuButton.addEventListener('click', () => {
  const open = menuButton.getAttribute('aria-expanded') !== 'true';
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  siteNav.classList.toggle('is-open', open);
});
for (const link of siteNav.querySelectorAll('a')) link.addEventListener('click', closeMenu);
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeMenu(); });

const domainInput = document.querySelector<HTMLInputElement>('#domain-input')!;
const domainForm = document.querySelector<HTMLFormElement>('#domain-form')!;
const routeButton = document.querySelector<HTMLButtonElement>('#resolve-button')!;
const routeStatus = document.querySelector<HTMLElement>('#resolve-status')!;
const normalizedLabel = document.querySelector<HTMLElement>('#normalized-domain')!;
const cloudLink = document.querySelector<HTMLAnchorElement>('#cloud-url')!;
let currentDomain: string | null = null;

function updatePreview(): void {
  try {
    currentDomain = normalizeDomain(domainInput.value.trim());
    const alias = cloudAlias(currentDomain);
    normalizedLabel.textContent = currentDomain;
    cloudLink.href = `https://${alias}`;
    cloudLink.textContent = `https://${alias} ↗`;
    domainInput.removeAttribute('aria-invalid');
    routeButton.disabled = false;
    routeStatus.dataset.state = 'preview';
    routeStatus.textContent = 'Preview ready. Register a FlashNS record to activate this route.';
  } catch {
    currentDomain = null;
    normalizedLabel.textContent = 'Enter a valid custom name';
    cloudLink.removeAttribute('href');
    cloudLink.textContent = 'Waiting for a valid domain';
    domainInput.setAttribute('aria-invalid', 'true');
    routeButton.disabled = true;
    routeStatus.dataset.state = 'error';
    routeStatus.textContent = 'Use DNS-safe labels with no spaces, such as weare.permahub.';
  }
}

domainInput.addEventListener('input', updatePreview);
domainForm.addEventListener('submit', async event => {
  event.preventDefault();
  const fqdn = currentDomain;
  if (!fqdn) return;
  routeButton.disabled = true;
  domainInput.disabled = true;
  routeButton.textContent = 'Checking…';
  routeStatus.dataset.state = 'preview';
  routeStatus.textContent = `Checking ${fqdn} with ${apiUrl.host}…`;
  try {
    const query = new URLSearchParams({ name: fqdn, type: 'TXT' });
    const response = await fetch(new URL(`/dns-query?${query}`, apiUrl), { headers: { Accept: 'application/dns-json' }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Resolver returned HTTP ${response.status}`);
    const answer = await response.json() as { Status?: number; Answer?: { data?: string; TTL?: number }[] };
    const record = answer.Answer?.find(entry => entry.data?.includes('permahub-manifest='));
    if (answer.Status === 0 && record) {
      routeStatus.dataset.state = 'success';
      routeStatus.textContent = `Live FlashNS record confirmed · TXT · TTL ${record.TTL ?? 'active'}s`;
    } else if (answer.Status === 3 || answer.Status === 0) {
      routeStatus.dataset.state = 'error';
      routeStatus.textContent = `No active FlashNS record for ${fqdn}. The URL preview is ready; link a manifest to activate it.`;
    } else {
      routeStatus.dataset.state = 'error';
      routeStatus.textContent = 'The resolver could not confirm this name. Try again in a moment.';
    }
  } catch {
    routeStatus.dataset.state = 'error';
    routeStatus.textContent = `Could not reach ${apiUrl.host}. Check your connection and try again.`;
  } finally {
    domainInput.disabled = false;
    routeButton.disabled = !currentDomain;
    routeButton.innerHTML = 'Test live route <span aria-hidden="true">↗</span>';
  }
});

updatePreview();
