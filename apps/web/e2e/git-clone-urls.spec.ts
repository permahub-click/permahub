import { expect, test, type Locator, type Page } from '@playwright/test';
import { generateKeyPairSync, randomBytes } from 'node:crypto';

type Command = { resource_id: string; resource_version: number; status: string };
test.describe.configure({ timeout: 90_000 });

function identity() {
  const { privateKey } = generateKeyPairSync('ed25519');
  const jwk = privateKey.export({ format: 'jwk' });
  return {
    version: 1,
    algorithm: 'ed25519',
    private_key: Buffer.from(jwk.d!, 'base64url').toString('hex'),
    public_key: Buffer.from(jwk.x!, 'base64url').toString('hex'),
  };
}
async function openAccount(page: Page) {
  if (!(await page.locator('#account-dialog').isVisible())) await page.locator('.sidebar [data-account-open]').click();
  await expect(page.locator('#account-dialog')).toBeVisible();
}
async function closeAccount(page: Page) {
  await page.getByRole('button', { name: 'Close workspace settings', exact: true }).click();
}
async function loadIdentity(page: Page, key: ReturnType<typeof identity>) {
  await page.locator('#identity-open').click();
  await page.locator('#key-file').setInputFiles({
    name: 'clone-url-identity.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(key)),
  });
  await page.locator('#key-import-submit').click();
  await expect(page.locator('#identity-dialog')).not.toBeVisible();
}
async function command(page: Page, path: string, submit: () => Promise<unknown>): Promise<Command> {
  const received = page.waitForResponse((response) => new URL(response.url()).pathname === path);
  await submit();
  const response = await received;
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}
async function claim(page: Page) {
  const key = identity();
  await page.goto('/overview');
  await loadIdentity(page, key);
  await openAccount(page);
  await page.locator('#claim-details > summary').click();
  await page.locator('#claim-form [name=workspace_name]').fill('Clone URL workspace');
  await command(page, '/api/v2/accounts/claim', () => page.locator('#claim-form button[type=submit]').click());
  await expect(page.locator('#account-state')).toContainText(`Connected acct_${key.public_key}`);
  await expect(page.locator('#workspace-select option')).toHaveCount(1);
  await closeAccount(page);
  return key;
}
async function saveHandle(page: Page, kind: 'workspace' | 'account', handle: string) {
  await openAccount(page);
  const settings = page.locator('#account-handle-form').locator('..');
  if ((await settings.getAttribute('open')) === null) await settings.locator('summary').click();
  const form = page.locator(`#${kind}-handle-form`);
  await expect(form).toBeVisible();
  await form.locator('[name=handle]').fill(handle);
  const workspaceId = await page.locator('#workspace-select').inputValue();
  const path = kind === 'account' ? '/api/v2/accounts/handle' : `/api/v2/workspaces/${workspaceId}/handle`;
  await command(page, path, () => form.locator('button[type=submit]').click());
  await expect(page.locator(`#${kind}-handle-feedback`)).toContainText(`Handle saved as ${handle}.`);
  await closeAccount(page);
}
async function openRecord(record: Locator) {
  await expect(record).toBeAttached();
  if ((await record.getAttribute('open')) === null) await record.locator('summary').click();
}
async function denyClipboard(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new DOMException('Clipboard denied', 'NotAllowedError');
        },
      },
    });
  });
}

