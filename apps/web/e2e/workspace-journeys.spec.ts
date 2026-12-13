import { expect, test, type Page, type Request } from '@playwright/test';
import { createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

// Successful metadata journeys use the configured local Worker and a fresh identity.
// route.fulfill calls are confined to tests explicitly titled [failure fixture].
// Their provider-looking records are UI test inputs, never live provider evidence.
const products = {
  bucket: { route: 'buckets', path: 'bucket', action: 'bucket.create', title: 'Bucket' },
  sites: { route: 'sites', path: 'sites', action: 'sites.create', title: 'Static Sites' },
  fullstack: { route: 'fullstack', path: 'services', action: 'services.create', title: 'Fullstack' },
  appforge: { route: 'appforge', path: 'appforge/apps', action: 'appforge.apps.create', title: 'AppForge' },
} as const;
type Kind = keyof typeof products;
type Identity = { version: 1; algorithm: 'ed25519'; private_key: string; public_key: string };
type Command = { resource_id: string; resource_version: number; operation_id: string; status: string };

function identity(): Identity {
  const seed = randomBytes(32);
  const privateKey = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]),
    format: 'der',
    type: 'pkcs8',
  });
  return {
    version: 1,
    algorithm: 'ed25519',
    private_key: seed.toString('hex'),
    public_key: createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'),
  };
}
function isPath(request: Request, path: string) {
  return new URL(request.url()).pathname === path;
}
async function openAccount(page: Page) {
  if (!(await page.locator('#account-dialog').isVisible())) {
    await page.locator('.sidebar [data-account-open]').click();
  }
  await expect(page.locator('#account-dialog')).toBeVisible();
}
async function closeAccount(page: Page) {
  if (await page.locator('#account-dialog').isVisible()) {
    await page.getByRole('button', { name: 'Close workspace settings', exact: true }).click();
  }
}
async function loadIdentity(page: Page, key: Identity) {
  await page.locator('#identity-open').click();
  await page.locator('#key-file').setInputFiles({
    name: 'browser-fixture-identity.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(key)),
  });
  await page.locator('#key-import-submit').click();
  await expect(page.locator('#identity-dialog')).not.toBeVisible();
}
async function claim(page: Page) {
  const key = identity();
  await page.goto('/overview');
  await loadIdentity(page, key);
  await openAccount(page);
  await page.locator('#claim-details > summary').click();
  const claimed = page.waitForResponse((response) => isPath(response.request(), '/api/v2/accounts/claim'));
  await page.locator('#claim-form [name=workspace_name]').fill('Browser journey workspace');
  await page.locator('#claim-form button').click();
  const response = await claimed;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toMatchObject({
    action: 'accounts.claim',
    environment: 'local',
    payload: { legacy_owner: `ed25519:${key.public_key}`, expected_version: 0 },
  });
  await expect(page.locator('#account-state')).toContainText(`Connected acct_${key.public_key}`);
  await expect(page.locator('#workspace-select option')).toHaveCount(1);
  await closeAccount(page);
  return key;
}
async function overview(page: Page) {
  await page.locator('.sidebar .nav-item[data-route=overview]').click();
  await expect(page.locator('[data-surface=overview]')).toBeVisible();
}
async function configureCreate(
  page: Page,
  kind: Kind,
  name: string,
  slug = `${kind}-${randomBytes(4).toString('hex')}`,
) {
  await overview(page);
  await page.locator('.page-heading [data-create-open]').click();
  await expect(page.locator('[data-surface=create]')).toBeVisible();
  if (await page.locator('#create-kind-picker').isVisible()) await page.locator(`[data-create-kind=${kind}]`).click();
  await expect(page.locator('#guided-create-form')).toBeVisible();
  await expect(page.locator('#create-resource-title')).toContainText(
    products[kind].title === 'Static Sites' ? 'Site' : products[kind].title,
  );
  await page.locator('#create-slug').fill(slug);
  await page.locator('#create-resource-name').fill(name);
  return slug;
}
async function guidedCreate(page: Page, kind: Kind, name: string) {
  const slug = await configureCreate(page, kind, name);
  const projectResult = page.waitForResponse((response) => isPath(response.request(), '/api/v2/projects'));
  const resourceResult = page.waitForResponse((response) =>
    isPath(response.request(), `/api/v2/${products[kind].path}`),
  );
  await page.locator('#guided-create-submit').click();
  const projectResponse = await projectResult;
  const resourceResponse = await resourceResult;
  expect(projectResponse.status()).toBe(201);
  expect(resourceResponse.status()).toBe(201);
  const project = (await projectResponse.json()) as Command;
  const resource = (await resourceResponse.json()) as Command;
  expect(project.status).toBe('succeeded');
  expect(resource.status).toBe('succeeded');
  expect(projectResponse.request().postDataJSON()).toMatchObject({
    action: 'projects.create',
    environment: 'local',
    payload: { kind, slug },
  });
  expect(resourceResponse.request().postDataJSON()).toMatchObject({
    action: products[kind].action,
    environment: 'local',
    payload: { project_id: project.resource_id, name, expected_version: project.resource_version },
  });
  await expect(page).toHaveURL(new RegExp(`/${products[kind].route}\\?`));
  const url = new URL(page.url());
  expect(url.searchParams.get('project')).toBe(project.resource_id);
  expect(url.searchParams.get('resource')).toBe(resource.resource_id);
  expect(url.searchParams.get('workspace')).toBeTruthy();
  await expect(page.locator(`[data-project-context=${kind}]`)).toHaveValue(project.resource_id);
  await expect(page.locator(`[data-product=${kind}] [data-resource-select]`)).toHaveValue(resource.resource_id);
  return { project, resource, workspaceId: url.searchParams.get('workspace')!, slug };
}
function index(page: Page, kind: Kind | 'all' = 'all') {
  return page.locator(`[data-resource-index=${kind}]`);
}
function resourceLink(page: Page, name: string, kind: Kind | 'all' = 'all') {
  return index(page, kind).locator('a[data-resource-open]').filter({ hasText: name });
}

