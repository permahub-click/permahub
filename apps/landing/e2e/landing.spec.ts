import { expect, test } from '@playwright/test';

test('new landing interactions, real destinations and shared appearance', async ({ page }) => {
 const errors: string[] = [];
 page.on('pageerror', error => errors.push(error.message));
 await page.goto('/');
 await expect(page.locator('h1')).toContainText('CODE WITHOUT');
 await expect(page.getByRole('link', { name: 'Launch Workspace' })).toHaveAttribute('href', /\/overview$/);
 await page.locator('[data-stage-tab="site"]').click();
 await expect(page.locator('#stage-terminal')).toContainText('sites deploy');
 await page.locator('[data-stage-tab="site"]').focus();
 await page.keyboard.press('ArrowRight');
 await expect(page.locator('[data-stage-tab="sandbox"]')).toBeFocused();
 await expect(page.locator('#stage-status')).toContainText('AKASH');
 await page.locator('[data-stack-btn="appforge"]').click();
 await expect(page.locator('#stack-title')).toContainText('Immutable release');
 for (const width of [320, 768, 1440]) {
  await page.setViewportSize({ width, height: 900 });
  for (let i = 0; i < 2; i++) {
   await page.getByRole('button', { name: 'Toggle light and dark theme' }).click();
   const overflow = await page.evaluate(() => [...document.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > innerWidth + 1).map(el => ({ tag: el.tagName, cls: el.className, width: el.getBoundingClientRect().width })));
   expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), JSON.stringify({ width, overflow })).toBe(true);
   await page.evaluate(() => scrollTo(0, 0));
   await page.screenshot({ path: `/tmp/permahub-landing-${width}-${i}.png`, fullPage: true });
   const image = page.locator('.brand-image');
   expect(await image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  }
 }
 await page.getByRole('button', { name: 'Toggle light and dark theme' }).click();
 const mode = await page.locator('html').getAttribute('data-theme');
 await page.reload();
 await expect(page.locator('html')).toHaveAttribute('data-theme', mode!);
 await page.goto('/docs/');
 await expect(page.locator('html')).toHaveAttribute('data-theme', mode!);
 expect(errors).toEqual([]);
});