test('[local Worker] workspace clone URL preserves encoded names, supports repeat keyboard copy and follows handle changes', async ({
  page,
  context,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await claim(page);
  // Hold the workspace read across the newly created project's selection.
  let release!: () => void;
  let delayed = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v2/access/query', async (route) => {
    const request = route.request();
    if (request.method() === 'POST' && request.postDataJSON().payload.scope === 'workspace') {
      delayed = true;
      await gate;
    }
    await route.continue();
  });
  const originalHandle = await page.locator('#workspace-handle').inputValue();
  expect(originalHandle).toMatch(/^w-[0-9a-f]{32}$/);
  const slug = `clone-${randomBytes(4).toString('hex')}`;
  await page.locator('.page-heading [data-create-open]').click();
  await page.locator('[data-create-kind=bucket]').click();
  await page.locator('#create-slug').fill(slug);
  await page.locator('#create-resource-name').fill('Mã nguồn 你好 !');
  const bucket = await command(page, '/api/v2/bucket', () => page.locator('#guided-create-submit').click());
  const root = page.locator('[data-product=bucket]');
  await expect(root.locator('[data-resource-select]')).toHaveValue(bucket.resource_id);
  await expect.poll(() => delayed).toBe(true);
  release();
  await expect(page.locator('#workspace-handle-state')).toContainText('You can change this handle');
  const form = root.locator('[data-product-command=repository]');
  await form.locator('..').locator('summary').click();
  await form.locator('[name=name]').fill('source');
  await command(page, `/api/v2/bucket/${bucket.resource_id}/repos`, () => form.locator('button[type=submit]').click());
  const record = root.locator('[data-product-records] details.record-row').first();
  await openRecord(record);
  const suffix = `${slug}/M%C3%A3%20ngu%E1%BB%93n%20%E4%BD%A0%E5%A5%BD%20%21/source`;
  const originalUrl = `permahub://${originalHandle}/${suffix}`;
  await expect(record.locator('code')).toHaveText(originalUrl);
  await expect(record.locator('dt')).not.toContainText(['clone_url', 'legacy_clone_url']);
  const copy = record.getByRole('button', { name: 'Copy clone URL', exact: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    await copy.focus();
    await page.keyboard.press('Enter');
    await expect(record.getByRole('status')).toHaveText('Copied.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(originalUrl);
    await expect(copy).toBeFocused();
    await expect(record.locator('code')).toHaveText(originalUrl);
  }
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
      await expect(copy).toBeVisible();
    }
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
  await expect(copy).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '';
  });
  await root.screenshot({ path: testInfo.outputPath('workspace-clone-320.png') });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const handle = `team-${randomBytes(6).toString('hex')}`;
  await saveHandle(page, 'workspace', handle);
  await openRecord(record);
  await expect(record.locator('code')).toHaveText(`permahub://${handle}/${suffix}`);
  await copy.click();
  await expect(record.getByRole('status')).toHaveText('Copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`permahub://${handle}/${suffix}`);
  expect(errors).toEqual([]);
});

