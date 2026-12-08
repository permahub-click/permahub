import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createAccountAuthRouter, type AccountAuthEnv } from '../../../packages/worker/src/modules/account-auth';

const api = 'http://127.0.0.1:18787';
const deviceId = '11111111-2222-4333-8444-555555555555';
const consentUrl = `${api}/api/auth/device/${deviceId}`;
const decisionUrl = `${api}/api/auth/device/decision`;
const sessionToken = 'a'.repeat(64);
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

async function showConsent(page: Page) {
  const now = Math.floor(Date.now() / 1000);
  const device = {
    id: deviceId,
    public_key: 'b'.repeat(64),
    user_code: 'ABCD-EFGH',
    client_type: 'cli',
    device_name: 'Consent transport fixture',
    status: 'pending',
    expires_at: now + 600,
  };
  const enrollment = {
    device_id: deviceId,
    email: 'consent-fixture@example.com',
    token_hash: hash(sessionToken),
    revoked_at: null,
    expires_at: now + 600,
  };
  // Only the real consent GET is executed. This fixture cannot authorize devices or mutate D1.
  const database = {
    prepare(sql: string) {
      if (sql === 'SELECT * FROM account_auth_devices WHERE id=?') {
        return {
          bind(id: string) {
            expect(id).toBe(deviceId);
            return { first: async () => device };
          },
        };
      }
      if (sql === 'SELECT * FROM account_auth_sessions WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?') {
        return {
          bind(tokenHash: string, at: number) {
            expect(tokenHash).toBe(enrollment.token_hash);
            expect(at).toBeLessThan(enrollment.expires_at);
            return { first: async () => enrollment };
          },
        };
      }
      throw new Error(`Consent fixture permits only device/session SELECTs: ${sql}`);
    },
  };
  const runtime = {
    CONTROL_DB: { withSession: () => database },
    CONTROL_ENVIRONMENT: 'local',
    WORKOS_CLIENT_ID: 'client_consent_fixture',
    WORKOS_API_KEY: 'dummy_consent_fixture',
    WORKOS_REDIRECT_URI: `${api}/api/auth/callback`,
    AUTH_WEB_ORIGIN: 'http://127.0.0.1:14321',
  } as unknown as AccountAuthEnv;
  const router = createAccountAuthRouter(async () => {
    throw new Error('Provider calls are outside this fixture');
  });
  // The router is mounted at /api/auth by the Worker; preserve its actual HTML and every response header.
  const rendered = await router.request(
    `${api}/device/${deviceId}`,
    {
      headers: { Cookie: `permahub_session=${sessionToken}` },
    },
    runtime,
  );
  expect(rendered.status).toBe(200);
  const body = await rendered.text();
  const headers = Object.fromEntries(rendered.headers);
  await page.route(consentUrl, (route) => route.fulfill({ status: rendered.status, headers, body }));
  return (await page.goto(consentUrl))!;
}

test('native device consent preserves its same-origin Origin under the real auth response policy', async ({ page }) => {
  const response = await showConsent(page);
  await expect(page.getByRole('heading', { name: 'Confirm device access', exact: true })).toBeVisible();
  // The decision response is a transport fixture, not a successful enrollment or a database authorization check.
  await page.route(decisionUrl, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<h1>Consent POST transport fixture received</h1>',
    }),
  );
  const sent = page.waitForRequest((request) => request.url() === decisionUrl && request.method() === 'POST');
  await page.getByRole('button', { name: 'Authorize this device', exact: true }).click();
  const request = await sent;
  expect(await request.headerValue('origin')).toBe(api);
  expect(await request.headerValue('content-type')).toBe('application/x-www-form-urlencoded');
  expect(Object.fromEntries(new URLSearchParams(request.postData()!))).toEqual({
    device_id: deviceId,
    public_key: 'b'.repeat(64),
    user_code: 'ABCD-EFGH',
    csrf_token: hash(`permahub-enrollment-csrf-v1\n${sessionToken}`),
    decision: 'approve',
  });
  expect(response.headers()).toMatchObject({
    'cache-control': 'no-store',
    'referrer-policy': 'same-origin',
    'x-content-type-options': 'nosniff',
    'content-type': 'text/html; charset=UTF-8',
    'content-security-policy':
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  });
});

test('auth consent sends no Referer on a cross-origin browser navigation', async ({ page }) => {
  await showConsent(page);
  const outside = 'https://consent-transport-fixture.invalid/';
  await page.route(outside, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Navigation transport fixture</h1>' }),
  );
  // Add only a navigation probe; the document keeps the router's original headers and CSP.
  await page.evaluate((href) => {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = 'Cross-origin transport fixture';
    document.body.append(link);
  }, outside);
  const sent = page.waitForRequest(outside);
  await page.getByRole('link', { name: 'Cross-origin transport fixture', exact: true }).click();
  expect(await (await sent).headerValue('referer')).toBeNull();
});