test('[local Worker] responsive light/dark matrix, keyboard dialogs and text adaptations on the actual UI', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  await claim(page);
  await guidedCreate(page, 'sites', 'Responsive Site');
  await guidedCreate(page, 'fullstack', 'Responsive Preview service');
  await guidedCreate(page, 'appforge', 'Responsive application');
  const landing = await context.newPage();
  const measurements: Record<string, unknown>[] = [];
  const routes = ['overview', 'sites', 'fullstack', 'appforge', 'settings', 'create'] as const;
  async function route(destination: (typeof routes)[number]) {
    if (destination === 'create') {
      await page.locator('.page-heading [data-create-open]').click();
      if (await page.locator('#create-kind-picker').isVisible()) await page.locator('[data-create-kind=sites]').click();
      await expect(page.locator('#guided-create-form')).toBeVisible();
    } else {
      if (await page.locator('#navigation-open').isVisible()) {
        await page.locator('#navigation-open').click();
        await page.locator(`#navigation-dialog a[data-route=${destination}]`).click();
        await expect(page.locator('#navigation-dialog')).not.toBeVisible();
      } else await page.locator(`.sidebar .nav-item[data-route=${destination}]`).click();
      await expect(page.locator(`[data-surface=${destination}]`)).toBeVisible();
    }
    if (destination === 'appforge') {
      const details = page.locator('[data-product=appforge] [data-product-command=draft]').locator('..');
      if ((await details.getAttribute('open')) === null) await details.locator('summary').first().click();
      await expect(page.locator('[data-reference-editor]')).toBeVisible();
    }
  }
  async function inspect(target: Page, surface: string, width: number, theme: string, textMode = 'default') {
    const result = await target.evaluate(() => {
      const ids = new Map<string, number>();
      for (const item of document.querySelectorAll('[id]')) ids.set(item.id, (ids.get(item.id) ?? 0) + 1);
      return {
        viewport: innerWidth,
        documentWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
        duplicateIds: [...ids].filter(([, count]) => count > 1).map(([id]) => id),
        rootFontSize: getComputedStyle(document.documentElement).fontSize,
        bodyFontSize: getComputedStyle(document.body).fontSize,
      };
    });
    measurements.push({ surface, width, theme, textMode, ...result });
    const label = `${surface} ${width}px ${theme} ${textMode}`;
    expect
      .soft(result.documentWidth, `${label}: document must reflow without horizontal scrolling`)
      .toBeLessThanOrEqual(result.viewport + 1);
    expect.soft(result.duplicateIds, `${label}: IDs must identify exactly one element`).toEqual([]);
  }
  for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await route('settings');
    await page.locator('#theme-select').selectOption(theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await landing.emulateMedia({ colorScheme: theme });
    await landing.goto('/');
    await expect(landing.locator('#landing-title')).toBeVisible();
    await expect(landing.locator('html')).toHaveAttribute('data-theme', theme);
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await landing.setViewportSize({ width, height: 1000 });
      await inspect(landing, 'landing', width, theme);
      if (theme === 'light' && (width === 320 || width === 1440))
        await landing.screenshot({
          path: `/tmp/opencode/permahub-v2-landing-${width === 1440 ? 'desktop' : '320'}.png`,
          fullPage: true,
        });
      for (const destination of routes) {
        await route(destination);
        await inspect(page, destination, width, theme);
        if (theme === 'light' && (width === 320 || width === 1440)) {
          if (destination === 'overview')
            await page.screenshot({
              path: `/tmp/opencode/permahub-v2-overview-${width === 1440 ? 'desktop' : '320'}.png`,
              fullPage: true,
            });
          if (destination === 'sites')
            await page
              .locator('[data-product=sites]')
              .screenshot({ path: `/tmp/opencode/permahub-v2-site-summary-${width === 1440 ? 'desktop' : '320'}.png` });
          if (destination === 'appforge')
            await page.locator('[data-product-command=draft]').screenshot({
              path: `/tmp/opencode/permahub-v2-appforge-editor-${width === 1440 ? 'desktop' : '320'}.png`,
            });
        }
      }
    }
  }
  await page.setViewportSize({ width: 320, height: 900 });
  await route('overview');
  for (const [openerId, dialogId] of [
    ['navigation-open', 'navigation-dialog'],
    ['find-open', 'find-dialog'],
    ['identity-open', 'identity-dialog'],
  ] as const) {
    const opener = page.locator(`#${openerId}`),
      dialog = page.locator(`#${dialogId}`);
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    for (let index = 0; index < 3; index++) {
      expect
        .soft(
          await dialog.evaluate((item) => item.contains(document.activeElement)),
          `${dialogId}: keyboard focus remains inside the native modal`,
        )
        .toBe(true);
      await page.keyboard.press('Tab');
    }
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(opener).toBeFocused();
  }
  await page.locator('#find-open').click();
  await page.locator('#find-query').fill('Responsive Site');
  await expect(page.locator('#find-results a[data-resource-open]')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.locator('#find-dialog')).not.toBeVisible();
  await expect(page.locator('#page-title')).toHaveText('Static Sites');
  await page.setViewportSize({ width: 1440, height: 1000 });
  const accountOpener = page.locator('.sidebar [data-account-open]');
  await accountOpener.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#account-dialog')).toBeVisible();
  expect
    .soft(
      await page.locator('#account-dialog').evaluate((item) => item.contains(document.activeElement)),
      'account dialog receives focus',
    )
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#account-dialog')).not.toBeVisible();
  await expect(accountOpener).toBeFocused();
  for (const textMode of ['root text 200%', 'WCAG text spacing']) {
    const content =
      textMode === 'root text 200%'
        ? 'html { font-size: 200% !important; }'
        : '* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; } p { margin-bottom: 2em !important; }';
    const style = await page.addStyleTag({ content });
    const landingStyle = await landing.addStyleTag({ content });
    for (const width of [320, 768]) {
      await page.setViewportSize({ width, height: 1000 });
      await landing.setViewportSize({ width, height: 1000 });
      await inspect(landing, 'landing', width, 'dark', textMode);
      for (const destination of ['overview', 'sites', 'appforge', 'create'] as const) {
        await route(destination);
        await inspect(page, destination, width, 'dark', textMode);
      }
    }
    await style.evaluate((item) => item.remove());
    await landingStyle.evaluate((item) => item.remove());
  }
  await writeFile('/tmp/opencode/permahub-v2-ui-matrix.json', `${JSON.stringify(measurements, null, 2)}\n`);
  await test.info().attach('actual-ui-responsive-matrix', {
    body: Buffer.from(JSON.stringify(measurements, null, 2)),
    contentType: 'application/json',
  });
  await landing.close();
});

