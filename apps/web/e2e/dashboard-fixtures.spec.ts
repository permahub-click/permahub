import { test, expect, type Page } from '@playwright/test';
import { createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';

const index = (page: Page) => page.locator('[data-resource-index=all]');
const projects = ['bucket', 'sites', 'fullstack', 'appforge'];
type Failure = '503' | 'denied' | 'malformed' | 'timeout' | 'empty';

async function fixture(page: Page, failures: Record<string, Failure> = {}, holdFullstack?: Promise<void>) {
  const calls: Record<string, number> = {};
  const account = 'acct_fixture';
  const state = { failures, calls, validUsage: true, starts: 0 };
  let publicKey = '';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const request = route.request();
    const { hostname, pathname, origin } = new URL(request.url());
    if (hostname !== '127.0.0.1') return route.abort();
    if (!pathname.startsWith('/api/')) return route.continue();
    if (pathname === '/api/auth/login') return route.fulfill({ contentType: 'text/html', body: 'Local fixture' });
    const input = request.postDataJSON();
    const ok = (json: unknown) => route.fulfill({ json });
    if (pathname === '/api/auth/device/start') {
      state.starts++;
      publicKey = input.public_key;
      return ok({
        device_id: 'fixture',
        polling_token: 'c'.repeat(64),
        verification_uri: `${origin}/api/auth/device/fixture`,
        user_code: 'TEST-CODE',
        expires_at: Math.floor(Date.now() / 1000) + 600,
        interval: 5,
      });
    }
    if (pathname === '/api/auth/device/poll')
      return ok({
        status: 'approved',
        account_id: account,
        key_id: `key_${publicKey}`,
        public_key: publicKey,
        environment: 'local',
      });
    if (pathname === '/api/v2/identity/query')
      return ok({ account: { id: account, status: 'active', auth_version: 1 }, keys: [] });
    const pageResult = { next_cursor: null, observed_at: 1, items: [] };
    if (pathname === '/api/v2/workspaces/query')
      return ok({
        ...pageResult,
        items: [
          { id: 'a', name: 'First', version: 1 },
          { id: 'b', name: 'Nhóm phát triển ứng dụng thứ hai', version: 1 },
        ],
      });
    if (pathname === '/api/v2/projects/query') {
      const workspace_id = input.payload.workspace_id;
      return ok({
        ...pageResult,
        items: projects.map((kind) => ({
          kind,
          id: `${workspace_id}-${kind}`,
          slug: `${kind}-project`,
          workspace_id,
          version: 1,
        })),
      });
    }
    if (pathname === '/api/v2/sites/history/query')
      return ok({
        ...pageResult,
        items: [{ id: 'activation-fixture', branch: 'main', action: 'activate', created_at: 1234567890 }],
      });
    if (pathname === '/api/v2/sites/channels/query')
      return ok({
        ...pageResult,
        items: [{ id: 'channel', branch: 'main', fqdn: 'fixture.example', route_state: 'active', version: 1 }],
      });
    if (pathname === '/api/v2/workloads/query')
      return ok({
        ...pageResult,
        items: [
          { id: 'preview-fixture', service_id: 'item-a-fullstack', runtime_state: 'ready', desired_state: 'running' },
        ],
      });
    if (pathname === '/api/v2/appforge/drafts/query' || pathname === '/api/v2/appforge/releases/query') {
      const id = input.payload.resource_id;
      const manifest = {
        schema_version: 1,
        artifacts: [
          {
            kind: 'document',
            path: 'docs/manual.md',
            backend: 'irys',
            network: 'irys-devnet',
            locator: 'fixture_document',
            sha256: 'a'.repeat(64),
            size: 8,
          },
        ],
      };
      return ok({
        ...pageResult,
        items: [
          pathname.includes('/drafts/')
            ? { id, app_id: id, version: 1, metadata: { name: 'Fixture' }, manifest }
            : {
                id: 'release-fixture',
                app_id: id,
                label: 'v1.2',
                manifest_state: 'structure-valid',
                created_at: 1234567890,
                manifest,
              },
        ],
      });
    }
    if (pathname === '/api/v2/usage/query') {
      const verified_bytes = 8 * 60 * 1024 ** 2;
      const totals = { verified_bytes, preparing_bytes: 1024, attributed_bytes: verified_bytes + 1024 };
      return ok({
        ...pageResult,
        storage: {
          ...totals,
          account_id: state.validUsage ? account : 'other',
          basis: 'registered-content',
          unit: 'bytes',
          workspaces: [{ workspace_id: 'a', ...totals }],
        },
      });
    }
    if (/^\/api\/v2\/(bucket|sites|services|appforge\/apps)\/query$/.test(pathname)) {
      const id = input.payload.project_id;
      calls[id] = (calls[id] ?? 0) + 1;
      if (id === 'a-fullstack') await holdFullstack;
      switch (failures[id]) {
        case '503':
          return route.fulfill({
            status: 503,
            json: { error: { code: 'DEPENDENCY_UNAVAILABLE', request_id: 'fixture_index_unavailable' } },
          });
        case 'denied':
          return route.fulfill({ status: 403, body: 'access denied' });
        case 'malformed':
          return ok({ ...pageResult, items: [{ name: 'missing id' }] });
        case 'timeout':
          return route.abort('timedout');
        case 'empty':
          return ok(pageResult);
        default:
          return ok({
            ...pageResult,
            items: [{ id: `item-${id}`, name: `Resource ${id}`, project_id: id, version: 1 }],
          });
      }
    }
    return ok(pageResult);
  });
  await page.goto('/login');
  await expect(page).toHaveURL(/\/api\/auth\/login\?device_id=fixture/);
  await page.goto('/overview?account_auth=complete');
  await expect(page.locator('#signing-context')).toHaveText('Account connected');
  await expect(page.locator('#workspace-select option')).toHaveCount(2);
  await expect(index(page)).toHaveAttribute('aria-busy', 'false');
  await expect(index(page).locator('[data-index-count]')).toHaveText(
    /^(?:\d+ resources?(?: · Refresh incomplete)?|Resources unavailable for this view\.)$/,
  );
  expect(errors).toEqual([]);
  return state;
}

