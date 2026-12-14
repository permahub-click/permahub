import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const api = 'http://127.0.0.1:18787';
const web = 'http://127.0.0.1:14321';
export default defineConfig({
  testDir: './e2e',
  testIgnore: 'dashboard-fixtures.spec.ts',
  outputDir: process.env.PERMAHUB_E2E_RESULTS || '/tmp/opencode/permahub-web-e2e-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: 'list',
  use: { baseURL: web, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command:
        'bunx wrangler d1 migrations apply permahub-local-control --local --config wrangler.local.jsonc --persist-to "$PERMAHUB_E2E_STATE" && bunx wrangler dev --config wrangler.local.jsonc --ip 127.0.0.1 --port 18787 --persist-to "$PERMAHUB_E2E_STATE"',
      cwd: `${root}/packages/worker`,
      url: `${api}/api/v1/bucket/ed25519:${'0'.repeat(64)}/repos`,
      timeout: 120_000,
      env: {
        CI: 'true',
        WRANGLER_SEND_METRICS: 'false',
        PERMAHUB_E2E_STATE: process.env.PERMAHUB_E2E_STATE || '/tmp/opencode/permahub-web-e2e-state',
      },
      reuseExistingServer: false,
    },
    {
      command: 'bunx astro dev --host 127.0.0.1 --port 14321',
      cwd: `${root}/apps/web`,
      url: `${web}/overview`,
      timeout: 60_000,
      env: {
        PUBLIC_PERMAHUB_API_URL: api,
        PUBLIC_PERMAHUB_ENV: 'local',
        PUBLIC_PERMAHUB_E2E: '1',
        ASTRO_TELEMETRY_DISABLED: '1',
      },
      reuseExistingServer: false,
    },
  ],
});
