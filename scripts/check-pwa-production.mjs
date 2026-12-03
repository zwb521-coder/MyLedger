// Production app smoke test in fresh, disposable browser contexts.
// Never signs in, imports a backup, creates transactions, or uses a user profile.
// Only its own disposable static entry cache is removed to exercise recovery.
import { chromium, webkit, devices, expect } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
const base = new URL(process.argv[2]);
if (base.protocol !== 'https:' || base.search || base.hash || !base.pathname.endsWith('/'))
  throw new Error('Provide the exact production HTTPS directory.');
const results = [];
await mkdir('docs/screenshots', { recursive: true });
for (const engine of ['edge', 'webkit']) {
  const browser = await (engine === 'edge'
    ? chromium.launch({ channel: 'msedge' })
    : webkit.launch());
  const context = await browser.newContext(
    engine === 'edge' ? { viewport: { width: 1280, height: 900 } } : devices['iPhone 13'],
  );
  const errors = [];
  context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
  try {
    let page = await context.newPage();
    await page.goto(base.href + '#/settings/pwa');
    await expect(
      page.getByText('离线资源已准备，可离线重新打开此站点', { exact: true }),
    ).toBeVisible({ timeout: 45000 });
    const build = await page.locator('.pwa-build').innerText();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const cacheURLs = await page.evaluate(async () => {
      const keys = [];
      for (const name of await caches.keys())
        for (const request of await (await caches.open(name)).keys()) keys.push(request.url);
      return keys;
    });
    if (
      !cacheURLs.length ||
      cacheURLs.some(
        (url) => new URL(url).origin !== base.origin || /\/(auth|rest)\/v1\//.test(url),
      )
    )
      throw new Error('Unexpected or empty production static cache');
    await page.screenshot({
      path: `docs/screenshots/stage8-cloudflare-ready-${engine}.png`,
      fullPage: true,
    });
    await context.setOffline(true);
    await page.close();
    page = await context.newPage();
    // Cold page load, including all previously unvisited lazy pages, while offline.
    for (const route of [
      'home',
      'bills',
      'entry',
      'statistics',
      'accounts',
      'settings',
      'settings/recurring',
      'settings/data',
      'settings/cloud',
      'settings/pwa',
      'settings/monthly-rates',
    ]) {
      await page.goto(base.href + '#/' + route);
      await expect(page.locator('main')).toBeVisible();
      await expect(
        page.getByText(
          '当前离线 · 使用已保存的本地账本，联网后恢复同步。登录和首次下载需要联网。',
          { exact: true },
        ),
      ).toBeVisible();
      await expect(page.getByText('此页面暂时无法打开', { exact: true })).toHaveCount(0);
      await expect(page.locator('main h2, main form, main .card').first()).toBeVisible();
    }
    await page.goto(base.href + '#/settings/pwa');
    await expect(
      page.getByText('离线资源已准备，可离线重新打开此站点', { exact: true }),
    ).toBeVisible({ timeout: 20000 });
    await page.screenshot({
      path: `docs/screenshots/stage8-cloudflare-offline-${engine}.png`,
      fullPage: true,
    });
    await context.setOffline(false);
    const removedEntries = await page.evaluate(async () => {
      let count = 0;
      const scope = new URL('./', location.href);
      for (const name of await caches.keys()) {
        if (!name.startsWith(`myledger-static:${scope.href}-`)) continue;
        const cache = await caches.open(name);
        for (const key of await cache.keys())
          if (new URL(key.url).pathname === `${scope.pathname}index.html`) {
            await cache.delete(key);
            count++;
          }
      }
      return count;
    });
    if (!removedEntries) throw new Error('No isolated entry cache found for regression check');
    await page.reload();
    await expect(page.getByRole('heading', { name: '安装与离线', exact: true })).toBeVisible({
      timeout: 20000,
    });
    await page.goto(new URL('repair', base).href);
    await page.getByRole('button', { name: '修复入口，保留账本', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('修复完成', { timeout: 55000 });
    await page.getByRole('link', { name: '返回 MyLedger', exact: true }).click();
    await expect(page.getByRole('heading', { name: '本月概览', exact: true })).toBeVisible({
      timeout: 20000,
    });
    if (errors.length) throw new Error(errors.join('\n'));
    results.push({
      engine,
      build,
      cachedRequests: cacheURLs.length,
      offlineRoutes: 11,
      missingEntryRecovered: true,
      repairPagePassed: true,
      passed: true,
    });
    console.log(
      `${engine}: production registration, 11 offline pages, missing-entry fallback and repair page passed.`,
    );
  } catch (error) {
    results.push({ engine, passed: false, error: error.message });
    process.exitCode = 1;
    console.log(`${engine}: ${error.message}`);
  } finally {
    await context.close();
    await browser.close();
  }
}
await mkdir('release', { recursive: true });
await writeFile(
  'release/cloudflare-pwa-check.json',
  JSON.stringify({ at: new Date().toISOString(), base: base.href, results }, null, 2),
);
