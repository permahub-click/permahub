import { expect, test } from '@playwright/test';

const pages = ['quickstart', 'workspace', 'mvp-testing-vi', 'identity', 'bucket-git', 'static-sites', 'fullstack', 'appforge', 'builds', 'operations', 'recovery', 'legacy-names', 'troubleshooting', 'reference'];
const legacy = { quickstart: 'quickstart', dashboard: 'workspace', identity: 'identity', git: 'bucket-git', deploy: 'static-sites', fullstack: 'fullstack', appforge: 'appforge', builds: 'builds', usage: 'operations', recovery: 'recovery', flashns: 'legacy-names', limits: 'troubleshooting' };

test('every guide has a canonical URL, current navigation, working local links, and one title', async ({ page }) => {
  test.setTimeout(90_000);
  const ids = new Map<string, string[]>();
  const references: { pathname: string; hash: string }[] = [];
  for (const slug of ['', ...pages]) {
    await page.goto(slug ? `/docs/${slug}/` : '/docs/');
    await expect(page.locator('main h1')).toHaveCount(1);
    await expect(page.locator('.docs-sidebar a[aria-current="page"]')).toHaveCount(1);
    const path = slug ? `/docs/${slug}/` : '/docs/';
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`${path}$`));
    const broken = await page.locator('main a[href^="#"]').evaluateAll(links => links.map(link => (link as HTMLAnchorElement).hash).filter(hash => !document.getElementById(decodeURIComponent(hash.slice(1)))));
    expect(broken).toEqual([]);
    ids.set(path, await page.locator('[id]').evaluateAll(elements => elements.map(element => element.id)));
    references.push(...await page.locator('main a[href^="/docs/"]').evaluateAll(links => links.map(link => ({ pathname: (link as HTMLAnchorElement).pathname, hash: (link as HTMLAnchorElement).hash }))));
  }
  for (const link of references) {
    expect(ids.has(link.pathname), `Unknown docs page ${link.pathname}`).toBe(true);
    if (link.hash) expect(ids.get(link.pathname), `${link.pathname}${link.hash}`).toContain(decodeURIComponent(link.hash.slice(1)));
  }
  await page.goto('/docs/');
  await expect(page.locator('.docs-product-grid > a')).toHaveCount(4);
  const localLinks = await page.locator('a[href^="/docs/"]').evaluateAll(links => [...new Set(links.map(link => (link as HTMLAnchorElement).pathname))]);
  expect(localLinks.sort()).toEqual(['/docs/', ...pages.map(slug => `/docs/${slug}/`)].sort());
});

test('old section and title links redirect to the matching guide and Back remains usable', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/docs/');
  for (const [anchor, slug] of Object.entries(legacy)) {
    for (const suffix of ['', '-title']) {
      await page.goto(`/docs/#${anchor}${suffix}`);
      await expect(page).toHaveURL(new RegExp(`/docs/${slug}/$`));
    }
  }
  await page.goto('/docs/#start');
  await expect(page.locator('main h1')).toHaveText('Build with Permahub.');
  await page.locator('.docs-hero-actions a').first().click();
  await page.goBack();
  await expect(page.locator('main h1')).toHaveText('Build with Permahub.');
});

test('search finds body text, supports keyboard selection, no-results recovery, and focus return', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/docs/');
  const trigger = page.locator('[data-open-search]');
  await trigger.focus();
  await page.keyboard.press('Control+k');
  await expect(page.locator('#docs-query')).toBeFocused();
  await page.locator('#docs-query').fill('NATIVE_ACTIVATION_UNAVAILABLE');
  await expect(page.locator('#docs-search-status')).toHaveText('3 pages found');
  await expect(page.locator('#docs-search-results')).toContainText('NATIVE_ACTIVATION_UNAVAILABLE');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#docs-search-results a').first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/docs\/mvp-testing-vi\/$/);
  await page.locator('[data-open-search]').focus();
  await page.keyboard.press('/');
  await page.locator('#docs-query').fill('<script>nothing-matches</script>');
  await expect(page.locator('#docs-search-empty')).toBeVisible();
  await expect(page.locator('#docs-search-results script')).toHaveCount(0);
  await page.locator('#docs-clear-search').click();
  await expect(page.locator('#docs-query')).toHaveValue('');
  await expect(page.locator('#docs-search-results a')).toHaveCount(8);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-open-search]')).toBeFocused();
  expect(errors).toEqual([]);
});

