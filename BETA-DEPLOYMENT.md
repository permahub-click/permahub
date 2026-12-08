# Permahub public test beta

Deployed on 2026-12-05 as a separate Cloudflare environment. Existing production routes and storage were not changed.

## Public entrypoints

- Landing: https://permahub-beta.hackonteam.workers.dev
- Dashboard: https://permahub-dashboard-beta.hackonteam.workers.dev
- API: https://permahub-api-beta.hackonteam.workers.dev

The API accepts signed v2 commands with environment `sandbox`. This selects the control-plane signature environment; it does not provision an external sandbox provider.

## Resources

- API config: `packages/worker/wrangler.beta.jsonc`
- Dashboard config: `apps/web/wrangler.beta.jsonc`
- Landing config: `apps/landing/wrangler.beta.jsonc`
- Dedicated KV namespace: `PERMAHUB_BETA_KV`, bound as `PERMAHUB_KV`
- Dedicated D1 database: `permahub-beta-control`, bound as `CONTROL_DB`
- Durable Objects belong to the new API Worker, not the existing production Worker.
- No production routes, custom domains, cron triggers, provider secrets, funding, or chain transactions were added.

## Account-auth rollout

For the current account-auth rollout, follow [the Cloudflare/AuthKit deployment guide](CLOUDFLARE-AUTH-DEPLOYMENT.md) first. It covers WorkOS credentials and callback setup, Worker vars/secrets, D1 backup/migrations, maintenance cron, frontend build variables and post-deploy checks. The history below records the earlier beta deployment; it does not establish that WorkOS login is already configured on the live beta.

## Deploy the workspace UI update (2026-12-07)

This release updates the dashboard and shared landing page. It fixes Advanced project selection, field-level slug validation, and AppForge draft hydration. It uses the existing public v2 API and requires no API Worker deployment or D1 migration. Keep unrelated storage-accounting and renewal changes out of this frontend rollout.

Use a clean checkout of the release branch. The commands below run from its repository root with Bun 1.4.2 and Node 24. First install dependencies and authenticate Wrangler with the Cloudflare account that owns the existing beta Workers:

```sh
bun install --frozen-lockfile
./packages/worker/node_modules/.bin/wrangler login
./packages/worker/node_modules/.bin/wrangler whoami
```

An existing Wrangler login or `CLOUDFLARE_API_TOKEN` supplied through your environment can be used instead of interactive login. Do not put tokens into source files or commit them.

Build both frontends with the beta URLs, then deploy their explicit beta configurations:

```sh
export PUBLIC_PERMAHUB_API_URL=https://permahub-api-beta.hackonteam.workers.dev
export PUBLIC_PERMAHUB_ENV=sandbox
export PUBLIC_PERMAHUB_DASHBOARD_URL=https://permahub-dashboard-beta.hackonteam.workers.dev
export PUBLIC_PERMAHUB_SITE_URL=https://permahub-beta.hackonteam.workers.dev

bun run build
bun run build:landing

./packages/worker/node_modules/.bin/wrangler deploy --config apps/web/wrangler.beta.jsonc
./packages/worker/node_modules/.bin/wrangler deploy --config apps/landing/wrangler.beta.jsonc
```

Open the dashboard at `/overview`, refresh the browser, and reconnect your signing identity (the key is held only in page memory). Check that creating a second project through Advanced selects the new project, an invalid slug identifies its field, and two AppForge saves advance the draft version from 0 to 1 to 2. Reload, reconnect, and confirm the saved metadata and references remain present. On the landing page, verify that workspace and documentation links use the beta URLs.

GitHub pushes run validation through `.github/workflows/validate.yml`; there is no automatic Cloudflare deployment configured in that workflow. A push or merge alone does not publish these assets. The commands above target the beta `workers.dev` URLs; production custom domains require their own deployment configuration.

## Full stack redeploy

Run from the repository root after reviewing the change. These commands change the live beta, not production. Do not use the default Worker deploy script for beta.

```sh
export PUBLIC_PERMAHUB_API_URL=https://permahub-api-beta.hackonteam.workers.dev
export PUBLIC_PERMAHUB_ENV=sandbox
export PUBLIC_PERMAHUB_DASHBOARD_URL=https://permahub-dashboard-beta.hackonteam.workers.dev
export PUBLIC_PERMAHUB_SITE_URL=https://permahub-beta.hackonteam.workers.dev

bun run build
bun run build:landing

./packages/worker/node_modules/.bin/wrangler d1 migrations list CONTROL_DB --remote --config packages/worker/wrangler.beta.jsonc
# Review pending migrations and back up existing beta data before schema changes.
./packages/worker/node_modules/.bin/wrangler d1 migrations apply CONTROL_DB --remote --config packages/worker/wrangler.beta.jsonc

./packages/worker/node_modules/.bin/wrangler deploy --config packages/worker/wrangler.beta.jsonc
./packages/worker/node_modules/.bin/wrangler deploy --config apps/web/wrangler.beta.jsonc
./packages/worker/node_modules/.bin/wrangler deploy --config apps/landing/wrangler.beta.jsonc
```

Frontend variables are embedded at build time. Always rebuild with the beta variables before deploying frontend assets; otherwise the dashboard defaults to the production API. Landing production defaults are preserved when these variables are absent.

CLI callers must set `PERMAHUB_API_URL` to the beta API origin and pass `--environment sandbox` for signed v2 operations. The CLI's default API origin is production.

## Verified after deployment

- All committed D1 migrations applied; Wrangler subsequently reported no pending migrations.
- API root returned the Permahub service JSON.
- Dashboard root and all eight product/navigation pages returned successful HTTP responses.
- Landing root and docs returned successful HTTP responses and linked to the beta dashboard.
- Served frontend JavaScript used the beta API, not the production API.
- A randomly generated, in-memory test identity successfully claimed an account, read its workspace, created a project, replayed the same project intent idempotently, and queried usage over the public API.
- A signed request for the wrong environment was rejected.
- Landing typecheck, frontend builds, asset size validation, and `git diff --check` passed.

The smoke check left a clearly named `Beta deployment smoke test` workspace and `beta-deployment-smoke` project in the new beta database. Its ephemeral signing key was not saved or sent to the server. No existing operator key directory was accessed.

These were deployment HTTP/signature checks, not browser end-to-end or live provider acceptance tests. The full test suite was not rerun during deployment.

## External capabilities

Deploying these Workers publishes the existing code; it does not configure the independent publisher, builder, registry, or Akash lifecycle executor. CLI native Site publication still has its existing activation guard. Features requiring unconfigured trusted ports keep their existing unavailable responses. No fail-closed guard was removed for beta.

## Operations

```sh
./packages/worker/node_modules/.bin/wrangler tail --config packages/worker/wrangler.beta.jsonc
```

Use non-sensitive test projects only. Do not upload important projects, secrets, private data, or irreplaceable content. Beta records may be reset, and a reset or route expiry does not imply deletion of any externally published content. Review logs before sharing; never publish keys, passphrases, or tokens.
