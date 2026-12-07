export {};

type SearchPage = { title: string; section: string; description: string; href: string; text: string };
type DocsIndex = { pages: SearchPage[]; legacy: { anchor: string; href: string; title: string }[] };

const indexElement = document.getElementById('docs-index');
const index: DocsIndex = JSON.parse(indexElement?.textContent || '{"pages":[],"legacy":[]}');
const search = document.querySelector<HTMLDialogElement>('#docs-search')!;
const navigation = document.querySelector<HTMLDialogElement>('#docs-navigation-dialog')!;
const query = document.querySelector<HTMLInputElement>('#docs-query')!;
const results = document.querySelector<HTMLUListElement>('#docs-search-results')!;
const status = document.querySelector<HTMLElement>('#docs-search-status')!;
const empty = document.querySelector<HTMLElement>('#docs-search-empty')!;
const announcement = document.querySelector<HTMLElement>('#docs-announcement')!;
const theme = document.querySelector<HTMLSelectElement>('#docs-theme')!;
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const isEditing = (target: EventTarget | null) => target instanceof HTMLElement && !!target.closest('input, textarea, select, [contenteditable="true"]');
let modalTrigger: HTMLElement | null = null;

function redirectLegacy() {
  if (document.body.dataset.docsPage !== 'overview') return;
  const hash = location.hash.slice(1).replace(/-title$/, '');
  const link = index.legacy.find(item => item.anchor === hash);
  if (link) location.replace(link.href + location.search);
}
redirectLegacy();
window.addEventListener('hashchange', redirectLegacy);

function highlight(element: HTMLElement, text: string, terms: string[]) {
  // Create nodes rather than interpreting a search query as HTML.
  const lower = normalize(text);
  let cursor = 0;
  while (cursor < text.length) {
    let start = -1;
    let length = 0;
    for (const term of terms) {
      const match = lower.indexOf(term, cursor);
      if (match !== -1 && (start === -1 || match < start)) { start = match; length = term.length; }
    }
    if (start === -1) { element.append(document.createTextNode(text.slice(cursor))); break; }
    element.append(document.createTextNode(text.slice(cursor, start)));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(start, start + length);
    element.append(mark);
    cursor = start + length;
  }
}

function renderResults() {
  const terms = normalize(query.value.trim()).split(/\s+/).filter(Boolean);
  const matches = index.pages.map(page => {
    const title = normalize(page.title);
    const description = normalize(page.description);
    const text = normalize(page.text);
    const score = terms.every(term => `${title} ${description} ${text}`.includes(term))
      ? terms.reduce((total, term) => total + (title.includes(term) ? 10 : description.includes(term) ? 4 : 1), 0) : -1;
    return { page, score };
  }).filter(item => item.score >= 0).sort((a, b) => b.score - a.score);
  const visible = matches.slice(0, 8);
  results.replaceChildren();
  for (const { page } of visible) {
    const li = document.createElement('li');
    const link = document.createElement('a');
    link.href = page.href;
    const section = document.createElement('small');
    section.textContent = page.section;
    const title = document.createElement('strong');
    highlight(title, page.title, terms);
    const snippet = document.createElement('p');
    let text = page.description;
    if (terms.length && !terms.every(term => normalize(`${page.title} ${text}`).includes(term))) {
      const first = Math.max(0, normalize(page.text).indexOf(terms.find(term => normalize(page.text).includes(term)) || terms[0]!));
      const from = Math.max(0, first - 45);
      text = `${from ? '…' : ''}${page.text.slice(from, from + 190)}${from + 190 < page.text.length ? '…' : ''}`;
    }
    highlight(snippet, text, terms);
    link.append(section, title, snippet);
    li.append(link);
    results.append(li);
  }
  empty.hidden = matches.length !== 0;
  status.textContent = terms.length ? `${matches.length} ${matches.length === 1 ? 'page' : 'pages'} found${matches.length > 8 ? ' · showing the first 8' : ''}` : 'Explore the documentation or search by product, task, or error.';
}

