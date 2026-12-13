# Account login and device authorization

Mount `accountAuthRouter` from this directory at `/api/auth` before the signed v2 routers and host/site routing. The root worker excludes both `/api/auth` and `/api/auth/*` from public wildcard CORS so the auth router validates every browser request and preflight. Configure `CONTROL_DB`, `CONTROL_ENVIRONMENT`, `WORKOS_CLIENT_ID`, the secret `WORKOS_API_KEY`, `WORKOS_REDIRECT_URI` (exact API origin plus `/api/auth/callback`), and `AUTH_WEB_ORIGIN` (dashboard origin without a path). HTTPS is required except HTTP loopback in the local environment. Apply migration 0017 before enabling routes.

Configure these bindings separately for each deployed Worker environment:

| Binding               | Value                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `CONTROL_DB`          | The environment's D1 database, with the account-auth migration applied.                                             |
| `CONTROL_ENVIRONMENT` | `local`, `sandbox`, or `production`; this is included in device signatures.                                         |
| `WORKOS_CLIENT_ID`    | The matching WorkOS application's public client ID.                                                                 |
| `WORKOS_API_KEY`      | A Worker secret for that WorkOS environment; use `wrangler secret put WORKOS_API_KEY` with the deployment's config. |
| `WORKOS_REDIRECT_URI` | An allowlisted WorkOS callback such as `https://api.permahub.click/api/auth/callback`, with no query or fragment.   |
| `AUTH_WEB_ORIGIN`     | The exact dashboard origin such as `https://dashboard.permahub.click`; local example: `http://localhost:4321`.      |

For local development, use private Wrangler dev bindings for the WorkOS credentials, set `WORKOS_REDIRECT_URI=http://127.0.0.1:8787/api/auth/callback`, and allowlist that same callback in WorkOS. Keep credentials out of tracked configuration. The `/api/auth/config` endpoint returns `{configured:false,methods:[]}` when a required binding is absent or invalid.

In the WorkOS dashboard, enable Google OAuth, GitHub OAuth, and Email + Password. AuthKit hosts the password, email verification, signup, and reset forms; Permahub never receives a password. No third social provider is assumed. Email Magic Auth can be enabled in AuthKit separately if desired; the protocol supports any hosted method that returns the same verified WorkOS user ID.

In the application's Redirects tab, set Redirect URI to `WORKOS_REDIRECT_URI`, Initiate login URI to `${AUTH_WEB_ORIGIN}/login`, and the default Sign-out URI to `${AUTH_WEB_ORIGIN}/`. The dashboard `/login` route creates and persists a local browser device request, then navigates directly to `/api/auth/login?device_id=…` to initiate hosted AuthKit; the callback still requires explicit device consent. The API `/login` route alone cannot be registered without a pending device ID. Sign-out URI is a post-logout landing page, not `POST /api/auth/logout`; it does not clear or revoke a browser signing key.

Official API references verified for this implementation:

- https://workos.com/docs/reference/authkit/authentication/get-authorization-url
- https://workos.com/docs/reference/authkit/authentication
- https://workos.com/docs/authkit/social-login
- https://workos.com/docs/authkit/email-password
- https://workos.com/docs/authkit/sessions

## Local device protocol

1. Generate Ed25519 locally. The private key never enters an HTTP payload. Sign `deviceStartMessage(environment, apiOrigin, fields)` from the adjacent protocol module; the origin must equal the configured API origin.
2. `POST /api/auth/device/start`, JSON `{public_key,client_nonce,timestamp,client_type,device_name,signature}`. The nonce is 64 lowercase hex characters, timestamp is Unix seconds within 120 seconds, client type is `browser` or `cli`, and device name is 1–80 characters without control characters. The signature is 128 lowercase hex characters. Response: `{device_id,polling_token,verification_uri,user_code,expires_at,interval:5}`. Keep the polling token locally; never put it in a URL or a log.
3. Open `verification_uri`. The API-owned page shows the exact local public-key fingerprint and confirmation code. After WorkOS signs the person in, a separate explicit consent form authorizes that key. OAuth uses S256 PKCE, a single-use random state, and a separate host-only HttpOnly SameSite=Lax cookie. The callback consumes state atomically before exchanging the code.
4. Poll `POST /api/auth/device/poll`, JSON `{device_id,polling_token,signature}`. Sign `devicePollMessage(environment,apiOrigin,device_id,polling_token)`. Pending response: `{status:'pending',interval:5}`. Approved response: `{status:'approved',account_id,key_id,public_key,environment}`. A valid approved result may be reread until the original ten-minute request expires, which permits reload recovery. Key revocation is rechecked on every approved poll. Pending polls more frequent than five seconds return `SLOW_DOWN`.
5. Browser consent redirects to `${AUTH_WEB_ORIGIN}/overview?account_auth=complete`. Resume the pending local request, then use the stable account/key IDs for signed v2 requests. CLI consent leaves a completion page and the terminal receives the same mapping.