for (const kind of Object.keys(products) as Kind[]) {
  test(`[local Worker] guided ${kind} creation selects the actual project and resource`, async ({ page }) => {
    await claim(page);
    const name = `Journey ${kind} ${randomBytes(3).toString('hex')}`;
    const created = await guidedCreate(page, kind, name);
    await expect(resourceLink(page, name, kind)).toBeVisible();
    await overview(page);
    await expect(resourceLink(page, name)).toBeVisible();
    const href = await resourceLink(page, name).getAttribute('href');
    expect(href).toContain(`resource=${created.resource.resource_id}`);
    await resourceLink(page, name).click();
    await expect(page.locator(`[data-product=${kind}] [data-resource-evidence]`)).toContainText(name);
  });
}

test('[local Worker] resource search, product filter, grid, find and memory-only favorites use real resources', async ({
  page,
}) => {
  await claim(page);
  const bucketName = 'Journey archive';
  const siteName = 'Journey documentation';
  await guidedCreate(page, 'bucket', bucketName);
  const site = await guidedCreate(page, 'sites', siteName);
  await overview(page);
  const all = index(page);
  await expect(all.locator('a[data-resource-open]')).toHaveCount(2);
  await all.locator('[data-index-search]').fill('DOCUMENTATION');
  await expect(all.locator('a[data-resource-open]')).toHaveCount(1);
  await expect(resourceLink(page, siteName)).toBeVisible();
  await all.locator('[data-index-search]').fill('');
  await all.locator('[data-index-filter]').selectOption('bucket');
  await expect(resourceLink(page, bucketName)).toBeVisible();
  await expect(resourceLink(page, siteName)).toHaveCount(0);
  await all.locator('[data-index-filter]').selectOption('all');
  await all.locator('[data-index-view=grid]').click();
  await expect(all.locator('[data-index-results]')).toHaveAttribute('data-view', 'grid');
  await expect(all.locator('[data-index-view=grid]')).toHaveAttribute('aria-pressed', 'true');
  await all.locator('[data-index-search]').fill('no matching fixture resource');
  await expect(all.locator('a[data-resource-open]')).toHaveCount(0);
  await all.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(all.locator('[data-index-search]')).toHaveValue('');
  await expect(all.locator('a[data-resource-open]')).toHaveCount(2);
  await all.getByRole('button', { name: `Star ${siteName}`, exact: true }).click();
  await expect(all.getByRole('button', { name: `Unstar ${siteName}`, exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const favorite = all.locator('.star-button:focus');
  await expect(favorite).toHaveAccessibleName(`Unstar ${siteName}`);
  await page.keyboard.press('Space');
  await expect(favorite).toHaveAccessibleName(`Star ${siteName}`);
  await expect(favorite).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Space');
  await expect(page.locator('#starred-resources')).toContainText(siteName);
  await page.locator('#starred-resources a').filter({ hasText: siteName }).click();
  await expect(page.locator('[data-product=sites] [data-resource-select]')).toHaveValue(site.resource.resource_id);
  await page.locator('#find-open').click();
  await page.locator('#find-query').fill(bucketName);
  for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
    await page.locator('#find-query').dispatchEvent('keydown', { key: 'Enter', ...ime });
    await expect(page.locator('#find-query')).toBeFocused();
  }
  await expect(page.locator('#find-results')).toContainText(bucketName);
  await page
    .locator('#find-results')
    .getByRole('link', { name: new RegExp(bucketName) })
    .click();
  await expect(page.locator('#find-dialog')).not.toBeVisible();
  await expect(page.locator('#page-title')).toHaveText('Bucket');
  await expect(page.locator('[data-product=bucket] [data-resource-evidence]')).toContainText(bucketName);
  await page.reload();
  await expect(page.locator('#signing-context')).toHaveText('Sign in to your account');
  await expect(page.locator('#starred-section')).not.toBeVisible();
  await expect(page.locator('#connect-form button[type=submit]')).toBeDisabled();
});

test('[local Worker] resource deep links restore after explicit reconnect and Back retains selected scope', async ({
  page,
}) => {
  const key = await claim(page);
  const bucket = await guidedCreate(page, 'bucket', 'Back navigation archive');
  await overview(page);
  await resourceLink(page, 'Back navigation archive').click();
  const bucketUrl = page.url();
  await overview(page);
  await page.locator('.sidebar [data-route=activity]').click();
  await expect(page.locator('#page-title')).toHaveText('Activity');
  await page.goBack();
  await expect(page.locator('#page-title')).toHaveText('Overview');
  await page.goBack();
  await expect(page).toHaveURL(bucketUrl);
  await expect(page.locator('#page-title')).toHaveText('Bucket');
  await expect(page.locator('[data-product=bucket] [data-resource-select]')).toHaveValue(bucket.resource.resource_id);
  await page.reload();
  await expect(page.locator('#connect-form button[type=submit]')).toBeDisabled();
  await expect(page.locator('[data-product=bucket] [data-product-command=create] button')).toBeDisabled();
  await loadIdentity(page, key);
  await openAccount(page);
  await page.locator('#connect-form button[type=submit]').click();
  await expect(page.locator('#account-state')).toContainText(`Connected acct_${key.public_key}`);
  await closeAccount(page);
  await expect(page.locator('[data-project-context=bucket]')).toHaveValue(bucket.project.resource_id);
  await expect(page.locator('[data-product=bucket] [data-resource-select]')).toHaveValue(bucket.resource.resource_id);
  const storage = await page.evaluate(() =>
    JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, url: location.href }),
  );
  expect(storage).not.toContain(key.private_key);
});

