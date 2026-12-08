import { chromium, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const base = process.env.DOCS_PREVIEW_URL || 'http://127.0.0.1:14322';
const output = fileURLToPath(new URL('./docs-screens/', import.meta.url));
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const images = [];
async function shot(name, path, width, mode) {
  await page.setViewportSize({ width, height: width < 700 ? 844 : 1000 });
  await page.goto(base + path);
  await page.locator('#docs-theme').selectOption(mode);
  await expect(page.locator('.docs-product-grid > a')).toHaveCount(path === '/docs/' ? 4 : 0);
  await page.screenshot({ path: output + name + '.png', fullPage: true });
  images.push({ name, path, width, theme: mode, documentWidth: await page.evaluate(() => document.documentElement.scrollWidth) });
}
try {
  await shot('docs-desktop', '/docs/', 1440, 'light');
  await shot('quickstart-desktop', '/docs/quickstart/', 1440, 'light');
  await shot('docs-mobile', '/docs/', 390, 'light');
  await shot('quickstart-dark-320', '/docs/quickstart/', 320, 'dark');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(base + '/docs/');
  await page.locator('#docs-theme').selectOption('light');
  await page.locator('[data-open-search]').click();
  await page.locator('#docs-query').fill('NATIVE_ACTIVATION_UNAVAILABLE');
  await expect(page.locator('#docs-search-status')).toHaveText('2 pages found');
  await page.screenshot({ path: output + 'docs-search.png' });
  expect(errors).toEqual([]);
  writeFileSync(output + 'verification.json', JSON.stringify({ at: new Date().toISOString(), target: base, kind: 'Built application screenshots; browser E2E runs separately with bun run test:docs.', images, pageErrors: errors }, null, 2));
  console.log(JSON.stringify({ images: images.length + 1, pageErrors: errors.length, output }, null, 2));
} finally {
  await browser.close();
}
