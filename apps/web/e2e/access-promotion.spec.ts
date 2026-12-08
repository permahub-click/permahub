import { expect, test, type Page } from '@playwright/test';
import { generateKeyPairSync } from 'node:crypto';

const workspaceId = 'workspace_promotion_fixture';
const bucketId = 'bucket_promotion_fixture';
const viewerId = 'acct_viewer_promotion_fixture';

// These API responses exercise browser permission controls, not server authorization.
async function connectOwner(page: Page) {
  const { privateKey } = generateKeyPairSync('ed25519');
  const jwk = privateKey.export({ format: 'jwk' });
  const key = {
    version: 1,
    algorithm: 'ed25519',
    private_key: Buffer.from(jwk.d!, 'base64url').toString('hex'),
    public_key: Buffer.from(jwk.x!, 'base64url').toString('hex'),
  };
  const accountId = `acct_${key.public_key}`;
  const now = Math.floor(Date.now() / 1000);
  const workspace = { id: workspaceId, account_id: accountId, name: 'Promotion workspace', version: 1 };
  const bucket = { id: bucketId, name: 'Personal promotion bucket', version: 1, scope: 'standalone', role: 'owner' };
  let workspaceEligibleAt = now + 3 * 86_400;
  const memberRoles = { workspace: 'viewer', bucket: 'viewer' };
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const envelope = request.postDataJSON();
    const payload = envelope.payload;
    if (path === '/api/v2/identity/query') {
      return route.fulfill({ json: { account: { id: accountId, status: 'active', auth_version: 1 }, keys: [] } });
    }
    if (path === '/api/v2/access/query') {
      const scope = payload.scope as keyof typeof memberRoles;
      return route.fulfill({
        json: {
          scope,
          resource_id: payload.resource_id,
          inherited_from: null,
          role: 'owner',
          version: 1,
          members: [
            {
              account_id: viewerId,
              role: memberRoles[scope],
              role_since: now,
              eligible_at: scope === 'workspace' ? workspaceEligibleAt : null,
            },
          ],
          invitations: [],
          pending_promotions: [],
        },
      });
    }
    if (path === '/api/v2/access/members/role') {
      memberRoles[payload.scope as keyof typeof memberRoles] = payload.role;
      return route.fulfill({
        status: 201,
        json: {
          operation_id: 'operation_promotion_fixture',
          status: 'succeeded',
          resource_id: payload.resource_id,
          resource_version: 2,
          status_url: '/api/v2/operations/query',
        },
      });
    }
    return route.fulfill({
      json: {
        items: path === '/api/v2/workspaces/query' ? [workspace] : path === '/api/v2/bucket/query' ? [bucket] : [],
        next_cursor: null,
        observed_at: now,
      },
    });
  });

  await page.goto('/settings');
  await page.locator('#identity-open').click();
  await page.locator('#key-file').setInputFiles({
    name: 'promotion-fixture-identity.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(key)),
  });
  await page.locator('#key-import-submit').click();
  await expect(page.locator('#account-dialog')).toBeVisible();
  await page.locator('#connect-form button[type=submit]').click();
  await expect(page.locator('#account-state')).toContainText(`Connected ${accountId}`);
  await page.getByRole('button', { name: 'Close workspace settings', exact: true }).click();
  await expect(page.locator('#access-resource')).toHaveValue(workspaceId);
  await expect(page.locator('#access-details')).toBeVisible();
  return {
    accountId,
    publicKey: key.public_key,
    makeWorkspaceEligible: () => {
      workspaceEligibleAt = now - 1;
    },
  };
}

async function promote(page: Page, identity: { accountId: string; publicKey: string }, scope: 'bucket' | 'workspace') {
  const button = page.locator('#access-members').getByRole('button', { name: 'Make contributor', exact: true });
  await expect(button).toBeEnabled();
  const submitted = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/v2/access/members/role');
  await button.focus();
  await page.keyboard.press('Enter');
  const envelope = (await submitted).postDataJSON();
  expect(envelope).toMatchObject({
    version: 2,
    method: 'POST',
    action: 'access.members.role',
    path: '/api/v2/access/members/role',
    environment: 'local',
    account_id: identity.accountId,
    key_id: `key_${identity.publicKey}`,
    public_key: identity.publicKey,
    payload: {
      scope,
      resource_id: scope === 'bucket' ? bucketId : workspaceId,
      expected_version: 1,
      account_id: viewerId,
      role: 'collaborator',
    },
  });
  expect(envelope.signature).toMatch(/^[0-9a-f]{128}$/);
  expect(envelope.payload.idempotency_key).toBeTruthy();
  await expect(page.locator('#access-members .badge')).toHaveText('Contributor');
  await expect(page.locator('#access-state')).toHaveText('Permissions updated.');
}

test('[permissions fixture] standalone bucket viewers can be promoted immediately with a signed bucket action', async ({
  page,
}) => {
  const identity = await connectOwner(page);
  await page.locator('#access-scope').selectOption('bucket');
  await expect(page.locator('#access-resource')).toHaveValue(bucketId);
  await promote(page, identity, 'bucket');
});

test('[permissions fixture] workspace viewer promotion stays disabled until the reported tenure is eligible', async ({
  page,
}) => {
  const identity = await connectOwner(page);
  const button = page.locator('#access-members').getByRole('button', { name: /^Make contributor/ });
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute('title', 'Requires three continuous days as viewer');
  identity.makeWorkspaceEligible();
  await page.locator('#access-refresh').click();
  await promote(page, identity, 'workspace');
});