test('[local Worker] matching product project selection changes resources without leaking the previous scope', async ({
  page,
}) => {
  await claim(page);
  const first = await guidedCreate(page, 'bucket', 'First project archive');
  const second = await guidedCreate(page, 'bucket', 'Second project archive');
  const picker = page.locator('[data-project-context=bucket]');
  await picker.selectOption(first.project.resource_id);
  await expect(page.locator('[data-product=bucket] [data-resource-select]')).toHaveValue(first.resource.resource_id);
  await expect(resourceLink(page, 'First project archive', 'bucket')).toBeVisible();
  await expect(page.locator('[data-product=bucket] [data-resource-evidence]')).not.toContainText(
    'Second project archive',
  );
  await picker.selectOption(second.project.resource_id);
  await expect(page.locator('[data-product=bucket] [data-resource-select]')).toHaveValue(second.resource.resource_id);
  await expect(page.locator('[data-product=bucket] [data-resource-evidence]')).toContainText('Second project archive');
});

test('[local Worker] public owner explorer needs no signing key and never connects a private account', async ({
  page,
}) => {
  const owner = `ed25519:${identity().public_key}`;
  const requests: Request[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/')) requests.push(request);
  });
  await page.goto('/buckets');
  await page
    .locator('details')
    .filter({ has: page.locator('#owner-form') })
    .locator('summary')
    .first()
    .click();
  await page.locator('#owner').fill(owner);
  await page.locator('#owner-form button[type=submit]').click();
  await expect(page.locator('#notice')).toContainText('Public owner records loaded');
  await expect(page.locator('#repositories')).toContainText('No repositories');
  await expect(page.locator('#signing-context')).toHaveText('Sign in to your account');
  await expect(page.locator('#connect-form button[type=submit]')).toBeDisabled();
  expect(new URL(page.url()).searchParams.get('owner')).toBe(owner);
  expect(requests).toHaveLength(3);
  expect(
    requests.every((request) => request.method() === 'GET' && new URL(request.url()).pathname.startsWith('/api/v1/')),
  ).toBe(true);
  await page.locator('.sidebar [data-route=sites]').click();
  await expect(page.locator('#deployment-list')).toContainText('No static deployments');
  await expect(page.locator('#binding-submit')).toBeDisabled();
});

test('[local Worker] public explorer Back keeps the independently connected private workspace', async ({ page }) => {
  const key = await claim(page);
  await guidedCreate(page, 'bucket', 'Private archive survives explorer Back');
  await overview(page);
  const privateUrl = page.url();
  await page.locator('.sidebar [data-route=buckets]').click();
  await page
    .locator('details')
    .filter({ has: page.locator('#owner-form') })
    .locator('summary')
    .first()
    .click();
  await page.locator('#owner').fill(`ed25519:${identity().public_key}`);
  await page.locator('#owner-form button[type=submit]').click();
  await expect(page.locator('#notice')).toContainText('Public owner records loaded');
  await page.goBack();
  await expect(page).toHaveURL(privateUrl);
  await expect(page.locator('#account-state')).toContainText(`Connected acct_${key.public_key}`);
  await expect(page.locator('#signing-context')).toHaveText('Account connected');
  await expect(resourceLink(page, 'Private archive survives explorer Back')).toBeVisible();
});

test('[local Worker] Advanced creation replaces the old project route before workspace observers run', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await claim(page);
  await guidedCreate(page, 'bucket', 'Previously selected archive');
  for (const kind of Object.keys(products) as Kind[]) {
    await openAccount(page);
    const form = page.locator('#project-create-form');
    const details = form.locator('..');
    if ((await details.getAttribute('open')) === null) await details.locator('summary').click();
    await form.locator('[name=slug]').fill(`${kind}-${randomBytes(4).toString('hex')}`);
    await form.locator('[name=kind]').selectOption(kind);
    const created = page.waitForResponse((response) => isPath(response.request(), '/api/v2/projects'));
    await form.locator('button[type=submit]').click();
    const response = await created;
    expect(response.status()).toBe(201);
    const result = (await response.json()) as Command;
    await expect(page.locator('#project-select')).toHaveValue(result.resource_id);
    await expect.poll(() => new URL(page.url()).searchParams.get('project')).toBe(result.resource_id);
    expect(new URL(page.url()).searchParams.has('resource')).toBe(false);
    await closeAccount(page);
    await page.locator(`.sidebar [data-route=${products[kind].route}]`).click();
    await expect(page.locator(`[data-project-context=${kind}]`)).toHaveValue(result.resource_id);
    await expect(
      page.locator(`[data-product=${kind}] [data-product-command=create] button[type=submit]`),
    ).toBeEnabled();
    // Refresh emits more workspace events, which must keep the new context selected.
    await openAccount(page);
    const refreshed = page.waitForResponse((reply) => isPath(reply.request(), '/api/v2/projects/query'));
    await page.locator('#workspace-refresh').click();
    await refreshed;
    await expect(page.locator('#project-select')).toHaveValue(result.resource_id);
    await closeAccount(page);
  }
});

