import { defineConfig } from '@playwright/test';
import dashboardConfig from './playwright.config';

// These browser fixtures mock the auth API and need only the dashboard server.
export default defineConfig({
  ...dashboardConfig,
  testMatch: ['auth-redirects.spec.ts', 'auth-consent.spec.ts'],
  webServer: Array.isArray(dashboardConfig.webServer) ? dashboardConfig.webServer.slice(1) : undefined,
});