for (const width of [320, 390, 768, 1199, 1200]) {
  test(`Account opens and switches workspace by keyboard at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' });
    await fixture(page);
    const opener = page.getByRole('button', { name: 'Account and workspace', exact: true });
    await expect(opener).toHaveCount(1);
    expect((await opener.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Account and workspace' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Close workspace settings' })).toBeFocused();
    const picker = dialog.locator('#workspace-select');
    for (let step = 0; step < 6 && !(await picker.evaluate((el) => document.activeElement === el)); ++step)
      await page.keyboard.press('Tab');
    await expect(picker).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(picker).toHaveValue('b');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(index(page).getByText('Resource b-sites')).toBeVisible();
    await expect(index(page)).not.toContainText('Resource a-sites');
    await expect(page.locator('#breadcrumb-workspace')).toContainText('thứ hai');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator('#overview-usage')).toContainText('Workspace storage totals unavailable');
    if (width === 320) {
      await page.addStyleTag({ content: 'html {font-size:200% !important}' });
      await opener.click();
      await expect(picker).toBeVisible();
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.keyboard.press('Escape');
      await expect(opener).toBeFocused();
    }
  });
}

test('a slow project cannot block successful scopes while the index is loading', async ({ page }) => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const connected = fixture(page, {}, wait);
  try {
    await expect(index(page).locator('[data-resource-open]')).toHaveCount(3);
    await expect(index(page)).toHaveAttribute('aria-busy', 'true');
    await expect(index(page).locator('.empty')).toHaveCount(0);
  } finally {
    release();
    await connected;
  }
  await expect(index(page).locator('[data-resource-open]')).toHaveCount(4);
});

test('503 preserves three successful scopes and retries only the failed project', async ({ page }) => {
  const { calls, failures } = await fixture(page, { 'a-fullstack': '503' });
  const root = index(page);
  await expect(root.locator('[data-resource-open]')).toHaveCount(3);
  await expect(root).toContainText('fixture_index_unavailable');
  await expect(root).toContainText('DEPENDENCY_UNAVAILABLE');
  await root.locator('[data-index-filter]').selectOption('fullstack');
  await expect(root.locator('[data-index-count]')).toHaveText('Resources unavailable for this view.');
  await expect(root.locator('.empty')).toHaveCount(0);
  const before = { ...calls };
  delete failures['a-fullstack'];
  await root.getByRole('button', { name: 'Retry resources', exact: true }).click();
  await expect(root.getByText('Resource a-fullstack')).toBeVisible();
  expect(calls).toEqual({ ...before, 'a-fullstack': 2 });
  await root.locator('[data-index-filter]').selectOption('all');
  await expect(root.locator('[data-resource-open]')).toHaveCount(4);
});

test('timeout and malformed response preserve stale rows until success or permission loss', async ({ page }) => {
  const { failures } = await fixture(page);
  failures['a-sites'] = 'timeout';
  failures['a-appforge'] = 'malformed';
  const root = index(page);
  await root.locator('[data-index-refresh]').click();
  await expect(root.getByRole('alert')).toHaveCount(2);
  await expect(root.locator('[data-resource-open]')).toHaveCount(4);
  await expect(root.getByText(/Showing previous results/)).toHaveCount(2);
  failures['a-sites'] = 'denied';
  await root.getByRole('button', { name: /Retry Static Sites/ }).click();
  await expect(root.locator('[data-resource-open]')).toHaveCount(3);
  await expect(root).not.toContainText('Resource a-sites');
  await expect(page.locator('#continue-resources')).not.toContainText('Resource a-sites');
  delete failures['a-appforge'];
  await root.getByRole('button', { name: /Retry AppForge/ }).click();
  await expect(root.getByRole('alert')).toHaveCount(1);
  await expect(root).not.toContainText('Showing previous results');
});

test('all unavailable stays distinct from a successful empty index', async ({ page }) => {
  const failures: Record<string, Failure> = {};
  for (const kind of projects) failures[`a-${kind}`] = '503';
  await fixture(page, failures);
  const root = index(page);
  await expect(root.getByRole('alert')).toHaveCount(4);
  await expect(root.locator('.empty')).toHaveCount(0);
  for (const kind of projects) failures[`a-${kind}`] = 'empty';
  await root.locator('[data-index-refresh]').click();
  await expect(root.getByRole('button', { name: 'Create project' })).toBeVisible();
  await expect(root.locator('[data-index-count]')).toHaveText('0 resources');
});

test('Usage shows lifetime totals, preparing bytes and rejects another account', async ({ page }) => {
  const state = await fixture(page);
  await expect(page.locator('#overview-usage')).toContainText('480.00 MiB (503316480 B)');
  await page.locator('.sidebar [data-route=usage]').click();
  const records = page.locator('#usage-records');
  await expect(records).toContainText('480.00 MiB (503317504 B)');
  await expect(records).toContainText('Verified: 480.00 MiB (503316480 B)');
  await expect(records).toContainText('Preparing: 1.0 KiB (1024 B)');
  await expect(records).toContainText('older versions and renewals');
  await expect(records).toContainText('limiting rollback history does not free quota');
  await page.reload();
  await expect(records).toContainText('Verified: 480.00 MiB (503316480 B)');
  state.validUsage = false;
  await page.locator('#usage-refresh').click();
  await expect(records).toContainText('Storage totals unavailable');
  await expect(records).not.toContainText('503317504');
});

test('device key survives reload and disconnect, Forget removes it from this browser', async ({ page }) => {
  const state = await fixture(page);
  await expect(page.locator('#workspace-connection')).toContainText('Saved browser key');
  await page.locator('.sidebar [data-account-open]').click();
  await page.locator('#account-disconnect').click();
  await expect(page.locator('#signing-context')).not.toHaveText('Account connected');
  await page.reload();
  await expect(page.locator('#signing-context')).toHaveText('Account connected');
  expect(state.starts).toBe(1);
  await page.locator('.sidebar [data-route=settings]').click();
  await expect(page.locator('[data-surface=settings]')).toContainText('Disconnecting keeps it saved');
  await page.locator('#account-device-forget').click();
  await expect(page.locator('#account-device-status')).toContainText('device key was removed');
  await page.reload();
  await expect(page.locator('#signing-context')).toHaveText('Sign in to your account');
  await expect(page.locator('#account-device-forget')).toBeHidden();
  expect(
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const req = indexedDB.open('permahub-device-identity-v1', 1);
        req.onsuccess = () => resolve(req.result);
      });
      try {
        return await new Promise<number>((resolve) => {
          const count = db.transaction('identities').objectStore('identities').count();
          count.onsuccess = () => resolve(count.result);
        });
      } finally {
        db.close();
      }
    }),
  ).toBe(0);
});

test('CLI import is memory-only and clears on reload', async ({ page }) => {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' && !url.pathname.startsWith('/api/') ? route.continue() : route.abort();
  });
  const seed = randomBytes(32);
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const identity = {
    version: 1,
    algorithm: 'ed25519',
    private_key: seed.toString('hex'),
    public_key: createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'),
  };
  await page.goto('/overview');
  await page.locator('#identity-open').click();
  await page.locator('#key-file').setInputFiles({
    name: 'fixture.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(identity)),
  });
  await page.locator('#key-import-submit').click();
  await expect(page.locator('#settings-key-context')).toContainText('Imported CLI identity in page memory');
  await page.reload();
  await expect(page.locator('#settings-key-context')).toHaveText('No CLI key imported.');
  await expect(page.locator('#connect-form button')).toBeDisabled();
  await expect(page.locator('#forget-key')).toBeDisabled();
});

test('appearance control is available on desktop and mobile and survives route changes', async ({ page }) => {
  await fixture(page);
  await page.goto('/overview');
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const toggle = page.getByRole('button', { name: 'Toggle light and dark theme' });
    await expect(toggle).toBeVisible();
    await toggle.click();
    const theme = await page.locator('html').getAttribute('data-theme');
    await page.goto('/buckets');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme!);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('dashboard stays responsive when live text changes and the language switches', async ({ page }) => {
  await fixture(page);
  await page.goto('/overview/');
  const language = page.locator('#language-select');
  const live = page.locator('#i18n-regression-fixture');
  await language.selectOption('vi');
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');

  await page.evaluate(() => {
    const live = document.createElement('div');
    live.id = 'i18n-regression-fixture';
    const nested = document.createElement('span');
    nested.textContent = 'Settings';
    const code = document.createElement('code');
    code.textContent = 'Close';
    live.append('Close', nested, code);
    document.body.append(live);
  });
  await expect(live).toHaveText('ĐóngCài đặtClose');

  await live.evaluate((element) => {
    const text = element.firstChild as Text;
    text.data = 'Activity';
    text.data = 'Activity';
    const code = element.querySelector('code')?.firstChild as Text;
    code.data = 'Settings';
  });
  await expect(live).toHaveText('Hoạt độngCài đặtSettings');

  await language.selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(live).toHaveText('ActivitySettingsSettings');
});

for (const width of [390, 768, 1366]) {
  test(`project explorer, management views and release files at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await fixture(page);
    if (width === 768) await page.addStyleTag({ content: 'html {font-size:200% !important}' });
    const fits = async () =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const kind of ['sites', 'fullstack', 'appforge']) {
      const explorer = index(page).getByRole('button', { name: 'Project explorer' });
      await expect(explorer).toHaveAttribute('aria-pressed', 'true');
      await explorer.focus();
      await page.keyboard.press('Enter');
      const group = index(page)
        .locator('details')
        .filter({ has: page.getByText(kind + '-project', { exact: true }) });
      await expect(group.getByRole('link', { name: 'Open project' })).toHaveAttribute(
        'href',
        new RegExp('project=a-' + kind),
      );
      await fits();
      await group.getByRole('link', { name: 'Resource a-' + kind }).click();
      const product = page.locator('[data-product=' + kind + ']');
      const history = product.locator('.history-browser');
      await expect(
        history
          .getByRole('button', {
            name: kind === 'appforge' ? 'Files' : 'Deployments',
            exact: true,
          })
          .first(),
      ).toHaveAttribute('aria-pressed', 'true');
      if (process.env.PERMAHUB_CAPTURE_FIXTURES && kind !== 'appforge')
        await history.screenshot({ path: test.info().outputPath(kind + '.png') });
      if (kind === 'sites') {
        await expect(page.locator('[data-product-catalog=sites]')).toBeHidden();
        await expect(history.getByRole('heading', { name: 'Active deployment' })).toBeVisible();
        await expect(history.locator('.cloud-record-cols:visible')).toContainText('Version / deployment');
        await expect(history.locator('summary:visible')).toContainText('activate');
        await history.getByRole('button', { name: 'Domains', exact: true }).click();
        await history.locator('summary:visible').click();
        await expect(history.getByRole('link', { name: 'Visit site' })).toHaveAttribute(
          'href',
          'https://fixture.example',
        );
      }
      if (kind === 'fullstack') await expect(history.locator('summary:visible')).toContainText('ready');
      if (kind !== 'appforge') {
        await history.getByRole('button', { name: 'Settings', exact: true }).click();
        await expect(history.locator('.management-settings:visible button').first()).toBeVisible();
      }
      if (kind === 'appforge') {
        const files = history.locator('.artifact-browser:visible');
        await files.getByRole('button', { name: 'docs', exact: true }).click();
        await expect(files.getByText('manual.md')).toBeVisible();
        await files.getByRole('button', { name: 'Files', exact: true }).click();
        await expect(files.getByRole('button', { name: 'docs', exact: true })).toBeFocused();
      }
      await history.getByRole('button', { name: 'Releases', exact: true }).click();
      if (kind === 'appforge') {
        await history.locator('.release-card > summary').filter({ hasText: 'v1.2' }).click();
        await expect(history.locator('.artifact-browser:visible').getByRole('button', { name: 'docs' })).toBeVisible();
      }
      if (process.env.PERMAHUB_CAPTURE_FIXTURES && kind === 'appforge')
        await history.screenshot({ path: test.info().outputPath('appforge.png') });
      await page.locator('#language-select').selectOption('vi');
      await expect(history.getByRole('button', { name: 'Bản phát hành', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await fits();
      await page.locator('#language-select').selectOption('en');
      await page.goto('/overview/');
      if (width === 768) await page.addStyleTag({ content: 'html {font-size:200% !important}' });
    }
  });
}

test('Bucket opens a nested Git file, restores its folder and switches refs', async ({ page }) => {
  const sha = (n: number) => String(n).repeat(40);
  const file = (name: string, n: number, mode = '100644') => ({ name, sha: sha(n), mode });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const id = path.split('/').pop();
    const object =
      id === sha(1)
        ? { type: 'tree', entries: [file('src', 2, '40000')] }
        : id === sha(2)
          ? { type: 'tree', entries: [file('main.ts', 3)] }
          : { type: 'blob', base64: 'Y29uc3QgeCA9IDE7' };
    const json = path.endsWith('/repos')
      ? { repos: ['Demo'] }
      : path.endsWith('/refs')
        ? { refs: { 'refs/heads/main': sha(1), 'refs/tags/source': sha(3) }, head: 'refs/heads/main' }
        : path.includes('/objects/')
          ? { ...object, git_sha1: id }
          : { projects: [], bindings: [] };
    return route.fulfill({ json });
  });
  await page.goto('/buckets/?owner=ed25519:' + 'a'.repeat(64));
  await page.locator('#repositories button').click();
  await page.locator('#git-folders').getByRole('button', { name: 'src' }).click();
  await page.locator('#git-search').fill('main');
  await page.locator('#tree').getByRole('button', { name: 'main.ts' }).click();
  await expect(page.locator('#file-content code')).toHaveText('const x = 1;');
  await expect(page.locator('#git-path')).toContainText('main.ts');
  if (process.env.PERMAHUB_CAPTURE_FIXTURES)
    await page.locator('.git-browser').screenshot({ path: test.info().outputPath('bucket.png') });
  await page.locator('#git-path button').first().click();
  await expect(page.locator('.repo-table-head')).toBeVisible();
  await expect(page.locator('#tree')).toContainText('src/');
  await page.locator('#ref-select').selectOption(sha(3));
  await expect(page.locator('#file-content code')).toHaveText('const x = 1;');
  await expect(page.locator('#git-folders button')).toHaveCount(0);
});