test('[local Worker] Advanced slug validation identifies its field and recovers with a valid project', async ({
  page,
}) => {
  await claim(page);
  await openAccount(page);
  const form = page.locator('#project-create-form');
  await form.locator('..').locator('summary').click();
  const slug = form.locator('[name=slug]');
  const writes: Request[] = [];
  page.on('request', (request) => {
    if (isPath(request, '/api/v2/projects')) writes.push(request);
  });
  for (const value of ['', 'Uppercase', 'has spaces', '-leading', 'trailing-']) {
    await slug.fill(value);
    await form.locator('button[type=submit]').click();
    const error = form.locator('[data-form-error]');
    await expect(error).toContainText('lowercase project slug');
    await expect(page.locator('#account-feedback')).toContainText('lowercase project slug');
    await expect(error).toBeFocused();
    await expect(slug).toHaveAttribute('aria-invalid', 'true');
    await expect(slug).toHaveAttribute('aria-describedby', (await error.getAttribute('id')) as string);
    expect(writes).toHaveLength(0);
  }
  await slug.fill(`valid-${randomBytes(4).toString('hex')}`);
  const created = page.waitForResponse((response) => isPath(response.request(), '/api/v2/projects'));
  await form.locator('button[type=submit]').click();
  expect((await created).status()).toBe(201);
  await expect(form.locator('[data-form-error]')).not.toBeVisible();
  await expect(slug).not.toHaveAttribute('aria-invalid');
  await expect(slug).not.toHaveAttribute('aria-describedby');
  expect(writes).toHaveLength(1);
});

test('[local Worker] guided validation focuses its field error and Back returns to product choice', async ({
  page,
}) => {
  await claim(page);
  const commands: Request[] = [];
  page.on('request', (request) => {
    if (isPath(request, '/api/v2/projects')) commands.push(request);
  });
  await configureCreate(page, 'bucket', 'Valid resource name', 'Invalid slug with spaces');
  await page.locator('#guided-create-submit').click();
  const error = page.locator('#guided-create-form [data-form-error]');
  await expect(error).toContainText('lowercase project slug');
  await expect(error).toBeFocused();
  await expect(page.locator('#create-slug')).toHaveAttribute('aria-invalid', 'true');
  expect(commands).toHaveLength(0);
  // Shared contract validation must still identify the field if native pattern
  // validation is unavailable or bypassed by a browser integration.
  await page.locator('#create-slug').evaluate((field) => field.removeAttribute('pattern'));
  await page.locator('#guided-create-submit').click();
  await expect(error).toContainText('lowercase project slug');
  await expect(page.locator('#create-slug')).toHaveAttribute('aria-invalid', 'true');
  expect(commands).toHaveLength(0);
  await page.locator('#create-slug').fill('valid-project');
  await page.locator('#create-resource-name').fill('   ');
  await page.locator('#guided-create-submit').click();
  await expect(error).toContainText('Enter a name');
  await expect(page.locator('#create-resource-name')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#create-slug')).not.toHaveAttribute('aria-invalid');
  expect(commands).toHaveLength(0);
  await page.locator('#create-back').click();
  await expect(page.locator('#create-kind-picker')).toBeVisible();
  await expect(page.locator('#guided-create-form')).not.toBeVisible();
  await page.locator('[data-create-kind=appforge]').click();
  await expect(page.locator('#create-resource-title')).toContainText('AppForge');
  await expect(page.locator('#guided-create-form [data-form-error]')).not.toBeVisible();
});

test('[local Worker] guided creation ignores a stale invalid slug when using an existing project', async ({ page }) => {
  await claim(page);
  const existing = await guidedCreate(page, 'bucket', 'Existing project archive');
  await configureCreate(page, 'bucket', 'Second archive in the same project', 'Invalid stale slug');
  await page.locator('#create-project-choice').selectOption(existing.project.resource_id);
  await expect(page.locator('#create-slug')).toBeDisabled();
  const writes: Request[] = [];
  page.on('request', (request) => {
    if (isPath(request, '/api/v2/projects')) writes.push(request);
  });
  const created = page.waitForResponse((response) => isPath(response.request(), '/api/v2/bucket'));
  await page.locator('#guided-create-submit').click();
  const response = await created;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON().payload.project_id).toBe(existing.project.resource_id);
  await expect(page).toHaveURL(/\/buckets\?/);
  expect(new URL(page.url()).searchParams.get('project')).toBe(existing.project.resource_id);
  expect(writes).toHaveLength(0);
});

