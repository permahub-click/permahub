import { test, expect, type Page } from '@playwright/test';
import { verifyV2Envelope } from '@permahub/shared/contracts/v2';

const api = 'http://127.0.0.1:18787';
const deviceId = 'device_initiate_login_fixture';
const loginPath = `/api/auth/login?device_id=${deviceId}`;
const verificationPath = `/api/auth/device/${deviceId}`;

function pending() {
  return {
    device_id: deviceId,
    polling_token: 'b'.repeat(64),
    verification_uri: `${api}${verificationPath}`,
    user_code: 'ABCD-EFGH',
    expires_at: Math.floor(Date.now() / 1000) + 600,
    interval: 5,
  };
}

async function interceptNavigation(page: Page) {
  for (const target of [`${api}${loginPath}`, `${api}${verificationPath}`]) {
    await page.route(
      (url) => url.href === target,
      (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<h1>Authentication navigation fixture</h1>',
        }),
    );
  }
}

async function savedDevice(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('permahub-device-identity-v1', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<{ publicKey: string; extractable: boolean; deviceId: string }>((resolve, reject) => {
        const request = db.transaction('identities').objectStore('identities').get('http://127.0.0.1:18787|local');
        request.onsuccess = () =>
          resolve({
            publicKey: request.result.key.public_key,
            extractable: request.result.key.privateKey.extractable,
            deviceId: request.result.pending.device_id,
          });
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
}

interface IdentityFailure {
  status: 403 | 503;
  code: string;
  message: string;
}

async function browserBinding(page: Page) {
  // Return only public binding/key metadata; never expose the private CryptoKey or polling token.
  return page.evaluate(async (storageId) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('permahub-device-identity-v1', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction('identities').objectStore('identities').get(storageId);
        request.onsuccess = () => {
          const saved = request.result;
          resolve(
            saved
              ? {
                  publicKey: saved.key.public_key,
                  isCryptoKey: saved.key.privateKey instanceof CryptoKey,
                  type: saved.key.privateKey.type,
                  algorithm: saved.key.privateKey.algorithm.name,
                  extractable: saved.key.privateKey.extractable,
                  assignment: saved.assignment ?? null,
                  pendingDeviceId: saved.pending?.device_id ?? null,
                }
              : null,
          );
        };
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }, `${api}|local`);
}

async function browserAuthorizationFixture(
  page: Page,
  identityFailure: (attempt: number) => IdentityFailure | undefined = () => undefined,
) {
  const accountId = 'acct_linked_legacy_browser_fixture';
  const workspaceId = 'workspace_browser_restore_fixture';
  const stats = { starts: 0, polls: 0, identities: 0, workspaces: 0 };
  let publicKey = '';
  await page.route(`${api}/api/auth/device/start`, (route) => {
    const cors = {
      'Access-Control-Allow-Origin': 'http://127.0.0.1:14321',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Allow-Private-Network': 'true',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const request = route.request().postDataJSON();
    stats.starts++;
    publicKey = request.public_key;
    expect(request).toMatchObject({ client_type: 'browser', device_name: 'Permahub browser' });
    expect(publicKey).toMatch(/^[0-9a-f]{64}$/);
    expect(request).not.toHaveProperty('private_key');
    return route.fulfill({ status: 201, headers: cors, json: pending() });
  });
  await page.route(`${api}/api/auth/device/poll`, (route) => {
    stats.polls++;
    expect(route.request().postDataJSON().device_id).toBe(deviceId);
    return route.fulfill({
      json: {
        status: 'approved',
        account_id: accountId,
        key_id: `key_${publicKey}`,
        public_key: publicKey,
        environment: 'local',
      },
    });
  });
  // Authentication/API responses are fixtures; the browser must sign every v2 request itself.
  await page.route(`${api}/api/v2/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const input = request.postDataJSON();
    const expectedActions: Record<string, string> = {
      '/api/v2/identity/query': 'identity.query',
      '/api/v2/workspaces/query': 'workspaces.query',
      '/api/v2/projects/query': 'projects.query',
    };
    const envelope = await verifyV2Envelope(input, {
      method: request.method(),
      path,
      action: expectedActions[path] ?? input.action,
      environment: 'local',
    });
    expect(envelope).toMatchObject({ account_id: accountId, key_id: `key_${publicKey}`, public_key: publicKey });
    if (path === '/api/v2/identity/query') {
      stats.identities++;
      const failure = identityFailure(stats.identities);
      if (failure) {
        return route.fulfill({
          status: failure.status,
          json: { error: { code: failure.code, message: failure.message, retryable: failure.status === 503 } },
        });
      }
      return route.fulfill({
        json: {
          account: { id: accountId, status: 'active', auth_version: 2 },
          keys: [{ id: `key_${publicKey}`, public_key: publicKey, role: 'owner', status: 'active' }],
        },
      });
    }
    if (path === '/api/v2/access/query') {
      return route.fulfill({
        json: {
          scope: envelope.payload.scope,
          resource_id: envelope.payload.resource_id,
          role: 'owner',
          inherited_from: null,
          version: 1,
          members: [],
          invitations: [],
          pending_promotions: [],
        },
      });
    }
    if (path === '/api/v2/workspaces/query') stats.workspaces++;
    return route.fulfill({
      json: {
        items:
          path === '/api/v2/workspaces/query'
            ? [
                {
                  id: workspaceId,
                  account_id: accountId,
                  name: 'Restored browser workspace',
                  status: 'active',
                  version: 1,
                },
              ]
            : [],
        next_cursor: null,
        observed_at: Math.floor(Date.now() / 1000),
      },
    });
  });
  await interceptNavigation(page);
  // Run the actual browser key generation and IndexedDB persistence before the mocked OAuth navigation.
  await page.goto('/login');
  await expect(page).toHaveURL(`${api}${loginPath}`);
  expect(stats.starts).toBe(1);
  expect(publicKey).toMatch(/^[0-9a-f]{64}$/);
  return {
    publicKey,
    accountId,
    keyId: `key_${publicKey}`,
    stats,
    expectedBinding: {
      publicKey,
      isCryptoKey: true,
      type: 'private',
      algorithm: 'Ed25519',
      extractable: false,
      assignment: { account_id: accountId, key_id: `key_${publicKey}`, environment: 'local' },
      pendingDeviceId: null,
    },
  };
}

test('approved browser authorization restores the assigned account and protected key after reload', async ({
  page,
}) => {
  const fixture = await browserAuthorizationFixture(page);
  await page.goto('/overview?account_auth=complete');
  await expect(page.locator('#account-state')).toContainText(`Connected ${fixture.accountId}`);
  await expect(page.locator('#account-login-status')).toContainText('Signed in. This browser is authorized');
  await expect(page.locator('#account-id')).toHaveValue(fixture.accountId);
  await expect(page.locator('#account-key-id')).toHaveValue(fixture.keyId);
  await expect(page.locator('#signing-context')).toHaveText('Account connected');
  expect(await browserBinding(page)).toEqual(fixture.expectedBinding);
  expect(fixture.stats.polls).toBe(1);
  expect(fixture.stats.identities).toBe(1);
  expect(fixture.stats.workspaces).toBeGreaterThan(0);

  const workspacesBeforeReload = fixture.stats.workspaces;
  await page.reload();
  await expect(page.locator('#account-login-status')).toHaveText(
    'Signed in with this browser’s authorized device key.',
  );
  await expect(page.locator('#account-state')).toContainText(`Connected ${fixture.accountId}`);
  await expect(page.locator('#account-key-id')).toHaveValue(fixture.keyId);
  await expect(page.locator('#signing-context')).toHaveText('Account connected');
  expect(await browserBinding(page)).toEqual(fixture.expectedBinding);
  expect(fixture.stats.starts).toBe(1);
  expect(fixture.stats.polls).toBe(1);
  expect(fixture.stats.identities).toBe(2);
  expect(fixture.stats.workspaces).toBeGreaterThan(workspacesBeforeReload);
});

test('temporary identity failure preserves the approved browser assignment and reconnects after reload', async ({
  page,
}) => {
  const message = 'Identity service is temporarily unavailable. Please retry.';
  const fixture = await browserAuthorizationFixture(page, (attempt) =>
    attempt === 1 ? { status: 503, code: 'DEPENDENCY_UNAVAILABLE', message } : undefined,
  );
  await page.goto('/overview?account_auth=complete');
  const account = page.locator('#account-dialog');
  await expect(account).toBeVisible();
  await expect(account.locator('#account-login-status')).toBeVisible();
  await expect(account.locator('#account-login-status')).toContainText(message);
  await expect(page.locator('#connected-workspace')).toBeHidden();
  await expect(page.locator('#signing-context')).not.toHaveText('Account connected');
  await expect.poll(() => browserBinding(page)).toEqual(fixture.expectedBinding);
  expect(fixture.stats.workspaces).toBe(0);

  await page.reload();
  await expect(page.locator('#account-login-status')).toHaveText(
    'Signed in with this browser’s authorized device key.',
  );
  await expect(page.locator('#account-state')).toContainText(`Connected ${fixture.accountId}`);
  await expect(page.locator('#account-key-id')).toHaveValue(fixture.keyId);
  await expect(page.locator('#signing-context')).toHaveText('Account connected');
  expect(await browserBinding(page)).toEqual(fixture.expectedBinding);
  expect(fixture.stats.starts).toBe(1);
  expect(fixture.stats.polls).toBe(1);
  expect(fixture.stats.identities).toBe(2);
  expect(fixture.stats.workspaces).toBeGreaterThan(0);
});

test('temporary browser identity failure permits a keyboard connection retry without reenrollment', async ({
  page,
}) => {
  const message = 'Identity service is temporarily unavailable. Retry this connection.';
  const fixture = await browserAuthorizationFixture(page, (attempt) =>
    attempt === 1 ? { status: 503, code: 'DEPENDENCY_UNAVAILABLE', message } : undefined,
  );
  await page.goto('/overview?account_auth=complete');
  const account = page.locator('#account-dialog');
  await expect(account).toBeVisible();
  await expect(account.locator('#account-login-status')).toContainText(message);
  await expect.poll(() => browserBinding(page)).toEqual(fixture.expectedBinding);
  const retry = account.locator('#account-connect-retry');
  await expect(retry).toBeVisible();
  await expect(retry).toHaveText('Retry connection');
  await expect(retry).toBeEnabled();
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#account-login-status')).toHaveText(
    'Signed in with this browser’s authorized device key.',
  );
  await expect(page.locator('#account-state')).toContainText(`Connected ${fixture.accountId}`);
  await expect(page.locator('#signing-context')).toHaveText('Account connected');
  await expect(retry).toBeHidden();
  expect(await browserBinding(page)).toEqual(fixture.expectedBinding);
  expect(fixture.stats.starts).toBe(1);
  expect(fixture.stats.polls).toBe(1);
  expect(fixture.stats.identities).toBe(2);
  expect(fixture.stats.workspaces).toBeGreaterThan(0);
});

for (const failure of [
  { name: 'revoked', code: 'KEY_REVOKED', message: 'This browser device key has been revoked.' },
  { name: 'forbidden', code: 'FORBIDDEN', message: 'This browser identity cannot access the account.' },
]) {
  test(`${failure.name} browser identity stays disconnected and shows the authorization failure`, async ({ page }) => {
    const fixture = await browserAuthorizationFixture(page, () => ({ status: 403, ...failure }));
    await page.goto('/overview?account_auth=complete');
    const account = page.locator('#account-dialog');
    await expect(account).toBeVisible();
    await expect(account.locator('#account-login-status')).toBeVisible();
    await expect(account.locator('#account-login-status')).toContainText(failure.message);
    await expect(page.locator('#connected-workspace')).toBeHidden();
    await expect(page.locator('#account-state')).not.toContainText('Connected ');
    await expect(page.locator('#signing-context')).not.toHaveText('Account connected');
    expect(fixture.stats.starts).toBe(1);
    expect(fixture.stats.polls).toBe(1);
    expect(fixture.stats.identities).toBe(1);
    expect(fixture.stats.workspaces).toBe(0);
  });
}

test('WorkOS initiate login creates a persistent device and starts OAuth automatically', async ({ page }) => {
  const requests: Record<string, unknown>[] = [];
  await page.route(`${api}/api/auth/device/start`, (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: pending() });
  });
  await page.route(`${api}/api/auth/device/poll`, (route) =>
    route.fulfill({ json: { status: 'pending', interval: 5 } }),
  );
  await interceptNavigation(page);

  await page.goto('/login');
  await expect(page).toHaveURL(`${api}${loginPath}`);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ client_type: 'browser', device_name: 'Permahub browser' });
  expect(requests[0]!.public_key).toMatch(/^[0-9a-f]{64}$/);
  expect(requests[0]).not.toHaveProperty('private_key');

  await page.goto('/overview');
  expect(await savedDevice(page)).toEqual({
    publicKey: requests[0]!.public_key,
    extractable: false,
    deviceId,
  });
  // Reopening the entry must resume the same unexpired authorization.
  await page.goto('/login/');
  await expect(page).toHaveURL(`${api}${loginPath}`);
  expect(requests).toHaveLength(1);
  // Once it expires the browser needs a fresh request signed by the same key.
  await page.clock.setFixedTime(new Date(Date.now() + 601_000));
  await page.goto('/login/');
  await expect(page).toHaveURL(`${api}${loginPath}`);
  expect(requests).toHaveLength(2);
  expect(requests[1]!.public_key).toBe(requests[0]!.public_key);
});

test('regular dashboard sign-in keeps the device review entry', async ({ page }) => {
  let starts = 0;
  await page.route(`${api}/api/auth/device/start`, (route) => {
    starts++;
    return route.fulfill({ status: 201, json: pending() });
  });
  await interceptNavigation(page);
  await page.goto('/overview');
  await page.locator('.sidebar [data-account-open]').click();
  const signIn = page.getByRole('button', { name: 'Sign in with Google, GitHub or email', exact: true });
  await expect(signIn).toBeVisible();
  expect(starts).toBe(0);
  await signIn.click();
  await expect(page).toHaveURL(`${api}${verificationPath}`);
  expect(starts).toBe(1);
});

test('identity-options sign-in exposes errors in the account dialog and permits a keyboard retry', async ({ page }) => {
  let starts = 0;
  await page.route(`${api}/api/auth/device/start`, (route) => {
    starts++;
    return starts === 1
      ? route.fulfill({ status: 503, json: { error: { message: 'Account sign-in is temporarily unavailable.' } } })
      : route.fulfill({ status: 201, json: pending() });
  });
  await interceptNavigation(page);
  await page.goto('/overview');
  await page.locator('#identity-open').click();
  const identity = page.locator('#identity-dialog');
  await expect(identity).toBeVisible();
  await identity.getByRole('button', { name: 'Sign in with Google, GitHub or email', exact: true }).click();
  await expect(identity).not.toBeVisible();
  const account = page.locator('#account-dialog');
  await expect(account).toBeVisible();
  const status = account.locator('#account-login-status');
  await expect(status).toBeVisible();
  await expect(status).toHaveText('Account sign-in is temporarily unavailable.');
  const signIn = account.getByRole('button', { name: 'Sign in with Google, GitHub or email', exact: true });
  await expect(signIn).toBeEnabled();
  await signIn.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${api}${verificationPath}`);
  expect(starts).toBe(2);
});

test('initiate login keeps keyboard retry available with an authorized browser device', async ({ page }) => {
  await page.goto('/');
  const publicKey = await page.evaluate(async (storageId) => {
    const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair;
    const publicKey = Array.from(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('permahub-device-identity-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('identities');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction('identities', 'readwrite');
        transaction.objectStore('identities').put(
          {
            key: { kind: 'device', public_key: publicKey, privateKey: pair.privateKey },
            assignment: { account_id: 'acct_saved_login_fixture', key_id: `key_${publicKey}`, environment: 'local' },
          },
          storageId,
        );
        transaction.oncomplete = () => resolve();
        transaction.onerror = transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      db.close();
    }
    return publicKey;
  }, `${api}|local`);
  const requests: Record<string, unknown>[] = [];
  await page.route(`${api}/api/auth/device/start`, (route) => {
    requests.push(route.request().postDataJSON());
    return requests.length === 1
      ? route.fulfill({ status: 503, json: { error: { message: 'Account sign-in is temporarily unavailable.' } } })
      : route.fulfill({ status: 201, json: pending() });
  });
  await interceptNavigation(page);
  await page.goto('/login');
  const account = page.locator('#account-dialog');
  await expect(account).toBeVisible();
  await expect(account.locator('#account-login-status')).toHaveText('Account sign-in is temporarily unavailable.');
  const signIn = account.getByRole('button', { name: 'Sign in with Google, GitHub or email', exact: true });
  await expect(signIn).toBeVisible();
  await expect(signIn).toBeEnabled();
  await signIn.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${api}${loginPath}`);
  expect(requests).toHaveLength(2);
  expect(requests.every((request) => request.public_key === publicKey)).toBe(true);
});

test('initiate login shows API failure and permits a keyboard retry on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  let starts = 0;
  await page.route(`${api}/api/auth/device/start`, (route) => {
    starts++;
    return starts === 1
      ? route.fulfill({ status: 503, json: { error: { message: 'Account sign-in is temporarily unavailable.' } } })
      : route.fulfill({ status: 201, json: pending() });
  });
  await interceptNavigation(page);
  await page.goto('/login');
  await expect(page.locator('#account-dialog')).toBeVisible();
  await expect(page.locator('#account-login-status')).toHaveText('Account sign-in is temporarily unavailable.');
  const signIn = page.getByRole('button', { name: 'Sign in with Google, GitHub or email', exact: true });
  await expect(signIn).toBeEnabled();
  await signIn.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${api}${loginPath}`);
  expect(starts).toBe(2);
});

test('offline device poll retries the saved request without reenrollment', async ({ page }) => {
  const fixture = await browserAuthorizationFixture(page);
  await page.route(`${api}/api/auth/device/poll`, (route) => route.abort('internetdisconnected'), { times: 1 });
  await page.goto('/overview?account_auth=complete');
  await expect(page.locator('#account-login-status')).toContainText('Check your network');
  await page.locator('#account-connect-retry').press('Enter');
  await expect(page.locator('#account-state')).toContainText(`Connected ${fixture.accountId}`);
  expect(fixture.stats.starts).toBe(1);
  expect(fixture.stats.polls).toBe(1);
});

for (const [status, message] of [
  [401, 'credentials'],
  [403, 'declined'],
  [410, 'expired'],
  [502, 'server'],
] as const) {
  test(`device poll handles ${status} without reflecting response details`, async ({ page }) => {
    const fixture = await browserAuthorizationFixture(page);
    await page.route(`${api}/api/auth/device/poll`, (route) =>
      route.fulfill({ status, body: 'internal fixture details' }),
    );
    await page.goto('/overview?account_auth=complete');
    const output = page.locator('#account-login-status');
    await expect(output).toContainText(message);
    await expect(output).not.toContainText('internal fixture details');
    await expect(page.locator('#account-connect-retry')).toBeVisible({ visible: status === 502 });
    expect(fixture.stats.starts).toBe(1);
  });
}

test('device start timeout offers recovery without exposing a browser error', async ({ page }) => {
  await page.addInitScript(() => {
    const original = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) =>
      ms === 30_000 ? AbortSignal.abort(new DOMException('fixture timeout', 'TimeoutError')) : original(ms);
  });
  await page.route(`${api}/api/auth/device/start`, (route) => route.abort());
  await page.goto('/login');
  await expect(page.locator('#account-login-status')).toContainText('Sign-in timed out');
  await expect(page.locator('#account-login-actions button')).toBeEnabled();
});

test('stopping a pending poll keeps the cancellation message and clears the pending request', async ({ page }) => {
  const fixture = await browserAuthorizationFixture(page);
  await page.route(`${api}/api/auth/device/poll`, (route) => route.fulfill({ json: { status: 'pending' } }));
  await page.goto('/overview?account_auth=complete');
  const status = page.locator('#account-login-status');
  await expect(status).toContainText('Waiting for account authorization');
  await page.locator('.sidebar [data-account-open]').click();
  await page.locator('#account-login-cancel').click();
  await expect(status).toContainText('Stopped waiting');
  await expect.poll(() => browserBinding(page)).toMatchObject({ pendingDeviceId: null });
  expect(fixture.stats.starts).toBe(1);
});