test('[local Worker] personal repositories use the account handle and keep a manual copy path after clipboard denial', async ({
  page,
}) => {
  await claim(page);
  const handle = `owner-${randomBytes(6).toString('hex')}`;
  await saveHandle(page, 'account', handle);
  await page.locator('.sidebar [data-route=buckets]').click();
  await page.getByText('Create a personal bucket', { exact: true }).click();
  const create = page.locator('#personal-bucket-create');
  await create.locator('[name=name]').fill('Personal source');
  await command(page, '/api/v2/bucket/standalone', () => create.locator('button[type=submit]').click());
  const bucket = page.locator('#personal-buckets > section').filter({ hasText: 'Personal source' });
  const repositories = bucket.locator('details');
  await openRecord(repositories);
  const form = repositories.locator('form');
  await form.locator('[name=name]').fill('source');
  const received = page.waitForResponse((response) =>
    /\/api\/v2\/bucket\/[^/]+\/repos$/.test(new URL(response.url()).pathname),
  );
  await form.locator('button[type=submit]').click();
  expect((await received).status()).toBe(201);
  await expect(page.locator('#access-state')).toHaveText('Private repository created.');
  await openRecord(repositories);
  const record = repositories.locator('.record-row');
  const expected = `permahub://${handle}/Personal%20source/source`;
  await expect(record.locator('code')).toHaveText(expected);
  const permissionState = await page.locator('#access-state').textContent();
  await denyClipboard(page);
  const copy = record.getByRole('button', { name: 'Copy clone URL', exact: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    await copy.click();
    await expect(record.getByRole('status')).toContainText('Clipboard unavailable. Select and copy:');
    await expect(record.getByRole('status').locator('code')).toHaveText(expected);
    await expect(record.locator('code').first()).toHaveText(expected);
    await expect(copy).toBeVisible();
    await expect(copy).toBeEnabled();
  }
  await expect(page.locator('#access-state')).toHaveText(permissionState!);
});

test('[repository fixture] pagination renders legacy fallback and an explicit unavailable state without duplicate URL metadata', async ({
  page,
}) => {
  // These responses cover UI pagination and fallback states, not Worker authorization.
  const key = identity();
  const accountId = `acct_${key.public_key}`;
  const now = Math.floor(Date.now() / 1000);
  const workspace = {
    id: 'workspace_clone_fixture',
    name: 'Clone fixture',
    version: 1,
    handle: 'clone-team',
    handle_version: 1,
  };
  const project = { id: 'project_clone_fixture', workspace_id: workspace.id, slug: 'code', kind: 'bucket', version: 1 };
  const bucket = {
    id: 'bucket_clone_fixture',
    project_id: project.id,
    name: 'Fixture bucket',
    kind: 'bucket',
    version: 1,
  };
  const canonical = 'permahub://clone-team/code/Fixture%20bucket/source';
  const legacy = `permahub://ed25519:${key.public_key}/legacy`;
  const repos = [
    {
      id: 'repo_canonical',
      name: 'source',
      version: 1,
      visibility: 'private',
      clone_url: canonical,
      legacy_clone_url: `permahub://ed25519:${key.public_key}/source`,
    },
    { id: 'repo_legacy', name: 'legacy', version: 1, visibility: 'private', clone_url: null, legacy_clone_url: legacy },
    {
      id: 'repo_unavailable',
      name: 'MixedCase',
      version: 1,
      visibility: 'private',
      clone_url: null,
      legacy_clone_url: null,
    },
  ];
  await page.route('**/api/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const payload = route.request().postDataJSON().payload;
    if (path === '/api/v2/identity/query')
      return route.fulfill({ json: { account: { id: accountId, status: 'active', auth_version: 1 }, keys: [] } });
    if (path === '/api/v2/access/query')
      return route.fulfill({
        json: {
          scope: payload.scope,
          resource_id: payload.resource_id,
          version: 1,
          role: 'owner',
          members: [],
          invitations: [],
          pending_promotions: [],
        },
      });
    if (path === '/api/v2/bucket/repos/query')
      return route.fulfill({
        json: {
          items: payload.cursor ? repos.slice(1) : repos.slice(0, 1),
          next_cursor: payload.cursor ? null : 'repo-next',
          observed_at: now,
        },
      });
    return route.fulfill({
      json: {
        items:
          path === '/api/v2/workspaces/query'
            ? [workspace]
            : path === '/api/v2/projects/query'
              ? [project]
              : path === '/api/v2/bucket/query'
                ? [bucket]
                : [],
        next_cursor: null,
        observed_at: now,
      },
    });
  });
  await page.goto('/buckets');
  await loadIdentity(page, key);
  await openAccount(page);
  await page.locator('#connect-form button[type=submit]').click();
  await expect(page.locator('#account-state')).toContainText(`Connected ${accountId}`);
  await expect(page.locator('#project-select option[value=project_clone_fixture]')).toBeAttached();
  await page.locator('#project-select').selectOption(project.id);
  await closeAccount(page);
  const records = page.locator('[data-product=bucket] [data-product-records]');
  const canonicalRecord = records.locator('details').filter({ hasText: 'repo_canonical' });
  await openRecord(canonicalRecord);
  await expect(canonicalRecord.locator('code')).toHaveText(canonical);
  await records.getByRole('button', { name: 'Load more records', exact: true }).click();
  await expect(records.locator('details')).toHaveCount(3);
  const legacyRecord = records.locator('details').filter({ hasText: 'repo_legacy' });
  await openRecord(legacyRecord);
  await expect(legacyRecord).toContainText('Legacy clone URL:');
  await expect(legacyRecord.locator('code')).toHaveText(legacy);
  await expect(legacyRecord.locator('pre')).not.toContainText('clone_url');
  await denyClipboard(page);
  await legacyRecord.getByRole('button', { name: 'Copy legacy clone URL', exact: true }).click();
  await expect(legacyRecord.getByRole('status').locator('code')).toHaveText(legacy);
  await expect(legacyRecord.locator('code').first()).toHaveText(legacy);
  const unavailable = records.locator('details').filter({ hasText: 'repo_unavailable' });
  await openRecord(unavailable);
  await expect(unavailable).toContainText('No clone URL: this repository name is outside Git transport naming rules.');
  await expect(unavailable.getByRole('button')).toHaveCount(0);
  await expect(records.getByRole('button', { name: 'Load more records', exact: true })).toHaveCount(0);
});
