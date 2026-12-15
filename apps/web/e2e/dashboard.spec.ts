import { test, expect, type Page, type Locator } from '@playwright/test';
import { randomBytes, createPrivateKey, createPublicKey, createCipheriv, scryptSync } from 'node:crypto';

function identity() {
  const seed = randomBytes(32);
  const privateKey = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const publicKey = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
  return { version: 1, algorithm: 'ed25519', private_key: seed.toString('hex'), public_key: publicKey };
}
function encryptedIdentity(key: ReturnType<typeof identity>, password: string) {
  const salt = randomBytes(16).toString('hex'),
    iv = randomBytes(12).toString('hex');
  const file = {
    version: 2,
    algorithm: 'ed25519',
    public_key: key.public_key,
    encryption: { cipher: 'aes-256-gcm', kdf: 'scrypt', n: 32768, r: 8, p: 1, salt, iv, tag: '', ciphertext: '' },
  };
  const e = file.encryption;
  const header = Buffer.from(
    JSON.stringify({
      version: file.version,
      algorithm: file.algorithm,
      public_key: file.public_key,
      cipher: e.cipher,
      kdf: e.kdf,
      n: e.n,
      r: e.r,
      p: e.p,
      salt: e.salt,
      iv: e.iv,
    }),
  );
  const derived = scryptSync(password, Buffer.from(salt, 'hex'), 32, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  const cipher = createCipheriv('aes-256-gcm', derived, Buffer.from(iv, 'hex'), { authTagLength: 16 });
  cipher.setAAD(header);
  e.ciphertext = Buffer.concat([cipher.update(Buffer.from(key.private_key, 'hex')), cipher.final()]).toString('hex');
  e.tag = cipher.getAuthTag().toString('hex');
  derived.fill(0);
  return file;
}
async function openAccount(page: Page) {
  const dialog = page.locator('#account-dialog');
  if (!(await dialog.isVisible())) await page.locator('.sidebar [data-account-open]').click();
  await expect(dialog).toBeVisible();
}
async function closeAccount(page: Page) {
  const dialog = page.locator('#account-dialog');
  if (await dialog.isVisible())
    await dialog.getByRole('button', { name: 'Close workspace settings', exact: true }).click();
}
async function openProjectControls(page: Page) {
  await openAccount(page);
  const details = page.locator('#project-create-form').locator('..');
  if ((await details.getAttribute('open')) === null) await details.locator('summary').click();
}
async function claim(page: Page) {
  const key = identity();
  await page.goto('/overview');
  await page.locator('#identity-open').click();
  await page
    .locator('#key-file')
    .setInputFiles({ name: 'key.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(key)) });
  await page.locator('#key-import-submit').click();
  await expect(page.locator('#identity-dialog')).not.toBeVisible();
  await openAccount(page);
  await page.locator('#claim-form').locator('..').locator('summary').click();
  await page.locator('#claim-form button').click();
  await expect(page.locator('#account-state')).toContainText('Connected');
  await expect(page.locator('#workspace-select option')).toHaveCount(1);
  await closeAccount(page);
  return key;
}
async function project(page: Page, kind: string) {
  await openProjectControls(page);
  const form = page.locator('#project-create-form');
  await form.locator('[name=slug]').fill(`${kind}-${randomBytes(4).toString('hex')}`);
  await form.locator('[name=kind]').selectOption(kind);
  const created = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/v2/projects' && response.request().method() === 'POST',
  );
  await form.locator('button').click();
  const response = await created;
  expect(response.status()).toBe(201);
  const result = await response.json();
  await expect(page.locator('#account-feedback')).toContainText('Metadata command completed');
  await expect(page.locator('#project-select')).toHaveValue(result.resource_id);
  await closeAccount(page);
}
async function resource(root: Locator, name: string) {
  const form = root.locator('[data-product-command=create]');
  await form.locator('[name=name]').fill(name);
  await form.locator('button').click();
  await expect(root.locator('[data-product-feedback]')).toContainText('Metadata command completed');
  await expect(root.locator('[data-resource-select] option')).toHaveCount(1);
}
async function captureProduct(page: Page, root: Locator, name: string, mobile = false) {
  await root.locator('details[open]').evaluateAll((items) => {
    for (const item of items) item.removeAttribute('open');
  });
  await page.setViewportSize({ width: mobile ? 320 : 1440, height: 1000 });
  await root.evaluate((item) => item.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: `/tmp/opencode/permahub-${name}-${mobile ? 'mobile' : 'desktop'}.png` });
}
test('[UI fixture] assigned Site binding uses selected resource and channel version', async ({ page }) => {
  await claim(page);
  await project(page, 'sites');
  await page.route('**/api/v2/sites/channels/query', (route) =>
    route.fulfill({
      json: {
        items: [{ branch: 'main', version: 7, fqdn: null, route_state: 'inactive' }],
        next_cursor: null,
        observed_at: Math.floor(Date.now() / 1000),
      },
    }),
  );
  await page.route('**/api/v2/sites/releases/query', (route) =>
    route.fulfill({
      json: {
        items: [{ id: 'release_fixture', label: 'Fixture release', version: 1 }],
        next_cursor: null,
        observed_at: Math.floor(Date.now() / 1000),
      },
    }),
  );
  await page.locator('.sidebar [data-route=sites]').click();
  const site = page.locator('[data-product=sites]');
  await resource(site, 'Bound site');
  await site.getByRole('button', { name: 'Releases', exact: true }).click();
  await site.locator('summary').filter({ hasText: 'Fixture release' }).click();
  await site.getByRole('button', { name: 'Use this release' }).click();
  await expect(site.locator('[data-product-command=site-activate] [name=release_id]')).toHaveValue('release_fixture');
  await site.getByText('Assigned Site hostname', { exact: true }).click();
  const form = site.locator('[data-product-command=site-binding]');
  await form.locator('[name=subdomain]').fill('fixture-demo');
  const request = page.waitForRequest('**/api/v2/sites/*/bindings');
  await page.route('**/api/v2/sites/*/bindings', (route) =>
    route.fulfill({
      json: {
        operation_id: 'fixture_binding',
        status: 'succeeded',
        resource_id: 'site_fixture',
        resource_version: 8,
        status_url: '/api/v2/operations/query',
      },
    }),
  );
  await form.locator('button').click();
  const envelope = (await request).postDataJSON();
  expect(envelope.action).toBe('sites.bindings.create');
  expect(envelope.payload.fqdn).toBe('fixture-demo.permahub.click');
  expect(envelope.payload.expected_version).toBe(7);
  await expect(site.locator('[data-product-feedback]')).toContainText('Metadata command completed');
});
test('[UI fixture] build log viewer selects a build and redacts paginated output', async ({ page }) => {
  await claim(page);
  await project(page, 'sites');
  await page.route('**/api/v2/builds/query', (route) =>
    route.fulfill({
      json: {
        items: [{ id: 'build_fixture', state: 'running', version: 3 }],
        next_cursor: null,
        observed_at: Math.floor(Date.now() / 1000),
      },
    }),
  );
  await page.route('**/api/v2/builds/build_fixture/logs/query', (route) => {
    const cursor = route.request().postDataJSON().payload.cursor;
    return route.fulfill({
      json: {
        state: 'available',
        chunks: [{ text: cursor ? 'second-secret\nready\n' : 'Bearer first-secret\nTOKEN=' }],
        next_cursor: cursor ? null : 'next_fixture',
      },
    });
  });
  await page.locator('.sidebar [data-route=sites]').click();
  const root = page.locator('[data-build-workflow=sites]');
  await root.locator('[data-build-refresh]').click();
  await root.locator('summary').filter({ hasText: 'build_fixture' }).click();
  await root.getByRole('button', { name: 'Select this build' }).click();
  await root.getByText('Inspect build logs or request cancellation', { exact: true }).click();
  await root.locator('[data-build-command=logs] button').click();
  await expect(root.locator('[data-build-logs]')).toContainText('ready');
  await expect(root.locator('[data-build-logs]')).not.toContainText('first-secret');
  await expect(root.locator('[data-build-logs]')).not.toContainText('second-secret');
});
test('signed account connect, workspace creation and explicit key forgetting', async ({ page }) => {
  const key = await claim(page);
  await openProjectControls(page);
  const create = page.locator('#workspace-create-form');
  await create.locator('[name=name]').fill('Second workspace');
  await create.locator('button').click();
  await expect(page.locator('#workspace-select option')).toHaveCount(2);
  await expect(page.locator('#workspace-select option:checked')).toContainText('Second workspace');
  await page.locator('#account-disconnect').click();
  await page.locator('#connect-form button').click();
  await expect(page.locator('#account-state')).toContainText(`Connected acct_${key.public_key}`);
  await closeAccount(page);
  await page.locator('#identity-open').click();
  await page.locator('#forget-key').click();
  await expect(page.locator('#account-state')).toContainText(
    'Sign in with your account, or load an existing identity file.',
  );
  await expect(page.locator('#connect-form button')).toBeDisabled();
});
test('CLI-compatible encrypted v2 key unlock stays local and rejects a wrong passphrase', async ({ page }) => {
  const key = identity(),
    password = 'browser-fixture-only-passphrase',
    file = encryptedIdentity(key, password),
    bodies: string[] = [];
  page.on('request', (request) => {
    if (request.postData()) bodies.push(request.postData()!);
  });
  await page.goto('/overview');
  await page.locator('#identity-open').click();
  await page
    .locator('#key-file')
    .setInputFiles({ name: 'encrypted.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await page.locator('#key-passphrase').fill('incorrect-passphrase');
  await page.locator('#key-import-submit').click();
  await expect(page.locator('#key-status')).toContainText('incorrect passphrase');
  await expect(page.locator('#key-passphrase')).toHaveValue('');
  await page
    .locator('#key-file')
    .setInputFiles({ name: 'encrypted.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await page.locator('#key-passphrase').fill(password);
  await page.locator('#key-import-submit').click();
  await expect(page.locator('#identity-dialog')).not.toBeVisible();
  await expect(page.locator('#account-id')).toHaveValue(`acct_${key.public_key}`);
  await expect(page.locator('#key-passphrase')).toHaveValue('');
  await openAccount(page);
  await page.locator('#claim-details summary').click();
  await page.locator('#claim-form button').click();
  await expect(page.locator('#account-state')).toContainText('Connected');
  expect(JSON.stringify(bodies)).not.toContain(password);
  expect(JSON.stringify(bodies)).not.toContain(key.private_key);
  const storage = await page.evaluate(() =>
    JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, url: location.href }),
  );
  expect(storage).not.toContain(password);
});
test('signed claim, Bucket metadata, private activity and memory-only key disposal', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/')) requests.push(request.url());
  });
  const key = await claim(page);
  await project(page, 'bucket');
  await page.locator('.sidebar [data-route=buckets]').click();
  const bucket = page.locator('[data-product=bucket]');
  await resource(bucket, 'Research archive');
  await bucket.getByText('Git settings', { exact: true }).click();
  const repo = bucket.locator('[data-product-command=git-configure]');
  await repo.locator('button').click();
  await expect(bucket.locator('[data-product-feedback]')).toContainText('Metadata command completed');
  await expect(bucket.locator('[data-product-records]')).toContainText('permahub://');
  await captureProduct(page, bucket, 'bucket');
  await page.locator('.sidebar [data-route=usage]').click();
  await expect(page.locator('#usage-records')).toContainText('Plan limits not configured');
  await page.locator('.sidebar [data-route=activity]').click();
  await expect(page.locator('#activity-records')).toContainText('bucket.git.configure');
  await expect(page.locator('#operations-records button').first()).toBeVisible();
  await page.locator('#operations-records button').first().click();
  await expect(page.locator('#operation-detail')).toBeVisible();
  const storage = await page.evaluate(() =>
    JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, url: location.href }),
  );
  expect(storage).not.toContain(key.private_key);
  expect(requests.every((url) => url.startsWith('http://127.0.0.1:18787/'))).toBe(true);
  await page.reload();
  await expect(page.locator('#account-state')).toContainText('Sign in with your account to connect this device.');
  await expect(page.locator('#connect-form button')).toBeDisabled();
});