test('[local Worker] AppForge reference fields validate paths and save a versioned manifest', async ({ page }) => {
  await claim(page);
  const app = await guidedCreate(page, 'appforge', 'Reference editor application');
  const forge = page.locator('[data-product=appforge]');
  await forge.getByText('Edit versioned metadata and artifact references', { exact: true }).click();
  const draft = forge.locator('[data-product-command=draft]');
  const writes: Request[] = [];
  page.on('request', (request) => {
    if (isPath(request, `/api/v2/appforge/apps/${app.resource.resource_id}/drafts`)) writes.push(request);
  });
  await expect(draft.locator('[name=expected_version]')).toHaveValue('0');
  await draft.locator('[name=name]').fill('Typed reference application');
  const rows = draft.locator('[data-reference-row]');
  await expect(rows).toHaveCount(1);
  for (let i = 0; i < 3; i++) await draft.locator('[data-reference-add]').click();
  for (const [removed, focused] of [
    [2, 2],
    [1, 1],
    [2, 1],
  ] as const) {
    await draft.getByRole('button', { name: `Remove artifact reference ${removed}` }).click();
    await expect(draft.getByRole('button', { name: `Remove artifact reference ${focused}` })).toBeFocused();
    await expect(rows.locator('legend')).toHaveText(
      Array.from({ length: await rows.count() }, (_, i) => `Artifact reference ${i + 1}`),
    );
  }
  await rows.first().locator('[data-reference-field=path]').fill('README.md');
  await rows.first().locator('[data-reference-field=locator]').fill('browser_fixture_reference');
  await rows.first().locator('[data-reference-field=sha256]').fill('a'.repeat(64));
  await rows.first().locator('[data-reference-field=size]').fill('123');
  await draft.locator('[data-reference-add]').click();
  await expect(rows).toHaveCount(2);
  await rows.nth(1).locator('[data-reference-field=path]').fill('README.md');
  await rows.nth(1).locator('[data-reference-field=locator]').fill('browser_fixture_second_reference');
  await rows.nth(1).locator('[data-reference-field=sha256]').fill('b'.repeat(64));
  await rows.nth(1).locator('[data-reference-field=size]').fill('321');
  await draft.locator('button[type=submit]').click();
  await expect(forge).toContainText('each artifact path must be unique');
  expect(writes).toHaveLength(0);
  await rows.nth(1).getByRole('button', { name: 'Remove artifact reference 2', exact: true }).click();
  const saved = page.waitForResponse((response) =>
    isPath(response.request(), `/api/v2/appforge/apps/${app.resource.resource_id}/drafts`),
  );
  await draft.locator('button[type=submit]').click();
  const response = await saved;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toMatchObject({
    action: 'appforge.drafts.save',
    environment: 'local',
    payload: {
      expected_version: 0,
      metadata: { name: 'Typed reference application' },
      manifest: {
        schema_version: 1,
        artifacts: [
          {
            kind: 'document',
            path: 'README.md',
            backend: 'irys',
            network: 'irys-devnet',
            locator: 'browser_fixture_reference',
            sha256: 'a'.repeat(64),
            size: 123,
          },
        ],
      },
    },
  });
  await expect(forge.locator('[data-product-feedback]')).toContainText('Metadata command completed');
  await expect(draft.locator('[name=expected_version]')).toHaveValue('1');
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator('[data-reference-field=path]')).toHaveValue('README.md');
});

test('[local Worker] Site publication blocks unverified content and returns to the selected Site', async ({ page }) => {
  await claim(page);
  const site = await guidedCreate(page, 'sites', 'Site without verified content');
  await page.locator('[data-publish-open]').click();
  await expect(page.locator('[data-surface=publish]')).toBeVisible();
  await expect(page.locator('#publication-status')).toContainText('No verified content');
  await expect(page.locator('#publication-next')).toBeDisabled();
  await expect(page.locator('#publication-form')).toContainText('New local-folder publication is unavailable');
  await expect(page.locator('#publication-current')).toContainText('None');
  await page.locator('#publication-back').click();
  await expect(page.locator('#page-title')).toHaveText('Static Sites');
  await expect(page.locator('[data-product=sites] [data-resource-select]')).toHaveValue(site.resource.resource_id);
});

test('[failure fixture] reopening an unsubmitted publication refreshes previously unavailable content', async ({
  page,
}) => {
  await claim(page);
  const site = await guidedCreate(page, 'sites', 'Publication refresh fixture Site');
  let contentAvailable = false;
  let generationQueries = 0;
  const submitted: Request[] = [];
  page.on('request', (request) => {
    if (/\/api\/v2\/sites\/[^/]+\/(releases|activate)$/.test(new URL(request.url()).pathname)) submitted.push(request);
  });
  await page.route('**/api/v2/generations/query', (route) => {
    generationQueries++;
    return route.fulfill({
      json: {
        items: contentAvailable
          ? [
              {
                id: 'generation_after_reopen_ui_fixture',
                resource_id: site.resource.resource_id,
                state: 'verified',
                version: 1,
                verified_at: Math.floor(Date.now() / 1000),
              },
            ]
          : [],
        next_cursor: null,
        observed_at: Math.floor(Date.now() / 1000),
      },
    });
  });
  await page.locator('[data-publish-open]').click();
  await expect(page.locator('#publication-status')).toContainText('No verified content');
  await expect(page.locator('#publication-next')).toBeDisabled();
  const previousQueries = generationQueries;
  await page.locator('#publication-back').click();
  await expect(page.locator('#page-title')).toHaveText('Static Sites');
  contentAvailable = true;
  await page.locator('[data-publish-open]').click();
  await expect(page.locator('#publication-generation')).toHaveValue('generation_after_reopen_ui_fixture');
  await expect(page.locator('#publication-next')).toBeEnabled();
  await expect(page.locator('[data-publish-step="1"]')).toBeVisible();
  expect(generationQueries).toBeGreaterThan(previousQueries);
  expect(submitted).toHaveLength(0);
});