All browser credentialed calls must use the exact configured dashboard origin or API origin derived from `WORKOS_REDIRECT_URI`, including scheme and port. Both origins receive `Access-Control-Allow-Credentials: true` and `Vary: Origin`; other origins (including `null`, subdomains, suffix matches and different ports) are rejected without CORS grants, including on `OPTIONS`. Auth requests without an Origin remain available to CLI clients and top-level OAuth navigation, without credentialed CORS headers. Public and signed v2 routes retain wildcard CORS without credentials. Cookie mutations require Origin and a session-bound CSRF token. `/config` reports configuration availability. `/session` exposes only enrollment-session email, expiry, device ID and a CSRF token. `/logout` ends this short enrollment session and requires its CSRF token. These enrollment sessions are limited to ten minutes and cannot authorize another device.

Auth responses use `Referrer-Policy: same-origin`: native consent form POSTs retain the API Origin required by the CSRF boundary, while navigation to WorkOS sends no Referer. Using `no-referrer` here makes Chromium send `Origin: null` for the form submission and blocks valid consent. Keep opaque/null origins rejected; change the response policy rather than weakening Origin validation.

## Identity and credential lifetime

The unique WorkOS user ID binds a person to a stable Permahub account. Email is normalized and recorded only after WorkOS verifies it, and is never used to merge accounts. A pre-existing local key can link its existing account only after possession proof and explicit WorkOS consent. If the key and WorkOS ID map to different existing accounts, the request fails; no account/key/profile changes commit. Revoked keys are not silently reactivated. WorkOS account IDs are immutable in D1, with a database trigger guarding the mapping.

Provider access tokens, refresh tokens, passwords, private keys, and raw error responses are neither stored nor returned. Account device keys are independently revocable API credentials: ending the ten-minute enrollment session, closing a tab, or signing out at WorkOS does **not** revoke a previously authorized device key. Use the existing key revocation API to remove device access. Server-side profile changes are refreshed at the next successful enrollment; no WorkOS webhook synchronization is included in this change.

The root Worker's scheduled handler calls `cleanupAccountAuth(db)` on the existing maintenance cron whenever `CONTROL_DB` is bound. The deployed Wrangler configuration must include a Cron Trigger, for example:

```jsonc
"triggers": { "crons": ["*/5 * * * *"] }
```

Without a configured trigger, exporting the scheduled handler alone does not schedule maintenance. Local maintenance can be invoked through Wrangler's scheduled-event test support. Cleanup deletes temporary OAuth states, enrollment sessions, device requests and rate-limit windows only after their expiry is more than 24 hours old, and clears completed transaction guards. It preserves enrollment audit events, accounts, profile mappings, device keys and product data. Cleanup failures are logged independently so the other scheduled consumers continue.

## CLI

`permahub login --environment local|sandbox|production` reuses the selected local key (`PERMAHUB_KEY_FILE`, default `key.json`) or creates a 0600 signing key in the private 0700 `~/.permahub` directory. It never overwrites an existing key or account binding. When `PERMAHUB_KEY_PASSPHRASE` is set, new keys use the existing encrypted format; otherwise the device seed relies on filesystem permissions. Existing encrypted keys still require their passphrase.

The CLI stores only a public account/key/API/environment binding, with 0600 permissions. Control-plane commands read it automatically. Bindings are scoped to the exact API origin, environment and public key. If Git finds more than one saved environment for an API/key, set `PERMAHUB_ENVIRONMENT` explicitly. If an explicit environment has no matching binding but the same API/key is bound in another environment, Git fails before sending a request instead of falling back to the environment-free legacy signer. The Rust helper's `git-auth` bridge accepts only managed repository discovery, bucket Git reads and alias Git writes; it cannot sign arbitrary paths or account-management actions.

Real WorkOS OAuth and social provider callbacks require operator credentials and dashboard configuration; the security suite uses a bounded mock of the documented WorkOS token endpoint plus real D1 transactions and Ed25519 signatures.

## Device start capacity

The initial local policy allows 120 proof-verified start attempts per fixed UTC minute across the shared D1 database. Each verified attempt consumes the global budget before the per-key check. Existing IP and key checks still apply. Admission checks the 1,000 active pending limit and inserts the device in one statement. A full window or pool returns HTTP 429 with `RATE_LIMITED`. Avoid polling the start endpoint. Resume a saved pending request where available.

Only pending devices with expiry strictly later than the admission timestamp occupy slots. Expired requests release capacity immediately even if diagnostic cleanup has not run. The scheduler reports `device_pending` capped at 1,000 and alerts at saturation. Review these initial thresholds against expected sign-in volume before release. The global limit can also delay legitimate users during bursts.