test('AppForge drafts and immutable releases work in Free; backup reports a real blocker', async ({ page }) => {
  await claim(page);
  await project(page, 'appforge');
  await page.locator('.sidebar [data-route=appforge]').click();
  const forge = page.locator('[data-product=appforge]');
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route('**/api/v2/appforge/drafts/query', async (route) => {
    await gate;
    await route.continue();
  });
  const create = forge.locator('[data-product-command=create]');
  await create.locator('[name=name]').fill('Research viewer');
  await create.locator('button').click();
  await expect(forge.locator('[data-resource-select] option')).toHaveCount(1);
  await forge.getByText('Edit versioned metadata and artifact references', { exact: true }).click();
  const draft = forge.locator('[data-product-command=draft]');
  await expect(draft.locator('[name=description]')).toBeDisabled();
  resume();
  await expect(draft.locator('[name=description]')).toBeEnabled();
  await draft.locator('[name=name]').fill('Research viewer');
  await draft.locator('[name=description]').fill('<img src=x onerror=alert(1)>');
  await expect(draft.locator('[name=expected_version]')).toHaveValue('0');
  await expect(draft.locator('[name=expected_version]')).toHaveAttribute('readonly', '');
  await draft.getByText('Advanced JSON references', { exact: true }).click();
  await draft.locator('[name=artifacts]').fill(
    JSON.stringify([
      {
        kind: 'document',
        path: 'README.md',
        backend: 'irys',
        network: 'irys-devnet',
        locator: 'existing_reference',
        sha256: 'a'.repeat(64),
        size: 123,
      },
    ]),
  );
  await draft.locator('button[type=submit]').click();
  await expect(forge.locator('[data-product-feedback]')).toContainText('Metadata command completed');
  await expect(forge.locator('[data-product-records]')).toContainText('onerror=alert(1)');
  await expect(forge.locator('[data-product-records] img')).toHaveCount(0);
  await forge.getByText('Publish an immutable release', { exact: true }).click();
  const release = forge.locator('[data-product-command=forge-release]');
  await release.locator('[name=label]').fill('1.0.0');
  await release.locator('[name=draft_version]').fill('1');
  await release.locator('button').click();
  await expect(forge.locator('[data-product-feedback]')).toContainText('Metadata command completed');
  const text = await forge.locator('[data-product-feedback]').innerText();
  const releaseId = /Resource ([A-Za-z0-9_-]+)/.exec(text)![1]!;
  await forge.getByText('Verify references or request a scoped backup', { exact: true }).click();
  const backup = forge.locator('[data-product-command=forge-verify]');
  await backup.locator('[name=release_id]').fill(releaseId);
  await backup.locator('[name=intent]').selectOption('backup');
  await backup.locator('button').click();
  await expect(forge.locator('[data-product-feedback]')).toContainText('POLICY_UNCONFIGURED');
  await captureProduct(page, forge, 'appforge');
  await captureProduct(page, forge, 'appforge', true);
});

