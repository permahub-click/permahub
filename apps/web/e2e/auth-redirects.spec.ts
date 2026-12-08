import { test, expect, type Page } from '@playwright/test';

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
  for (const path of [loginPath, verificationPath]) {
    await page.route(`${api}${path}`, (route) =>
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
  // Opening the static entry with a trailing slash reuses the protected key.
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
