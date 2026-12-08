import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  approveDevice,
  authConfig,
  authDatabase,
  AuthError,
  beginOAuth,
  csrfToken,
  finishOAuth,
  getDevice,
  nowSeconds,
  pollDevice,
  rateLimit,
  readEnrollmentSession,
  startDevice,
  translateAuthError,
  type AccountAuthEnv,
  type DeviceRow,
} from './service';
import { sha256 } from './protocol';

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · Permahub</title><style>body{margin:0;padding:24px;font:16px/1.6 system-ui,sans-serif;background:#101416;color:#f4f6f7}main{max-width:600px;margin:6vh auto}h1{font-size:28px;line-height:1.2}a{color:#9ce5cb}button,.button{display:inline-block;padding:12px 18px;border:1px solid #77bfa6;border-radius:6px;background:#b9f1dc;color:#101416;font:inherit;font-weight:650;text-decoration:none;cursor:pointer}button.secondary{background:transparent;color:#f4f6f7;border-color:#889296}code{overflow-wrap:anywhere;font-size:14px}dt{color:#b8c2c7}dd{margin:0 0 16px}form{display:flex;flex-wrap:wrap;gap:12px}a:focus-visible,button:focus-visible{outline:3px solid #fff;outline-offset:4px}.notice{padding:16px;border:1px solid #9b895e;border-radius:6px;background:#25231c}.code{font-size:26px;font-weight:700;letter-spacing:.12em}</style></head><body><main><p>Permahub</p><h1>${escape(title)}</h1>${body}</main></body></html>`;
}
function deviceSummary(row: DeviceRow): string {
  return `<dl><dt>Device</dt><dd>${escape(row.device_name)} (${row.client_type === 'cli' ? 'command line' : 'browser'})</dd><dt>Confirmation code</dt><dd class="code">${escape(row.user_code)}</dd><dt>Ed25519 public key</dt><dd><code>${escape(row.public_key.match(/.{1,8}/g)!.join(' '))}</code></dd></dl>`;
}
function cookieName(secure: boolean, purpose: 'oauth' | 'session') {
  return `${secure ? '__Host-' : ''}permahub_${purpose}`;
}
function cookieValue(header: string | undefined, name: string): string {
  const values = (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`));
  return values.length === 1 ? values[0]!.slice(name.length + 1) : '';
}
function cookie(name: string, value: string, secure: boolean, seconds: number): string {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
}
export function createAccountAuthRouter(transport: typeof fetch = fetch) {
  const router = new Hono<{ Bindings: AccountAuthEnv }>();
  router.use(
    '*',
    bodyLimit({
      maxSize: 10_000,
      onError: (c) =>
        c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Account authorization request is too large.' } }, 413),
    }),
  );
  router.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    // Preserve Origin on same-origin consent POSTs while withholding referrers from WorkOS.
    c.header('Referrer-Policy', 'same-origin');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    const origin = c.req.header('Origin');
    if (origin) {
      const config = authConfig(c.env);
      if (origin !== config.webOrigin && origin !== config.apiOrigin)
        throw new AuthError(403, 'ORIGIN_FORBIDDEN', 'This origin cannot authorize Permahub devices.');
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Access-Control-Allow-Credentials', 'true');
      c.header('Vary', 'Origin');
    }
    if (c.req.method === 'OPTIONS') {
      c.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type,X-CSRF-Token');
      return c.body(null, 204);
    }
    await next();
    if (!origin) {
      c.res.headers.delete('Access-Control-Allow-Origin');
      c.res.headers.delete('Access-Control-Allow-Credentials');
    }
  });
  router.onError((error, c) => {
    const translated =
      error instanceof SyntaxError
        ? new AuthError(400, 'INVALID_ARGUMENT', 'Malformed account authorization request.')
        : translateAuthError(error);
    if (c.req.header('Accept')?.includes('text/html'))
      return c.html(
        page(
          'Authorization could not finish',
          `<p role="alert">${escape(translated.message)}</p><p>Return to the browser or terminal where you started and try again.</p>`,
        ),
        translated.status as 400,
      );
    return c.json(
      {
        error: {
          code: translated.code,
          message: translated.message,
          retryable: translated.status === 429 || translated.status >= 500,
        },
      },
      translated.status as 400,
    );
  });
  router.get('/config', (c) => {
    try {
      const config = authConfig(c.env);
      return c.json({
        configured: true,
        methods: ['google', 'github', 'email_password'],
        environment: config.environment,
      });
    } catch {
      return c.json({ configured: false, methods: [] });
    }
  });
  router.post('/device/start', async (c) => {
    if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json'))
      throw new AuthError(415, 'JSON_REQUIRED', 'Use application/json for device requests.');
    const config = authConfig(c.env),
      ip = c.req.header('CF-Connecting-IP');
    if (ip) await rateLimit(authDatabase(c.env), `ip:${await sha256(`${config.apiKey}\n${ip}`)}`, 30);
    return c.json(await startDevice(c.env, await c.req.json()), 201);
  });
  router.post('/device/poll', async (c) => {
    if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json'))
      throw new AuthError(415, 'JSON_REQUIRED', 'Use application/json for device requests.');
    return c.json(await pollDevice(c.env, await c.req.json()));
  });
  router.get('/login', async (c) => {
    const config = authConfig(c.env),
      url = new URL(c.req.url);
    if (
      url.searchParams.getAll('device_id').length !== 1 ||
      [...url.searchParams.keys()].some((k) => k !== 'device_id')
    )
      throw new AuthError(400, 'INVALID_ARGUMENT', 'Select a pending device authorization.');
    const started = await beginOAuth(c.env, url.searchParams.get('device_id')!);
    c.header('Set-Cookie', cookie(cookieName(config.secure, 'oauth'), started.browser, config.secure, 600));
    return c.redirect(started.url, 303);
  });
  router.get('/callback', async (c) => {
    const config = authConfig(c.env),
      url = new URL(c.req.url);
    if (url.searchParams.getAll('state').length !== 1 || url.searchParams.getAll('code').length !== 1)
      throw new AuthError(401, 'OAUTH_STATE_INVALID', 'The provider did not return a valid login. Start again.');
    const browser = cookieValue(c.req.header('Cookie'), cookieName(config.secure, 'oauth'));
    const completed = await finishOAuth(
      c.env,
      url.searchParams.get('state')!,
      browser,
      url.searchParams.get('code')!,
      transport,
    );
    c.header('Set-Cookie', cookie(cookieName(config.secure, 'oauth'), '', config.secure, 0), { append: true });
    c.header('Set-Cookie', cookie(cookieName(config.secure, 'session'), completed.session, config.secure, 600), {
      append: true,
    });
    return c.redirect(`/api/auth/device/${completed.deviceId}`, 303);
  });
  router.get('/device/:id', async (c) => {
    const config = authConfig(c.env),
      db = authDatabase(c.env),
      device = await getDevice(db, c.req.param('id'));
    if (device.status === 'approved')
      return c.html(
        page(
          'Device authorized',
          `<p>You can return to your ${device.client_type === 'cli' ? 'terminal' : 'dashboard'}.</p>${device.client_type === 'browser' ? `<p><a class="button" href="${escape(config.webOrigin)}/overview?account_auth=complete">Continue to dashboard</a></p>` : '<p>This tab can now be closed.</p>'}`,
        ),
      );
    if (device.status === 'denied')
      return c.html(page('Device declined', '<p>No key was linked. Return to your device to start again.</p>'));
    let session;
    const raw = cookieValue(c.req.header('Cookie'), cookieName(config.secure, 'session'));
    try {
      session = await readEnrollmentSession(db, raw);
    } catch {
      /* A fresh sign-in is required for each pending key. */
    }
    if (!session || session.device_id !== device.id)
      return c.html(
        page(
          'Authorize a local device',
          `${deviceSummary(device)}<p class="notice">Continue only if you started this request on your own device and the confirmation code matches. An authorized key can sign requests for your account.</p><p><a class="button" href="/api/auth/login?device_id=${device.id}">Sign in with WorkOS</a></p><p>Use Google, GitHub, or email and password through AuthKit.</p>`,
        ),
      );
    const csrf = await csrfToken(raw);
    return c.html(
      page(
        'Confirm device access',
        `<p>Signed in as <strong>${escape(session.email)}</strong>.</p>${deviceSummary(device)}<p class="notice">Compare this code with the one shown on your device. Approve only a key you generated locally. Permahub receives the public key; your private key stays on your device.</p><form method="post" action="/api/auth/device/decision"><input type="hidden" name="device_id" value="${device.id}"><input type="hidden" name="public_key" value="${device.public_key}"><input type="hidden" name="user_code" value="${device.user_code}"><input type="hidden" name="csrf_token" value="${csrf}"><button name="decision" value="approve" type="submit">Authorize this device</button><button class="secondary" name="decision" value="deny" type="submit">Decline</button></form>`,
      ),
    );
  });
  router.post('/device/decision', async (c) => {
    const config = authConfig(c.env),
      origin = c.req.header('Origin');
    if (origin !== config.apiOrigin && origin !== config.webOrigin)
      throw new AuthError(403, 'ORIGIN_FORBIDDEN', 'Device confirmation must come from the signed-in browser.');
    const session = cookieValue(c.req.header('Cookie'), cookieName(config.secure, 'session'));
    let input: unknown;
    if (c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) input = await c.req.json();
    else {
      const data = await c.req.formData();
      if ([...data.keys()].some((k) => data.getAll(k).length !== 1))
        throw new AuthError(400, 'INVALID_ARGUMENT', 'Duplicated device confirmation fields.');
      input = Object.fromEntries(data);
    }
    const result = await approveDevice(c.env, session, input);
    if (c.req.header('Accept')?.includes('application/json')) return c.json(result);
    if (result.status === 'approved' && result.client_type === 'browser')
      return c.redirect(`${config.webOrigin}/overview?account_auth=complete`, 303);
    return c.html(
      page(
        result.status === 'approved' ? 'Device authorized' : 'Device declined',
        '<p>Return to your terminal. This tab can now be closed.</p>',
      ),
    );
  });
  router.get('/session', async (c) => {
    const config = authConfig(c.env),
      sessionToken = cookieValue(c.req.header('Cookie'), cookieName(config.secure, 'session'));
    const session = await readEnrollmentSession(authDatabase(c.env), sessionToken);
    return c.json({
      email: session.email,
      device_id: session.device_id,
      expires_at: session.expires_at,
      csrf_token: await csrfToken(sessionToken),
    });
  });
  router.post('/logout', async (c) => {
    const config = authConfig(c.env),
      origin = c.req.header('Origin');
    if (origin !== config.apiOrigin && origin !== config.webOrigin)
      throw new AuthError(403, 'ORIGIN_FORBIDDEN', 'Sign out from the signed-in browser.');
    const raw = cookieValue(c.req.header('Cookie'), cookieName(config.secure, 'session'));
    const value = (await c.req.json()) as { csrf_token?: unknown };
    if (!value || value.csrf_token !== (await csrfToken(raw)))
      throw new AuthError(403, 'CSRF_INVALID', 'Sign-out confirmation is invalid.');
    await readEnrollmentSession(authDatabase(c.env), raw);
    await authDatabase(c.env)
      .prepare('UPDATE account_auth_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL')
      .bind(nowSeconds(), await sha256(raw))
      .run();
    c.header('Set-Cookie', cookie(cookieName(config.secure, 'session'), '', config.secure, 0));
    return c.json({ status: 'signed_out' });
  });
  return router;
}
export const accountAuthRouter = createAccountAuthRouter();
export type { AccountAuthEnv } from './service';
export { deviceStartMessage, devicePollMessage } from './protocol';