test('Site reference registration preserves unverified state; Fullstack Preview is policy gated', async ({ page }) => {
  await claim(page);
  await project(page, 'sites');
  await page.locator('.sidebar [data-route=sites]').click();
  const site = page.locator('[data-product=sites]');
  await resource(site, 'Documentation');
  await site.getByText('Register a generation of existing Devnet references', { exact: true }).click();
  const generation = site.locator('[data-product-command=generation]');
  await generation
    .locator('[name=contents]')
    .fill(JSON.stringify([{ path: 'index.html', locator: 'devnet_reference', sha256: 'b'.repeat(64), size: 12 }]));
  await generation.locator('button').click();
  await expect(site.locator('[data-product-feedback]')).toContainText('Metadata command completed');
  await expect(site.locator('[data-product-records]')).toContainText('preparing');
  await captureProduct(page, site, 'sites');
  await project(page, 'fullstack');
  await page.locator('.sidebar [data-route=fullstack]').click();
  const service = page.locator('[data-product=fullstack]');
  await resource(service, 'Preview service');
  await service.getByText('Register a digest-pinned OCI release', { exact: true }).click();
  const release = service.locator('[data-product-command=service-release]');
  await release.locator('[name=label]').fill('preview-1');
  await release.locator('[name=image]').fill(`registry.example/team/app@sha256:${'c'.repeat(64)}`);
  for (const [name, value] of Object.entries({
    cpu_millis: 100,
    memory_mib: 128,
    ephemeral_disk_mib: 128,
    replicas: 1,
    port: 8080,
  }))
    await release.locator(`[name=${name}]`).fill(String(value));
  await release.locator('button').click();
  await expect(service.locator('[data-product-feedback]')).toContainText('Metadata command completed');
  const releaseId = /Resource ([A-Za-z0-9_-]+)/.exec(await service.locator('[data-product-feedback]').innerText())![1]!;
  await service
    .locator('details > summary')
    .filter({ hasText: 'Prepare workload metadata or explicitly request Preview' })
    .click();
  const preview = service.locator('[data-product-command=preview]');
  await preview.locator('[name=release_id]').fill(releaseId);
  await preview.locator('[name=expires_at]').fill(new Date(Date.now() + 3_600_000).toISOString().slice(0, 16));
  await preview.locator('[name=intent]').selectOption('preview');
  await preview.locator('[name=confirm]').check();
  await preview.locator('button').click();
  await expect(service.locator('[data-product-feedback]')).toContainText('POLICY_UNCONFIGURED');
  await captureProduct(page, service, 'fullstack');
});