function openDialog(dialog: HTMLDialogElement, trigger?: HTMLElement) {
  if (search.open || navigation.open) return;
  modalTrigger = trigger || (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  dialog.showModal();
  if (dialog === search) { renderResults(); query.focus(); }
  else dialog.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
}
for (const dialog of [search, navigation]) {
  dialog.addEventListener('close', () => { modalTrigger?.focus(); });
  dialog.querySelector('[data-close-dialog]')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
}
document.querySelectorAll<HTMLButtonElement>('[data-open-search]').forEach(button => {
  button.hidden = false;
  button.addEventListener('click', () => openDialog(search, button));
  if (/Mac|iPhone|iPad/.test(navigator.platform)) button.querySelector('kbd')!.textContent = '⌘ K';
});
document.querySelectorAll<HTMLButtonElement>('[data-open-navigation]').forEach(button => {
  button.hidden = false;
  button.addEventListener('click', () => openDialog(navigation, button));
});
navigation.querySelectorAll('a').forEach(link => link.addEventListener('click', () => navigation.close()));
const mobile = matchMedia('(max-width: 55rem)');
mobile.addEventListener('change', event => { if (!event.matches && navigation.open) navigation.close(); });
query.addEventListener('input', renderResults);
document.querySelector('#docs-clear-search')?.addEventListener('click', () => { query.value = ''; renderResults(); query.focus(); });
search.addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229) return;
  const links = [...results.querySelectorAll<HTMLAnchorElement>('a')];
  if (event.key === 'Enter' && event.target === query && links[0]) { event.preventDefault(); links[0].click(); }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  if (!links.length) return;
  event.preventDefault();
  const current = links.indexOf(document.activeElement as HTMLAnchorElement);
  const next = event.key === 'ArrowDown' ? (current + 1) % links.length : (current <= 0 ? links.length - 1 : current - 1);
  links[next]?.focus();
});
document.addEventListener('keydown', event => {
  if (event.isComposing || event.repeat || search.open || navigation.open) return;
  const shortcut = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k';
  const slash = event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !isEditing(event.target);
  if (shortcut || slash) { event.preventDefault(); openDialog(search); }
});

try { theme.value = localStorage.getItem('permahub-theme') || 'system'; } catch { theme.value = 'system'; }
if (!['light', 'dark', 'system'].includes(theme.value)) theme.value = 'system';
theme.closest<HTMLElement>('label')!.hidden = false;
theme.addEventListener('change', () => {
  const choice = theme.value;
  if (choice === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = choice;
  try { if (choice === 'system') localStorage.removeItem('permahub-theme'); else localStorage.setItem('permahub-theme', choice); } catch { /* The selected theme still works for this page. */ }
});

for (const pre of document.querySelectorAll<HTMLPreElement>('.docs-prose pre')) {
  pre.tabIndex = 0;
  pre.setAttribute('aria-label', 'Terminal command');
  const wrapper = document.createElement('div');
  wrapper.className = 'docs-code-block';
  const toolbar = document.createElement('div');
  toolbar.className = 'docs-code-toolbar';
  const caption = document.createElement('span');
  caption.textContent = 'Terminal';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'docs-code-copy';
  button.textContent = 'Copy';
  button.setAttribute('aria-label', 'Copy command');
  const feedback = document.createElement('p');
  feedback.className = 'docs-code-feedback';
  feedback.hidden = true;
  toolbar.append(caption, button);
  pre.before(wrapper);
  wrapper.append(toolbar, pre, feedback);
  let reset: ReturnType<typeof setTimeout>;
  button.addEventListener('click', async () => {
    clearTimeout(reset);
    feedback.hidden = true;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(pre.querySelector('code')?.textContent || pre.textContent || '');
      button.textContent = 'Copied';
      announcement.textContent = 'Command copied to clipboard.';
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(pre.querySelector('code') || pre);
      selection?.removeAllRanges();
      selection?.addRange(range);
      feedback.textContent = 'Copy unavailable. The command is selected; press Ctrl+C or ⌘C to copy.';
      feedback.hidden = false;
      announcement.textContent = feedback.textContent;
    }
    reset = setTimeout(() => { button.textContent = 'Copy'; announcement.textContent = ''; }, 2500);
  });
}

const headings = [...document.querySelectorAll<HTMLElement>('.docs-prose h2[id], .docs-prose h3[id]')];
for (const heading of headings) {
  const link = document.createElement('a');
  link.className = 'docs-heading-link';
  link.href = `#${heading.id}`;
  link.setAttribute('aria-label', `Link to ${heading.textContent}`);
  link.textContent = '#';
  heading.append(link);
}
const tocLinks = [...document.querySelectorAll<HTMLAnchorElement>('[data-toc-link]')];
const sections = headings.filter(heading => heading.tagName === 'H2');
function updateToc() {
  const offset = document.querySelector<HTMLElement>('.docs-header')!.getBoundingClientRect().bottom + parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.5 + 2;
  const atBottom = window.scrollY > 0 && Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight - 1;
  const current = atBottom ? sections.at(-1) : sections.reduce<HTMLElement | undefined>((active, heading) => heading.getBoundingClientRect().top <= offset ? heading : active, undefined);
  for (const link of tocLinks) {
    if (current && link.hash === `#${current.id}`) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
let ticking = false;
window.addEventListener('scroll', () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { updateToc(); ticking = false; });
}, { passive: true });
const header = document.querySelector<HTMLElement>('.docs-header')!;
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--docs-header-offset', `${header.getBoundingClientRect().height}px`);
}).observe(header);
updateToc();
document.documentElement.classList.add('docs-enhanced');