test('deploy from a signed Bucket commit to a verified Static Site channel', async ({ page }) => {
  await fixture(page);
  const sha = 'a'.repeat(40);
  const asset = { path: 'index.html', locator: 'B'.repeat(43), sha256: 'c'.repeat(64), size: 18 };
  const commands: string[] = [];
  let generation = '',
    release = '',
    channel = '',
    version = 1,
    verified = false;
  await page.route('**/api/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const req = route.request().postDataJSON();
    const payload = req.payload;
    const reply = (items: unknown[]) => route.fulfill({ json: { items, next_cursor: null, observed_at: 1 } });
    const command = (id: string, resourceVersion: number) =>
      route.fulfill({
        status: 201,
        json: {
          status: 'succeeded',
          resource_id: id,
          resource_version: resourceVersion,
          operation_id: 'op-' + commands.length,
          status_url: '/api/v2/operations/query',
        },
      });
    if (path === '/api/v2/bucket/query' && payload.project_id === 'a-bucket')
      return reply([
        {
          id: 'item-a-bucket',
          project_id: 'a-bucket',
          name: 'nasa-2026',
          git_name: 'nasa-2026',
          clone_url: 'permahub://bernie-workspace/hackonteam/nasa-2026',
          version: 1,
        },
      ]);
    if (path === '/api/v2/bucket/item-a-bucket/git/read') {
      expect(req.action).toBe('bucket.git.read');
      if (payload.kind === 'refs')
        return route.fulfill({ json: { head: 'refs/heads/main', refs: { 'refs/heads/main': sha } } });
      expect(payload).toMatchObject({ kind: 'static-assets', sha, ref: 'refs/heads/main', directory: 'dist' });
      return route.fulfill({ json: { commit: sha, directory: 'dist', contents: [asset] } });
    }
    if (path === '/api/v2/sites/query' && payload.project_id === 'a-sites')
      return reply([{ id: 'item-a-sites', project_id: 'a-sites', name: 'Test site', version }]);
    if (path === '/api/v2/generations/query')
      return reply(
        generation
          ? [
              {
                id: generation,
                version: verified ? 2 : 1,
                state: verified ? 'verified' : 'preparing',
                contents: [asset],
              },
            ]
          : [],
      );
    if (path === '/api/v2/sites/releases/query')
      return reply(release ? [{ id: release, label: 'release-test', generation_id: generation }] : []);
    if (path === '/api/v2/sites/channels/query')
      return reply(channel ? [{ branch: 'main', version: 1, active_release_id: channel }] : []);
    if (path === '/api/v2/sites/item-a-sites/generations') {
      expect(payload).toMatchObject({ network: 'irys-devnet', contents: [asset], expected_version: 1 });
      commands.push('generation');
      version++;
      generation = 'generated';
      return command(generation, 1);
    }
    if (path === '/api/v2/generations/generated/verify') {
      expect(payload.expected_version).toBe(1);
      verified = true;
      commands.push('verify');
      return command(generation, 2);
    }
    if (path === '/api/v2/sites/item-a-sites/releases') {
      expect(verified).toBe(true);
      expect(payload).toMatchObject({ generation_id: generation, expected_version: 2 });
      commands.push('release');
      release = 'released';
      version++;
      return command(release, 1);
    }
    if (path === '/api/v2/sites/item-a-sites/activate') {
      expect(payload).toMatchObject({ release_id: release, branch: 'main', expected_version: 0 });
      commands.push('activate');
      channel = release;
      return command('item-a-sites', 1);
    }
    return route.fallback();
  });
  await index(page).getByRole('link', { name: 'Resource a-sites', exact: true }).click();
  const panel = page.locator('[data-bucket-deploy=sites]');
  await panel.locator('[data-bucket-source]').selectOption('item-a-bucket');
  await expect(panel.locator('[data-bucket-branch]')).toHaveValue('main');
  await expect(panel.locator('[data-bucket-source-status]')).toContainText(sha);
  await panel.getByRole('button', { name: 'Import compiled files from Bucket' }).click();
  await expect(panel.locator('[name=assets]')).toHaveValue(/index\.html/);
  expect(commands).toEqual([]);
  await panel.locator('[name=label]').fill('release-test');
  await panel.locator('[name=confirm_public]').check();
  await panel.getByRole('button', { name: 'Verify, publish and activate Site release' }).click();
  await expect(panel.locator('[data-bucket-static-result]')).toContainText('Release released is active on main');
  expect(commands).toEqual(['generation', 'verify', 'release', 'activate']);
});
test('Fullstack Bucket handoff keeps the release ID when Sandbox rejects admission', async ({ page }) => {
  await fixture(page);
  const sha = 'd'.repeat(40);
  const calls: string[] = [];
  let image = '',
    spec: unknown = {},
    saved = false;
  await page.route('**/api/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const payload = route.request().postDataJSON().payload;
    const reply = (items: unknown[]) => route.fulfill({ json: { items, next_cursor: null, observed_at: 1 } });
    if (path === '/api/v2/bucket/query' && payload.project_id === 'a-bucket')
      return reply([
        {
          id: 'item-a-bucket',
          project_id: 'a-bucket',
          name: 'nasa-2026',
          git_name: 'nasa-2026',
          clone_url: 'permahub://bernie-workspace/hackonteam/nasa-2026',
          version: 1,
        },
      ]);
    if (path === '/api/v2/bucket/item-a-bucket/git/read')
      return route.fulfill({ json: { head: 'refs/heads/main', refs: { 'refs/heads/main': sha } } });
    if (path === '/api/v2/services/query' && payload.project_id === 'a-fullstack')
      return reply([
        { id: 'item-a-fullstack', project_id: 'a-fullstack', name: 'Test service', version: saved ? 2 : 1 },
      ]);
    if (path === '/api/v2/services/releases/query')
      return reply(
        saved ? [{ id: 'release-fixture', service_id: 'item-a-fullstack', label: 'fullstack-test', image, spec }] : [],
      );
    if (path === '/api/v2/services/item-a-fullstack/releases') {
      calls.push('release');
      saved = true;
      image = payload.image;
      spec = payload.spec;
      return route.fulfill({
        status: 201,
        json: {
          status: 'succeeded',
          resource_id: 'release-fixture',
          resource_version: 1,
          operation_id: 'op-release',
          status_url: '/api/v2/operations/query',
        },
      });
    }
    if (path === '/api/v2/services/item-a-fullstack/preview') {
      calls.push('preview');
      expect(payload).toMatchObject({ release_id: 'release-fixture', network: 'akash-sandbox', expected_version: 2 });
      return route.fulfill({
        status: 503,
        json: {
          error: {
            code: 'POLICY_UNCONFIGURED',
            message: 'Preview policy is not configured',
            request_id: 'test-policy',
            retryable: false,
          },
        },
      });
    }
    return route.fallback();
  });
  await index(page).getByRole('link', { name: 'Resource a-fullstack', exact: true }).click();
  const panel = page.locator('[data-bucket-deploy=fullstack]');
  await panel.locator('[data-bucket-source]').selectOption('item-a-bucket');
  await expect(panel.locator('[data-bucket-branch]')).toHaveValue('main');
  await panel.locator('[name=label]').fill('fullstack-test');
  await panel.locator('[name=image]').fill('registry.example/team/app@sha256:' + 'a'.repeat(64));
  await panel.locator('[name=port]').fill('3000');
  await panel.locator('[name=request_preview]').check();
  await panel.locator('[name=expires_at]').fill(new Date(Date.now() + 3_600_000).toISOString().slice(0, 16));
  const submit = panel.getByRole('button', { name: 'Register release / request Preview' });
  await submit.click();
  await expect(panel.locator('[data-bucket-fullstack-result]')).toContainText(/release-fixture.*POLICY_UNCONFIGURED/s);
  await submit.click();
  await expect(panel.locator('[data-bucket-fullstack-result]')).toContainText(/release-fixture.*POLICY_UNCONFIGURED/s);
  expect(calls).toEqual(['release', 'preview', 'preview']);
});