test('phone navigation and light/dark reflow keep all products usable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/overview');
  await page.getByRole('banner').getByRole('button', { name: 'Menu', exact: true }).click();
  await page.locator('#navigation-dialog [data-route=settings]').click();
  await expect(page.locator('#page-title')).toHaveText('Settings');
  for (const theme of ['light', 'dark']) {
    await page.locator('#theme-select').selectOption(theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.screenshot({ path: '/tmp/opencode/permahub-dashboard-mobile-dark.png', fullPage: true });
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toBeVisible();
});

test('source and configuration metadata are real; isolated build admission reports missing policy', async ({
  page,
}) => {
  await claim(page);
  await project(page, 'fullstack');
  await page.locator('.sidebar [data-route=fullstack]').click();
  const root = page.locator('[data-build-workflow=fullstack]');
  await root.getByText('Register source snapshot metadata', { exact: true }).click();
  const source = root.locator('[data-build-command=source]');
  for (const [name, value] of Object.entries({
    archive_ref: 'owned-archive-fixture',
    content_sha256: `sha256:${'a'.repeat(64)}`,
    entries_sha256: `sha256:${'b'.repeat(64)}`,
    archive_bytes: '100',
    expanded_bytes: '200',
  }))
    await source.locator(`[name=${name}]`).fill(value);
  await source.locator('button').click();
  await expect(root.locator('[data-build-feedback]')).toContainText('Metadata recorded');
  const sourceId = /Resource ([A-Za-z0-9_-]+)/.exec(await root.locator('[data-build-feedback]').innerText())![1]!;
  await root.getByText('Register immutable build configuration', { exact: true }).click();
  const config = root.locator('[data-build-command=config]');
  await config.locator('[name=config]').fill(
    JSON.stringify({
      context_path: '.',
      definition_path: 'Dockerfile',
      definition_sha256: `sha256:${'c'.repeat(64)}`,
      lockfile_path: 'bun.lock',
      lockfile_sha256: `sha256:${'d'.repeat(64)}`,
      platform: 'linux/amd64',
    }),
  );
  await config.locator('[name=recipe_version]').fill('reviewed-fixture-v1');
  await config.locator('[name=recipe_sha256]').fill(`sha256:${'e'.repeat(64)}`);
  await config.locator('[name=builder_image_sha256]').fill(`sha256:${'f'.repeat(64)}`);
  await config.locator('button').click();
  await expect(root.locator('[data-build-feedback]')).toContainText('Metadata recorded');
  const configId = /Resource ([A-Za-z0-9_-]+)/.exec(await root.locator('[data-build-feedback]').innerText())![1]!;
  await root.getByText('Request isolated source build', { exact: true }).click();
  const build = root.locator('[data-build-command=build]');
  await build.locator('[name=source_snapshot_id]').fill(sourceId);
  await build.locator('[name=config_id]').fill(configId);
  await build.locator('[name=deadline_at]').fill(new Date(Date.now() + 3_600_000).toISOString().slice(0, 16));
  await build.locator('button').click();
  await expect(root.locator('[data-build-feedback]')).toContainText('POLICY_UNCONFIGURED');
});
