import { defineConfig } from '@playwright/test';

// Build with PUBLIC_PERMAHUB_ENV=local and PUBLIC_PERMAHUB_API_URL=http://127.0.0.1:45832.
// The browser intercepts every API request. No Worker, D1 or provider is needed.
const baseURL = 'http://127.0.0.1:45831';
export default defineConfig({
  testDir: './e2e',
  testMatch: 'dashboard-fixtures.spec.ts',
  outputDir: `${process.env.HOME}/permahub-dashboard-fixture-results`,
  workers: 1,
  retries: 0,
  globalTimeout: 120_000,
  timeout: 15_000,
  reporter: 'list',
  use: { baseURL, browserName: 'chromium', serviceWorkers: 'block' },
  webServer: {
    command: 'bunx --no-install astro preview --host 127.0.0.1 --port 45831',
    url: `${baseURL}/overview/`,
    timeout: 20_000,
    reuseExistingServer: false,
  },
});