test('[failure fixture] publish review filters fixture states and real Worker rejects unverified evidence', async ({
  page,
}) => {
  await claim(page);
  const site = await guidedCreate(page, 'sites', 'Fixture evidence is not provider verification');
  const commands: Request[] = [];
  page.on('request', (request) => {
    if (/\/api\/v2\/sites\/[^/]+\/(releases|activate)$/.test(new URL(request.url()).pathname)) commands.push(request);
  });
  // This query-only fixture deliberately offers an untrusted verified-looking row.
  // The real Worker must reject it; no provider verification or publication occurred.
  await page.route('**/api/v2/generations/query', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 'generation_verified_ui_fixture',
            resource_id: site.resource.resource_id,
            state: 'verified',
            version: 1,
            verified_at: Math.floor(Date.now() / 1000),
          },
          {
            id: 'generation_preparing_ui_fixture',
            resource_id: site.resource.resource_id,
            state: 'preparing',
            version: 1,
          },
        ],
        next_cursor: null,
        observed_at: Math.floor(Date.now() / 1000),
      },
    }),
  );
  await page.locator('[data-publish-open]').click();
  await expect(page.locator('#publication-generation option')).toHaveCount(1);
  await expect(page.locator('#publication-generation')).toHaveValue('generation_verified_ui_fixture');
  await page.locator('#publication-next').click();
  await expect(page.locator('#publication-label')).toBeFocused();
  await page.locator('#publication-label').fill('Fixture review');
  await page.locator('#publication-next').click();
  await expect(page.locator('#publication-review')).toContainText('Fixture evidence is not provider verification');
  await expect(page.locator('#publication-review')).toContainText('generation_verified_ui_fixture');
  await expect(page.locator('#publication-review-heading')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#publication-confirm')).toBeFocused();
  await page.keyboard.press('Space');
  await page.locator('#publication-back').click();
  await expect(page.locator('#publication-label')).toHaveValue('Fixture review');
  await page.locator('#publication-next').click();
  await expect(page.locator('#publication-confirm')).not.toBeChecked();
  await page.locator('#publication-next').click();
  await expect(page.locator('#publication-form [data-form-error]')).toContainText('confirm the public content');
  expect(commands).toHaveLength(0);
  await expect(page.locator('#publication-confirm')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#publication-confirm')).toHaveAccessibleDescription(/confirm the public content/);
  await page.locator('#publication-confirm').check();
  const rejected = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/v2/sites/${site.resource.resource_id}/releases`,
  );
  await page.locator('#publication-next').click();
  const response = await rejected;
  expect(response.status()).toBe(422);
  expect((await response.json()).error.code).toBe('ARTIFACT_INVALID');
  await expect(page.locator('#publication-form [data-form-error]')).toContainText('ARTIFACT_INVALID');
  await expect(page.locator('#publication-form [data-form-error]')).toBeFocused();
  await expect(page.locator('#publication-status')).toContainText('Channel activation is not confirmed');
  await expect(page.locator('#publication-current')).toContainText('None');
  expect(commands).toHaveLength(1);
  expect(commands[0]!.postDataJSON()).toMatchObject({
    action: 'sites.releases.create',
    payload: {
      expected_version: site.resource.resource_version,
      generation_id: 'generation_verified_ui_fixture',
      label: 'Fixture review',
    },
  });
});

test('[failure fixture] failed publication activation retains the existing channel and reuses its recorded release', async ({
  page,
}) => {
  await claim(page);
  const site = await guidedCreate(page, 'sites', 'Activation failure fixture Site');
  const releaseRequests: Request[] = [];
  const activationRequests: Request[] = [];
  await page.route('**/api/v2/generations/query', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 'generation_verified_activation_fixture',
            state: 'verified',
            version: 1,
            verified_at: Math.floor(Date.now() / 1000),
          },
        ],
        next_cursor: null,
        observed_at: Math.floor(Date.now() / 1000),
      },
    }),
  );
  await page.route('**/api/v2/sites/channels/query', (route) =>
    route.fulfill({
      json: {
        items: [
          { branch: 'main', version: 7, active_release_id: 'release_previous_ui_fixture', route_state: 'active' },
        ],
        next_cursor: null,
        observed_at: Math.floor(Date.now() / 1000),
      },
    }),
  );
  await page.route(`**/api/v2/sites/${site.resource.resource_id}/releases`, (route) => {
    releaseRequests.push(route.request());
    return route.fulfill({
      status: 201,
      json: {
        operation_id: 'operation_release_ui_fixture',
        status: 'succeeded',
        resource_id: 'release_created_ui_fixture',
        resource_version: 1,
        status_url: '/api/v2/operations/query',
      },
    });
  });
  await page.route(`**/api/v2/sites/${site.resource.resource_id}/activate`, (route) => {
    activationRequests.push(route.request());
    return route.fulfill({
      status: 503,
      json: {
        error: {
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'Explicit activation readback failure fixture',
          request_id: 'fixture_activation_unavailable',
          retryable: true,
        },
      },
    });
  });
  await page.locator('[data-publish-open]').click();
  await expect(page.locator('#publication-current')).toContainText('release_previous_ui_fixture');
  await page.locator('#publication-next').click();
  await page.locator('#publication-label').fill('Activation UI fixture');
  await page.locator('#publication-next').click();
  await page.locator('#publication-confirm').check();
  await page.locator('#publication-next').click();
  const error = page.locator('#publication-form [data-form-error]');
  await expect(error).toContainText('DEPENDENCY_UNAVAILABLE');
  await expect(error).toContainText('fixture_activation_unavailable');
  await expect(page.locator('#publication-status')).toContainText(
    'Release metadata release_created_ui_fixture is recorded',
  );
  await expect(page.locator('#publication-status')).toContainText('Existing active content is unchanged');
  await expect(page.locator('#publication-current')).toContainText('release_previous_ui_fixture');
  await expect(page.locator('#publication-next')).toBeEnabled();
  expect(releaseRequests).toHaveLength(1);
  expect(activationRequests).toHaveLength(1);
  const retried = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/v2/sites/${site.resource.resource_id}/activate`,
  );
  await page.locator('#publication-next').click();
  await retried;
  await expect(error).toContainText('DEPENDENCY_UNAVAILABLE');
  expect(releaseRequests).toHaveLength(1);
  expect(activationRequests).toHaveLength(2);
  expect(activationRequests[0]!.postDataJSON()).toMatchObject({
    action: 'sites.activate',
    payload: { expected_version: 7, release_id: 'release_created_ui_fixture', branch: 'main' },
  });
  expect(activationRequests[1]!.postDataJSON().payload).toEqual(activationRequests[0]!.postDataJSON().payload);
});

