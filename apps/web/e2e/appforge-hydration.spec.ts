import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import { createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';

type Identity = { version: 1; algorithm: 'ed25519'; private_key: string; public_key: string };
type Command = { resource_id: string; resource_version: number; status: string };
test.describe.configure({ timeout: 60_000 });
const initialMetadata = {
  name: 'Hydrated application',
  description: 'Metadata and references survive a second save.',
  homepage: 'https://example.com/application',
};
const initialArtifacts = [
  {
    kind: 'document',
    path: 'README.md',
    backend: 'irys',
    network: 'irys-devnet',
    locator: 'appforge_hydration_readme',
    sha256: 'a'.repeat(64),
    size: 123,
  },
  {
    kind: 'oci-image',
    path: 'runtime/image',
    image: `registry.example/team/app@sha256:${'b'.repeat(64)}`,
    sha256: 'b'.repeat(64),
    size: 456,
  },
];
// These are metadata references only. Neither a successful save nor these tests
// assert availability, verification, upload, backup, or deployment of any bytes.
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
async function loadIdentity(page: Page, key: Identity) {
  await page.locator('#identity-open').click();
  await page.locator('#key-file').setInputFiles({
    name: 'appforge-hydration-identity.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(key)),
  });
  await page.locator('#key-import-submit').click();
  await expect(page.locator('#identity-dialog')).not.toBeVisible();
}
async function openAccount(page: Page) {
  if (!(await page.locator('#account-dialog').isVisible())) await page.locator('.sidebar [data-account-open]').click();
  await expect(page.locator('#account-dialog')).toBeVisible();
}
async function closeAccount(page: Page) {
  if (await page.locator('#account-dialog').isVisible())
    await page.getByRole('button', { name: 'Close workspace settings', exact: true }).click();
}
async function createApplication(page: Page) {
  const key = identity();
  await page.goto('/overview');
  await loadIdentity(page, key);
  await openAccount(page);
  await page.locator('#claim-details > summary').click();
  const claimed = page.waitForResponse((response) => isPath(response.request(), '/api/v2/accounts/claim'));
  await page.locator('#claim-form [name=workspace_name]').fill('AppForge hydration workspace');
  await page.locator('#claim-form button[type=submit]').click();
  expect((await claimed).status()).toBe(201);
  await expect(page.locator('#account-state')).toContainText(`Connected acct_${key.public_key}`);
  await expect(page.locator('#workspace-select option')).toHaveCount(1);
  await closeAccount(page);
  await page.locator('.page-heading [data-create-open]').click();
  await page.locator('[data-create-kind=appforge]').click();
  await expect(page.locator('#guided-create-form')).toBeVisible();
  await page.locator('#create-slug').fill(`hydration-${randomBytes(4).toString('hex')}`);
  await page.locator('#create-resource-name').fill('Hydration application');
  const created = page.waitForResponse((response) => isPath(response.request(), '/api/v2/appforge/apps'));
  await page.locator('#guided-create-submit').click();
  const response = await created;
  expect(response.status()).toBe(201);
  const resource = (await response.json()) as Command;
  const root = page.locator('[data-product=appforge]');
  await expect(root.locator('[data-resource-select]')).toHaveValue(resource.resource_id);
  await expect(root).not.toHaveAttribute('aria-busy', 'true');
  const form = root.locator('[data-product-command=draft]');
  if ((await form.locator('..').getAttribute('open')) === null)
    await root.getByText('Edit versioned metadata and artifact references', { exact: true }).click();
  await expect(form.locator('[name=expected_version]')).toHaveValue('0');
  await expect(form.locator('button[type=submit]')).toBeEnabled();
  return { key, resource, root, form };
}
async function saveDraft(page: Page, root: Locator, appId: string, version: number) {
  const saved = page.waitForResponse((response) => isPath(response.request(), `/api/v2/appforge/apps/${appId}/drafts`));
  const queried = page.waitForResponse(
    (response) =>
      isPath(response.request(), '/api/v2/appforge/drafts/query') &&
      response.request().postDataJSON().payload.resource_id === appId,
  );
  await root.locator('[data-product-command=draft] button[type=submit]').click();
  const response = await saved;
  expect(response.status()).toBe(201);
  expect(await response.json()).toMatchObject({
    status: 'succeeded',
    resource_id: appId,
    resource_version: version + 1,
  });
  expect(response.request().postDataJSON()).toMatchObject({
    action: 'appforge.drafts.save',
    environment: 'local',
    payload: { expected_version: version },
  });
  const queryResponse = await queried;
  expect(queryResponse.status()).toBe(200);
  const result = await queryResponse.json();
  expect(result.items).toHaveLength(1);
  const draft = result.items[0];
  expect(draft).toMatchObject({ id: appId, app_id: appId, version: version + 1 });
  expect(draft).not.toHaveProperty('metadata_json');
  expect(draft).not.toHaveProperty('manifest_json');
  await expect(root.locator('[data-product-feedback]')).toContainText('Metadata command completed');
  await expect(root.locator('[data-product-command=draft] [name=expected_version]')).toHaveValue(String(version + 1));
  return { draft, payload: response.request().postDataJSON().payload };
}
async function firstSave(page: Page, root: Locator, form: Locator, appId: string) {
  await form.locator('[name=name]').fill(initialMetadata.name);
  await form.locator('[name=description]').fill(initialMetadata.description);
  await form.locator('[name=homepage]').fill(initialMetadata.homepage);
  await form.getByText('Advanced JSON references', { exact: true }).click();
  await form.locator('[name=artifacts]').fill(JSON.stringify(initialArtifacts, null, 2));
  const result = await saveDraft(page, root, appId, 0);
  expect(result.payload).toMatchObject({
    metadata: initialMetadata,
    manifest: { schema_version: 1, artifacts: initialArtifacts },
  });
  expect(result.draft).toMatchObject({
    metadata: initialMetadata,
    manifest: { schema_version: 1, artifacts: initialArtifacts },
  });
  await expect(form).toHaveAttribute('data-reference-source', 'fields');
  await expect(form.locator('[data-reference-row]')).toHaveCount(2);
  await expect(form.locator('[data-reference-field=kind]').nth(1)).toHaveValue('oci-image');
  await expect(form.locator('[data-reference-field=locator]').nth(1)).toHaveValue(initialArtifacts[1]!.image!);
  expect(JSON.parse(await form.locator('[name=artifacts]').inputValue())).toEqual(initialArtifacts);
  return result.draft;
}

test('[local Worker] AppForge save hydrates public objects, second save advances version, reload freezes draft v2', async ({
  page,
}) => {
  const { key, resource, root, form } = await createApplication(page);
  await firstSave(page, root, form, resource.resource_id);
  const metadata = { ...initialMetadata, description: 'Second revision after hydration.' };
  const artifacts = initialArtifacts.map((artifact, index) => (index ? artifact : { ...artifact, size: 321 }));
  await form.locator('[name=description]').fill(metadata.description);
  await form.locator('[data-reference-field=size]').first().fill('321');
  const second = await saveDraft(page, root, resource.resource_id, 1);
  expect(second.payload).toMatchObject({ metadata, manifest: { schema_version: 1, artifacts } });
  expect(second.draft).toMatchObject({ version: 2, metadata, manifest: { schema_version: 1, artifacts } });
  await expect(form.locator('[name=name]')).toHaveValue(metadata.name);
  await expect(form.locator('[name=homepage]')).toHaveValue(metadata.homepage);
  expect(JSON.parse(await form.locator('[name=artifacts]').inputValue())).toEqual(artifacts);

  await page.reload();
  await expect(page.locator('#connect-form button[type=submit]')).toBeDisabled();
  await loadIdentity(page, key);
  await openAccount(page);
  await page.locator('#connect-form button[type=submit]').click();
  await expect(page.locator('#account-state')).toContainText(`Connected acct_${key.public_key}`);
  await closeAccount(page);
  await expect(root.locator('[data-resource-select]')).toHaveValue(resource.resource_id);
  await expect(root).not.toHaveAttribute('aria-busy', 'true');
  if ((await form.locator('..').getAttribute('open')) === null)
    await root.getByText('Edit versioned metadata and artifact references', { exact: true }).click();
  await expect(form.locator('[name=expected_version]')).toHaveValue('2');
  await expect(form.locator('[name=name]')).toHaveValue(metadata.name);
  await expect(form.locator('[name=description]')).toHaveValue(metadata.description);
  await expect(form.locator('[name=homepage]')).toHaveValue(metadata.homepage);
  await expect(form.locator('[data-reference-row]')).toHaveCount(2);
  await expect(form.locator('[data-reference-field=size]').first()).toHaveValue('321');
  await expect(form.locator('[data-reference-field=locator]').nth(1)).toHaveValue(initialArtifacts[1]!.image!);
  expect(JSON.parse(await form.locator('[name=artifacts]').inputValue())).toEqual(artifacts);

  await root.getByText('Publish an immutable release', { exact: true }).click();
  const releaseForm = root.locator('[data-product-command=forge-release]');
  await expect(releaseForm.locator('[name=draft_version]')).toHaveValue('2');
  await releaseForm.locator('[name=label]').fill('hydrated-v2');
  const released = page.waitForResponse((response) =>
    isPath(response.request(), `/api/v2/appforge/apps/${resource.resource_id}/releases`),
  );
  const releaseQuery = page.waitForResponse((response) =>
    isPath(response.request(), '/api/v2/appforge/releases/query'),
  );
  await releaseForm.locator('button[type=submit]').click();
  const response = await released;
  expect(response.status()).toBe(201);
  const release = (await response.json()) as Command;
  expect(release.status).toBe('succeeded');
  expect(response.request().postDataJSON()).toMatchObject({
    action: 'appforge.releases.create',
    environment: 'local',
    payload: { expected_version: resource.resource_version, draft_version: 2, label: 'hydrated-v2' },
  });
  const queryResponse = await releaseQuery;
  expect(queryResponse.status()).toBe(200);
  expect((await queryResponse.json()).items).toEqual([
    expect.objectContaining({
      id: release.resource_id,
      app_id: resource.resource_id,
      label: 'hydrated-v2',
      metadata,
      manifest: { schema_version: 1, artifacts },
    }),
  ]);
  await expect(root.locator('[data-product-feedback]')).toContainText('Metadata command completed');
  await expect(form.locator('[name=expected_version]')).toHaveValue('2');
});

test('[failure fixture] malformed or unavailable AppForge reads preserve entered data and block writes until recovery', async ({
  page,
}) => {
  const { resource, root, form } = await createApplication(page);
  const draft = await firstSave(page, root, form, resource.resource_id);
  await form.locator('[name=name]').fill('Unsaved name must survive');
  await form.locator('[name=description]').fill('Unsaved description must survive');
  await form.locator('[data-reference-field=locator]').first().fill('unsaved_reference_must_survive');
  const snapshot = () =>
    form.evaluate((element) => ({
      values: [...new FormData(element as HTMLFormElement).entries()],
      referenceSource: (element as HTMLFormElement).dataset.referenceSource,
      resource: (element as HTMLFormElement).dataset.resource,
      savedVersion: (element as HTMLFormElement).dataset.savedVersion,
    }));
  const before = await snapshot();
  const writes: Request[] = [];
  page.on('request', (request) => {
    if (
      isPath(request, `/api/v2/appforge/apps/${resource.resource_id}/drafts`) ||
      isPath(request, `/api/v2/appforge/apps/${resource.resource_id}/releases`)
    )
      writes.push(request);
  });
  const fixtures = [
    { status: 200, items: [] },
    { status: 200, items: [{ ...draft, version: '2' }] },
    { status: 200, items: [{ ...draft, version: 2, metadata: { name: 'Bad response', description: 42 } }] },
    { status: 200, items: [{ ...draft, manifest: { schema_version: 1, artifacts: [...initialArtifacts, null] } }] },
    { status: 200, items: [{ ...draft, manifest: { schema_version: 2, artifacts: initialArtifacts } }] },
    {
      status: 200,
      items: [
        { ...draft, manifest: { schema_version: 1, artifacts: [{ ...initialArtifacts[0], kind: 'future-kind' }] } },
      ],
    },
    { status: 200, items: 'invalid-page' },
    { status: 503, items: [] },
  ];
  let fixture = fixtures[0]!;
  // Only this explicitly labelled failure test overrides draft read responses.
  // Claim, project/resource creation and draft saves still use the real Worker.
  await page.route('**/api/v2/appforge/drafts/query', (route) =>
    route.fulfill({
      status: fixture.status,
      json:
        fixture.status === 503
          ? { error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Draft read unavailable', retryable: true } }
          : { items: fixture.items, next_cursor: null, observed_at: Math.floor(Date.now() / 1000) },
    }),
  );
  for (fixture of fixtures) {
    const queried = page.waitForResponse((response) => isPath(response.request(), '/api/v2/appforge/drafts/query'));
    await root.locator('[data-product-refresh]').click();
    await queried;
    await expect(root).not.toHaveAttribute('aria-busy', 'true');
    await expect(root.locator('[data-resource-summary]')).toContainText('Your entries are preserved');
    expect(await snapshot()).toEqual(before);
    await expect(form.locator('button[type=submit]')).toBeDisabled();
    await expect(root.locator('[data-product-command=forge-release] button[type=submit]')).toBeDisabled();
  }
  expect(writes).toHaveLength(0);
  await page.unroute('**/api/v2/appforge/drafts/query');
  await root.locator('[data-product-refresh]').click();
  await expect(form.locator('button[type=submit]')).toBeEnabled();
  await expect(root.locator('[data-resource-summary]')).not.toContainText('could not be loaded');
  expect(await snapshot()).toEqual(before);
  const recovered = await saveDraft(page, root, resource.resource_id, 1);
  expect(recovered.payload).toMatchObject({
    metadata: {
      ...initialMetadata,
      name: 'Unsaved name must survive',
      description: 'Unsaved description must survive',
    },
    manifest: {
      schema_version: 1,
      artifacts: [{ ...initialArtifacts[0], locator: 'unsaved_reference_must_survive' }, initialArtifacts[1]],
    },
  });
});