test('search leaves IME composition keys alone and opens results after composition ends', async ({ page }) => {
  await page.goto('/docs/');
  await page.locator('[data-open-search]').click();
  const query = page.locator('#docs-query');
  await query.fill('NATIVE_ACTIVATION_UNAVAILABLE');
  await expect(page.locator('#docs-search-results a')).toHaveCount(3);
  for (const key of ['Enter', 'ArrowDown', 'ArrowUp']) {
    for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
      const accepted = await query.evaluate((input, init) => input.dispatchEvent(new KeyboardEvent('keydown', {
        ...init, bubbles: true, cancelable: true,
      })), { key, ...composing });
      expect(accepted).toBe(true);
      await expect(query).toBeFocused();
      await expect(page).toHaveURL(/\/docs\/$/);
    }
  }
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/docs\/mvp-testing-vi\/$/);
});

test('copy confirms success and exposes selected text if clipboard access fails', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/docs/quickstart/');
  const first = page.locator('.docs-code-copy').first();
  await first.click();
  await expect(first).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('git --version');
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.reject(new Error('Denied')), configurable: true }));
  await first.click();
  await expect(page.locator('.docs-code-feedback').first()).toBeVisible();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toContain('git --version');
});

test('mobile navigation contains focus, keeps the Vietnamese guide accessible, and returns focus', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/docs/quickstart/');
  await expect(page.getByRole('button', { name: 'Search documentation', exact: true })).toBeVisible();
  const menu = page.locator('[data-open-navigation]');
  await menu.click();
  await expect(page.locator('#docs-navigation-dialog')).toBeVisible();
  await expect(page.locator('#docs-navigation-dialog a[hreflang="vi"]')).toBeVisible();
  for (let i = 0; i < 24; i++) await page.keyboard.press('Tab');
  expect(await page.locator('#docs-navigation-dialog').evaluate(dialog => dialog.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await page.locator('.docs-skip').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
});

test('guides reflow in both themes and preserve the theme across navigation', async ({ page }) => {
  test.setTimeout(180_000);
  for (const mode of ['light', 'dark']) {
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const slug of ['', ...pages]) {
        await page.goto(slug ? `/docs/${slug}/` : '/docs/');
        await page.locator('#docs-theme').selectOption(mode);
        const geometry = await page.evaluate(() => ({ width: innerWidth, document: document.documentElement.scrollWidth }));
        expect(geometry.document, `${mode} ${width} ${slug}`).toBeLessThanOrEqual(geometry.width + 1);
      }
    }
  }
  await page.goto('/docs/quickstart/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('#docs-theme').selectOption('system');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
});

test('200% text and text-spacing overrides keep the article within the viewport', async ({ page }) => {
  for (const slug of ['', 'quickstart', 'workspace', 'static-sites', 'appforge']) {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto(slug ? `/docs/${slug}/` : '/docs/');
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1281);
    await page.addStyleTag({ content: '*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important} p{margin-bottom:2em!important}' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1281);
  }
});

test('heading links keep the current TOC section aligned below the sticky header', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/docs/quickstart/');
  const link = page.locator('[data-toc-link]').nth(1);
  await link.click();
  await expect(link).toHaveAttribute('aria-current', 'location');
  const geometry = await page.evaluate(() => ({
    heading: document.getElementById('2-install-the-cli-and-git-helper')!.getBoundingClientRect().top,
    header: document.querySelector('.docs-header')!.getBoundingClientRect().bottom,
  }));
  expect(geometry.heading).toBeGreaterThanOrEqual(geometry.header);
  const last = page.locator('[data-toc-link]').last();
  await last.click();
  await expect(last).toHaveAttribute('aria-current', 'location');
  await link.click();
  await expect(link).toHaveAttribute('aria-current', 'location');
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await expect(last).toHaveAttribute('aria-current', 'location');
});

test('navigation and content stay available without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 800 } });
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:14323/docs/#quickstart-title');
  await expect(page.locator('.docs-legacy-target:target a')).toHaveAttribute('href', '/docs/quickstart/');
  await page.locator('.docs-legacy-target:target a').click();
  await expect(page.locator('main h1')).toHaveText('Install the CLI');
  await expect(page.locator('.docs-sidebar')).toBeVisible();
  await expect(page.locator('pre').first()).toContainText('git --version');
  await context.close();
});
