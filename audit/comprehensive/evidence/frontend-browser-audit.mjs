import { chromium } from '@playwright/test';
import { randomBytes, createPrivateKey, createPublicKey } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Read-only frontend audit. Requests outside loopback are blocked. Authenticated
// states are explicit API fixtures, not evidence of real backend/provider success.
// Every non-query API command is rejected by this harness. App sources are untouched.
const output = fileURLToPath(new URL('./', import.meta.url));
const web = 'http://127.0.0.1:14329';
const landing = 'http://127.0.0.1:14330';
const api = 'http://127.0.0.1:18787';
const evidence = { capturedAt: new Date().toISOString(), browser: 'Chromium via installed Playwright', web, landing, api, screenshotVisualReview: 'Unavailable: model does not declare image input', checks: [], screenshots: [], blockedExternalOrigins: [], apiCalls: [], consoleErrors: [], pageErrors: [] };
const browser = await chromium.launch({ headless: true });
const result = (name, data) => evidence.checks.push({ name, ...data });
async function capture(page, name) {
  const file = 'frontend-' + name + '.png';
  await page.screenshot({ path: output + file, fullPage: true });
  evidence.screenshots.push({ file, url: page.url(), viewport: page.viewportSize(), description: 'Genuine local browser capture; no visual review available' });
}
function instrument(page) {
  page.on('pageerror', error => evidence.pageErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') evidence.consoleErrors.push(message.text()); });
}
async function focus(page) { return page.evaluate(() => ({ tag: document.activeElement?.tagName, id: document.activeElement?.id, text: document.activeElement?.textContent?.slice(0, 100), ariaLabel: document.activeElement?.getAttribute('aria-label') })); }
async function geometry(page) {
  return page.evaluate(() => ({
    viewport: innerWidth, documentWidth: document.documentElement.scrollWidth,
    rootFontSize: getComputedStyle(document.documentElement).fontSize,
    unnamedVisibleFields: [...document.querySelectorAll('input:not([type=hidden]), select, textarea')].filter(e => e.getClientRects().length && !e.labels?.length && !e.getAttribute('aria-label') && !e.getAttribute('aria-labelledby')).map(e => ({ id: e.id, name: e.getAttribute('name') })),
  }));
}
try {
  const plain = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Asia/Ho_Chi_Minh' });
  await plain.route('**/*', route => {
    const u = new URL(route.request().url());
    if (['127.0.0.1', 'localhost'].includes(u.hostname)) return route.continue();
    evidence.blockedExternalOrigins.push(u.origin); return route.abort();
  });
  const page = await plain.newPage(); instrument(page);
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme });
    for (const [name, url] of [['landing', landing], ...['overview', 'buckets', 'sites', 'fullstack', 'appforge', 'settings', 'create?kind=sites'].map(x => [x.split('?')[0], web + '/' + x])]) {
      await page.goto(url); await page.locator('#landing-title,#page-title').waitFor();
      for (const width of [320, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        result('disconnected responsive', { page: name, theme, width, ...await geometry(page) });
        if (theme === 'light' && [320, 1440].includes(width) && ['landing', 'overview'].includes(name)) await capture(page, name + '-' + width);
      }
    }
  }
  await page.goto(web + '/overview'); await page.setViewportSize({ width: 320, height: 900 });
  for (const id of ['navigation-open', 'find-open', 'identity-open']) {
    await page.locator('#' + id).focus(); await page.keyboard.press('Enter');
    const containment = [];
    for (let i = 0; i < 12; i++) { containment.push(await page.locator('dialog[open]').evaluate(d => ({ inside: d.contains(document.activeElement), activeTag: document.activeElement?.tagName }))); await page.keyboard.press('Tab'); }
    await page.keyboard.press('Escape'); result('native modal keyboard', { id, containment, restoredFocus: await focus(page) });
  }
  await page.locator('#identity-open').click(); await page.locator('#identity-dialog [data-account-login]').click();
  await page.waitForFunction(() => document.getElementById('account-login-status')?.textContent === 'Failed to fetch');
  result('unavailable local API sign-in', { message: await page.locator('#account-login-status').textContent(), visible: await page.locator('#account-login-status').isVisible(), focus: await focus(page) });
  await capture(page, 'sign-in-network-error-320'); await page.keyboard.press('Escape');
  await plain.close();

  const seed = randomBytes(32), privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  const identity = { version: 1, algorithm: 'ed25519', private_key: seed.toString('hex'), public_key: createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex') };
  const now = Math.floor(Date.now() / 1000);
  const projects = [['sites', 'site'], ['fullstack', 'svc'], ['appforge', 'app'], ['bucket', 'bucket']].map(([kind, slug]) => ({ id: 'p_' + slug, workspace_id: 'w_one', slug: 'audit-' + slug, kind, version: 1, status: 'active' }));
  const resource = p => ({ id: 'r_' + p.kind, name: 'Audit ' + p.kind, version: 1, status: 'active', created_at: now, updated_at: now });
  let serviceFails = true, queryDelay = 0;
  const fixture = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Asia/Ho_Chi_Minh' });
  await fixture.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(u.hostname)) { evidence.blockedExternalOrigins.push(u.origin); return route.abort(); }
    if (u.origin !== api) return route.continue();
    const path = u.pathname; evidence.apiCalls.push(path);
    if (!path.endsWith('/query')) return route.fulfill({ status: 503, json: { error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Audit blocks commands' } } });
    const p = route.request().postDataJSON().payload;
    if (path === '/api/v2/services/query' && serviceFails) return route.fulfill({ status: 503, json: { error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Explicit UI audit fixture: service query unavailable' } } });
    if (queryDelay && ['/api/v2/sites/query', '/api/v2/services/query', '/api/v2/bucket/query', '/api/v2/appforge/apps/query'].includes(path)) await new Promise(resolve => setTimeout(resolve, queryDelay));
    let data = { items: [], next_cursor: null, observed_at: now };
    if (path === '/api/v2/identity/query') data = { account: { id: 'acct_' + identity.public_key, status: 'active', auth_version: 1 }, keys: [] };
    else if (path === '/api/v2/workspaces/query') data.items = [{ id: 'w_one', name: 'Audit One', version: 1 }, { id: 'w_two', name: 'Audit Two', version: 1 }];
    else if (path === '/api/v2/projects/query') data.items = projects;
    else if (path === '/api/v2/access/query') data = { scope: p.scope, resource_id: p.resource_id, role: 'owner', version: 1, members: [], invitations: [], pending_promotions: [] };
    else if (['/api/v2/sites/query', '/api/v2/services/query', '/api/v2/appforge/apps/query', '/api/v2/bucket/query'].includes(path)) data.items = projects.filter(x => x.id === p.project_id).map(resource);
    else if (path === '/api/v2/generations/query') data.items = [{ id: 'g_verified', state: 'verified', version: 1, verified_at: now, resource_id: 'r_sites' }];
    else if (path === '/api/v2/sites/releases/query') data.items = [{ id: 'rel_one', label: 'v1', generation_id: 'g_verified', verified_at: now }];
    else if (path === '/api/v2/sites/channels/query') data.items = [{ id: 'chan_main', branch: 'main', active_release_id: 'rel_one', version: 1 }];
    return route.fulfill({ json: data });
  });
  const connected = await fixture.newPage(); instrument(connected);
  await connected.goto(web + '/overview'); await connected.locator('#identity-open').click();
  await connected.locator('#key-file').setInputFiles({ name: 'audit-generated-key.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(identity)) });
  await connected.locator('#key-import-submit').click(); await connected.locator('#account-dialog').waitFor(); await connected.locator('#connect-form button').click();
  await connected.waitForFunction(() => document.querySelector('#account-state')?.textContent?.startsWith('Connected'));
  await connected.getByRole('button', { name: 'Close workspace settings', exact: true }).click();
  await connected.locator('[data-resource-index=all]').getByRole('button', { name: 'Retry resources' }).waitFor();
  result('partial service failure cold index [API fixture]', { resourceLinks: await connected.locator('[data-resource-index=all] [data-resource-open]').count(), text: await connected.locator('[data-resource-index=all]').innerText(), fixtureSuccess: 'sites, appforge, bucket return valid rows; services query returns 503' });
  await capture(connected, 'partial-service-failure');
  serviceFails = false; queryDelay = 400;
  await connected.locator('[data-resource-index=all]').getByRole('button', { name: 'Retry resources' }).click();
  result('loading [API fixture]', { ariaBusy: await connected.locator('[data-resource-index=all]').getAttribute('aria-busy'), text: await connected.locator('[data-resource-index=all]').innerText() });
  await connected.waitForFunction(() => document.querySelectorAll('[data-resource-index=all] [data-resource-open]').length === 4); queryDelay = 0;
  result('retry recovers [API fixture]', { resources: await connected.locator('[data-resource-index=all] [data-resource-open]').allTextContents() });
  await connected.locator('#resource-search-all').fill('no-such-resource');
  result('empty filter [API fixture]', { text: await connected.locator('[data-resource-index=all]').innerText() });
  await connected.locator('[data-resource-index=all]').getByRole('button', { name: 'Clear filters' }).click();
  const star = connected.locator('[data-resource-index=all] .star-button').first();
  await star.focus(); const beforeStar = await focus(connected); await connected.keyboard.press('Space');
  result('star keyboard focus [API fixture]', { before: beforeStar, after: await focus(connected), selectedStar: await connected.locator('[data-resource-index=all] .star-button').first().getAttribute('aria-pressed') });
  for (const width of [320, 768, 1199, 1200]) {
    await connected.setViewportSize({ width, height: 900 });
    result('connected workspace access [API fixture]', { width, visibleAccountOpeners: await connected.locator('[data-account-open]:visible').count(), visibleWorkspaceSelector: await connected.locator('#workspace-select').isVisible(), sidebarVisible: await connected.locator('.sidebar').isVisible() });
  }
  await connected.setViewportSize({ width: 320, height: 900 }); await connected.locator('#navigation-open').click();
  result('connected mobile menu [API fixture]', { text: await connected.locator('#navigation-dialog').innerText(), visibleAccountOpeners: await connected.locator('[data-account-open]:visible').count() });
  await capture(connected, 'connected-mobile-menu'); await connected.keyboard.press('Escape');
  await connected.locator('#identity-open').click();
  result('connected mobile identity options [API fixture]', { text: await connected.locator('#identity-dialog').innerText(), visibleAccountOpeners: await connected.locator('[data-account-open]:visible').count() });
  await connected.keyboard.press('Escape');
  await connected.setViewportSize({ width: 1440, height: 1000 });
  await connected.locator('.sidebar a[data-route=sites]').click(); await connected.waitForFunction(() => document.querySelector('[data-product=sites] [data-publish-open]'));
  await connected.locator('[data-publish-open]').click(); await connected.waitForFunction(() => !document.querySelector('#publication-next')?.disabled);
  await connected.locator('#publication-next').click(); await connected.locator('#publication-label').fill('Audit release'); await connected.locator('#publication-next').click();
  result('publication review focus [API fixture]', { focus: await focus(connected), confirmationChecked: await connected.locator('#publication-confirm').isChecked(), review: await connected.locator('#publication-review').innerText() });
  await capture(connected, 'publication-review');
  await connected.keyboard.press('Tab'); result('Tab after entering review [API fixture]', { focus: await focus(connected) });
  await connected.locator('#publication-next').click();
  result('publish without checkbox error [API fixture]', { error: await connected.locator('#publication-form [data-form-error]').innerText(), confirmationAriaInvalid: await connected.locator('#publication-confirm').getAttribute('aria-invalid'), errorFocus: await focus(connected) });
  await connected.locator('.sidebar .nav-item[data-route=overview]').click();
  await connected.locator('#find-open').click(); await connected.locator('#find-query').fill('Static Sites');
  const composing = await connected.locator('#find-query').evaluate(input => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
  result('IME composing Enter in Find [synthetic key on actual UI]', { eventNotCancelled: composing, dialogOpen: await connected.locator('#find-dialog').evaluate(d => d.open), pathname: new URL(connected.url()).pathname });
  await connected.locator('.sidebar a[data-route=appforge]').click();
  const editor = connected.locator('[data-product-command=draft]'); await editor.locator('..').locator('summary').first().click();
  await editor.locator('[data-reference-add]').click(); await editor.locator('[data-reference-add]').click();
  const remove = editor.locator('[data-reference-row] button').first(); await remove.focus(); await connected.keyboard.press('Space');
  result('remove reference [API fixture]', { focus: await focus(connected), legends: await editor.locator('legend').allTextContents(), removeLabels: await editor.locator('[data-reference-row] button').evaluateAll(items => items.map(e => e.getAttribute('aria-label'))) });
  for (const theme of ['light', 'dark']) {
    await connected.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const width of [320, 768, 1440]) { await connected.setViewportSize({ width, height: 1000 }); result('connected editor responsive [API fixture]', { theme, width, ...await geometry(connected) }); }
  }
  await capture(connected, 'appforge-references-1440');
  for (const mode of ['root text 200%', 'WCAG text spacing']) {
    const style = await connected.addStyleTag({ content: mode === 'root text 200%' ? 'html { font-size:200% !important; }' : '* { line-height:1.5 !important;letter-spacing:.12em !important;word-spacing:.16em !important;} p{margin-bottom:2em !important;}' });
    for (const width of [320, 768]) { await connected.setViewportSize({ width, height: 1000 }); result('connected editor text adaptation [API fixture]', { mode, width, ...await geometry(connected) }); }
    await style.evaluate(e => e.remove());
  }
  await fixture.close();
} finally {
  await browser.close();
  await writeFile(output + 'frontend-browser-evidence.json', JSON.stringify(evidence, null, 2) + String.fromCharCode(10));
}
console.log(JSON.stringify({ checks: evidence.checks.length, screenshots: evidence.screenshots.length, pageErrors: evidence.pageErrors, output: output + 'frontend-browser-evidence.json' }));