test('[failure fixture] resource index exposes dependency failure and retries the real local query', async ({
  page,
}) => {
  await claim(page);
  await guidedCreate(page, 'bucket', 'Recovered archive');
  await overview(page);
  await expect(resourceLink(page, 'Recovered archive')).toBeVisible();
  let unavailable = true;
  await page.route('**/api/v2/bucket/query', (route) =>
    unavailable
      ? route.fulfill({
          status: 503,
          json: {
            error: {
              code: 'DEPENDENCY_UNAVAILABLE',
              message: 'Explicit browser failure fixture',
              request_id: 'fixture_index_unavailable',
              retryable: true,
            },
          },
        })
      : route.continue(),
  );
  await index(page).locator('[data-index-refresh]').click();
  await expect(index(page).locator('[data-index-results]')).toContainText('DEPENDENCY_UNAVAILABLE');
  await expect(index(page).locator('[data-index-results]')).toContainText('fixture_index_unavailable');
  await expect(index(page).getByRole('button', { name: 'Retry resources', exact: true })).toBeVisible();
  unavailable = false;
  await index(page).getByRole('button', { name: 'Retry resources', exact: true }).click();
  await expect(resourceLink(page, 'Recovered archive')).toBeVisible();
  await expect(index(page).locator('[data-index-results]')).not.toContainText('fixture_index_unavailable');
});

test('[failure fixture] guided create recovers from conflict without duplicating its real project', async ({
  page,
}) => {
  await claim(page);
  const projectRequests: Request[] = [];
  const resourceRequests: Request[] = [];
  page.on('request', (request) => {
    if (isPath(request, '/api/v2/projects')) projectRequests.push(request);
    if (isPath(request, '/api/v2/sites')) resourceRequests.push(request);
  });
  let conflict = true;
  await page.route('**/api/v2/sites', (route) =>
    conflict
      ? route.fulfill({
          status: 409,
          json: {
            error: {
              code: 'CONFLICT',
              message: 'Explicit browser version-conflict fixture',
              request_id: 'fixture_create_conflict',
              retryable: true,
            },
          },
        })
      : route.continue(),
  );
  await configureCreate(page, 'sites', 'Recoverable Site');
  await page.locator('#guided-create-submit').click();
  const error = page.locator('#guided-create-form [data-form-error]');
  await expect(error).toContainText('CONFLICT');
  await expect(error).toContainText('fixture_create_conflict');
  await expect(error).toBeFocused();
  await expect(page.locator('#create-resource-name')).toHaveValue('Recoverable Site');
  expect(projectRequests).toHaveLength(1);
  expect(resourceRequests).toHaveLength(1);
  conflict = false;
  const created = page.waitForResponse(
    (response) => isPath(response.request(), '/api/v2/sites') && response.status() === 201,
  );
  await page.locator('#guided-create-submit').click();
  const response = await created;
  expect((await response.json()).status).toBe('succeeded');
  await expect(page.locator('#page-title')).toHaveText('Static Sites');
  expect(projectRequests).toHaveLength(1);
  expect(resourceRequests).toHaveLength(2);
  expect(resourceRequests[1]!.postDataJSON().payload.idempotency_key).toBe(
    resourceRequests[0]!.postDataJSON().payload.idempotency_key,
  );
});

test('[failure fixture] public explorer preserves partial results and recovers by exploring again', async ({
  page,
}) => {
  const owner = `ed25519:${identity().public_key}`;
  let unavailable = true;
  await page.route('**/api/v1/bucket/*/repos', (route) =>
    unavailable
      ? route.fulfill({ status: 503, json: { error: 'Explicit public-repository failure fixture' } })
      : route.continue(),
  );
  await page.goto('/buckets');
  await page
    .locator('details')
    .filter({ has: page.locator('#owner-form') })
    .locator('summary')
    .first()
    .click();
  await page.locator('#owner').fill(owner);
  await page.locator('#owner-form button[type=submit]').click();
  await expect(page.locator('#repositories')).toContainText('Records unavailable');
  await expect(page.locator('#repositories')).toContainText('Explore the owner again to retry');
  await expect(page.locator('#notice')).toContainText('1 unavailable service');
  await expect(page.locator('#domain-list')).toContainText('No legacy binding records');
  unavailable = false;
  await page.locator('#owner-form button[type=submit]').click();
  await expect(page.locator('#repositories')).toContainText('No repositories');
  await expect(page.locator('#notice')).toContainText('Public owner records loaded');
});
