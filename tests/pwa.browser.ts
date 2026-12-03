import { test, expect } from '@playwright/test';
import type { Page, APIRequestContext } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
test('HTTP200后缓存写入失败显示文件和QuotaExceededError，恢复后同页重新安装', async ({
  page,
  request,
}) => {
  const path = scope();
  expect(
    (
      await request.post(
        `/__test/switch?scope=${encodeURIComponent(path)}&version=a&broken=cache-write`,
      )
    ).ok(),
  ).toBe(true);
  await page.goto(path + '#/settings/pwa');
  await expect(page.getByText('离线资源下载失败，请联网重试。', { exact: true })).toBeVisible();
  await page.getByText('离线检查详情', { exact: true }).click();
  await expect(page.locator('.pwa-diagnostics')).toContainText('icons/icon-512.png');
  await expect(page.locator('.pwa-diagnostics')).toContainText('QuotaExceededError');
  await expect(page.getByText('离线资源已准备，可离线重新打开此站点', { exact: true })).toHaveCount(
    0,
  );
  await change(request, path, 'a');
  await page.getByRole('button', { name: '检查应用更新', exact: true }).click();
  await expect(
    page.getByText('离线资源已准备，可离线重新打开此站点', { exact: true }),
  ).toBeVisible();
});
const scope = () => `/case-${crypto.randomUUID()}/`;
test('首次安装失败显示具体公开文件错误，文件补齐后原页面重试成功且不刷新', async ({
  page,
  request,
}) => {
  const path = scope();
  await change(request, path, 'a', true);
  await page.goto(path + '#/settings/pwa');
  await expect(page.getByText('离线资源下载失败，请联网重试。', { exact: true })).toBeVisible();
  await page.getByText('离线检查详情', { exact: true }).click();
  await expect(page.locator('.pwa-diagnostics')).toContainText('icons/icon-512.png: HTTP 503');
  const marker = await page.evaluate(() =>
    document.documentElement.setAttribute('data-retry-marker', 'same-page'),
  );
  expect(marker).toBeUndefined();
  await change(request, path, 'a');
  await page.getByRole('button', { name: '检查应用更新', exact: true }).click();
  await expect(
    page.getByText('离线资源已准备，可离线重新打开此站点', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-retry-marker', 'same-page');
});
test('Safari失效update回退真实重新安装，账本与页面保留', async ({ page }) => {
  const path = scope();
  await boot(page, path);
  await account(page, path);
  const before = await persistentState(page);
  await page.goto(path + '#/settings/pwa');
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    await reg.unregister(); // Disposable isolated scope only; no IndexedDB deletion.
    // Fault injection: Safari can expose a stale registration just before update().
    // Keep register()/installation/cache real; only reproduce this stale lookup.
    Object.defineProperty(navigator.serviceWorker, 'getRegistration', {
      configurable: true,
      value: async () => ({
        active: reg.active ?? {},
        installing: null,
        waiting: null,
        update: async () => {
          document.documentElement.setAttribute('data-stale-update', 'caught');
          throw new TypeError('Cannot update a null/nonexistent service worker registration');
        },
      }),
    });
    document.documentElement.setAttribute('data-retry-marker', 'no-reload');
  });
  await page.getByRole('button', { name: '检查应用更新', exact: true }).click();
  await expect(page.getByRole('button', { name: '检查应用更新', exact: true })).toBeEnabled();
  await expect(page.getByText('检查更新失败，请确认网络后重试；本地账本保留。')).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await navigator.serviceWorker.getRegistrations()).some((reg) => !!reg.active),
      ),
    )
    .toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-retry-marker', 'no-reload');
  await expect(page.locator('html')).toHaveAttribute('data-stale-update', 'caught');
  expect(await persistentState(page)).toEqual(before);
});
test('安装页手动检查会下载已有注册的新版本并等待用户更新', async ({ page, request }) => {
  const path = scope();
  await boot(page, path);
  await change(request, path, 'b');
  await page.getByRole('button', { name: '检查应用更新', exact: true }).click();
  await expect(page.getByRole('button', { name: '更新应用', exact: true }).first()).toBeVisible();
  await update(page);
  await expect(page.locator('.pwa-build')).toContainText('pwa-isolated-b');
});
async function boot(page: Page, path: string) {
  await page.goto(path + '#/settings/pwa');
  await expect(
    page.getByText('离线资源已准备，可离线重新打开此站点', { exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise<void>((r) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => r(), { once: true }),
      );
  });
}
async function change(request: APIRequestContext, path: string, version: string, broken = false) {
  expect(
    (
      await request.post(
        `/__test/switch?scope=${encodeURIComponent(path)}&version=${version}${broken ? '&broken=yes' : ''}`,
      )
    ).ok(),
  ).toBeTruthy();
}
async function waiting(page: Page) {
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    await reg.update();
  });
  await expect(page.getByRole('button', { name: '更新应用', exact: true }).first()).toBeVisible();
}
async function update(page: Page) {
  await Promise.all([
    page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame()),
    page.getByRole('button', { name: '更新应用', exact: true }).first().click(),
  ]);
  await page.waitForLoadState('domcontentloaded');
}
async function account(page: Page, path: string) {
  await page.goto(path + '#/accounts');
  await page.getByRole('button', { name: '添加账户', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('账户名称', { exact: true }).fill('隔离离线账户');
  await dialog.getByLabel('初始余额（MYR）', { exact: true }).fill('100');
  await dialog.getByRole('button', { name: '保存账户', exact: true }).click();
  await expect(dialog).not.toBeVisible();
}
async function persistentState(page: Page) {
  return page.evaluate(
    () =>
      new Promise<Record<string, unknown[]>>((resolve, reject) => {
        const request = indexedDB.open('qingji-ledger');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result,
            names = [
              'accounts',
              'ledgerEntries',
              'transactions',
              'monthlyRates',
              'syncQueue',
              'syncFlight',
            ],
            tx = db.transaction(names, 'readonly'),
            result: Record<string, unknown[]> = {};
          for (const name of names) {
            const r = tx.objectStore(name).getAll();
            r.onsuccess = () => {
              result[name] = r.result;
            };
          }
          tx.oncomplete = () => {
            db.close();
            resolve(result);
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
}

async function redirectMode(request: APIRequestContext, path: string, legacy = false) {
  expect(
    (
      await request.post(
        `/__test/switch?scope=${encodeURIComponent(path)}&version=a&redirect-entry=yes${legacy ? '&legacy-worker=yes' : ''}`,
      )
    ).ok(),
  ).toBe(true);
}
async function alterEntryCache(page: Page, mode: 'delete' | 'redirected') {
  return page.evaluate(async (mode) => {
    let count = 0;
    const base = new URL('./', location.href);
    for (const name of await caches.keys()) {
      if (!name.startsWith(`myledger-static:${base.href}-`)) continue;
      const cache = await caches.open(name);
      for (const key of await cache.keys()) {
        if (new URL(key.url).pathname !== `${base.pathname}index.html`) continue;
        if (mode === 'delete') await cache.delete(key);
        else {
          const response = await fetch(new URL('index.html?isolated-redirect=1', base), {
            cache: 'no-store',
          });
          if (!response.redirected) throw new Error('Test requires a real redirected response');
          await cache.put(key, response);
        }
        count++;
      }
    }
    return count;
  }, mode);
}

test('入口缓存缺失时避开index规范化跳转，联网重开保持账本和队列', async ({ page, request }) => {
  const path = scope();
  await redirectMode(request, path);
  await boot(page, path);
  await account(page, path);
  await page.goto(path + '#/accounts');
  const before = await persistentState(page);
  expect(await alterEntryCache(page, 'delete')).toBeGreaterThan(0);
  await page.reload();
  await expect(page.getByTestId('myr-total')).toHaveText('RM100.00');
  expect(await persistentState(page)).toEqual(before);
});

test('旧缓存带真实redirected标志时，断网导航返回安全副本且账本不变', async ({
  page,
  request,
  context,
}) => {
  const path = scope();
  await redirectMode(request, path);
  await boot(page, path);
  await account(page, path);
  await page.goto(path + '#/accounts');
  const before = await persistentState(page);
  expect(await alterEntryCache(page, 'redirected')).toBeGreaterThan(0);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('myr-total')).toHaveText('RM100.00');
  expect(await persistentState(page)).toEqual(before);
});

test('旧worker已经令首页打不开时，独立修复页无损升级并恢复入口', async ({
  page,
  request,
  context,
}) => {
  const path = scope();
  await boot(page, path);
  await account(page, path);
  const before = await persistentState(page);
  await page.evaluate(() => localStorage.setItem('isolated-session-sentinel', 'keep-me'));
  await redirectMode(request, path, true);
  await page.evaluate(async () => {
    const changed = new Promise<void>((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }),
    );
    await (await navigator.serviceWorker.getRegistration())!.update();
    await changed;
  });
  await expect(page.reload()).rejects.toThrow();
  await page.close();
  page = await context.newPage();
  await page.goto(path + 'repair.html');
  await expect(page.getByRole('heading', { name: '修复离线入口', exact: true })).toBeVisible();
  await redirectMode(request, path);
  await page.getByRole('button', { name: '修复入口，保留账本', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('修复完成', { timeout: 55000 });
  expect(await persistentState(page)).toEqual(before);
  expect(await page.evaluate(() => localStorage.getItem('isolated-session-sentinel'))).toBe(
    'keep-me',
  );
  await page.getByRole('link', { name: '返回 MyLedger', exact: true }).click();
  await expect(page.getByRole('heading', { name: '本月概览', exact: true })).toBeVisible();
  await context.setOffline(true);
  await page.goto(path + '#/accounts');
  await expect(page.getByTestId('myr-total')).toHaveText('RM100.00');
});
test('相对Manifest与图标正确；离线关闭页面后冷启动并真实记账，所有懒加载入口可离线打开', async ({
  page,
  context,
  request,
}) => {
  const path = scope();
  await boot(page, path);
  await account(page, path);
  const manifest = await (await request.get(path + 'manifest.webmanifest')).json();
  expect(manifest).toMatchObject({
    name: 'MyLedger',
    short_name: 'MyLedger',
    display: 'standalone',
    scope: './',
    start_url: './#/home',
  });
  for (const icon of manifest.icons) {
    const res = await request.get(path + icon.src);
    expect(res.headers()['content-type']).toBe('image/png');
    expect((await res.body()).length).toBeGreaterThan(500);
  }
  await context.setOffline(true);
  await page.close();
  const cold = await context.newPage();
  await cold.goto(path + '#/entry');
  await cold.getByLabel('金额（MYR）', { exact: true }).fill('12.34');
  await cold.getByRole('button', { name: '餐饮', exact: true }).click();
  await cold.getByRole('button', { name: '保存交易', exact: true }).click();
  await expect(cold.getByRole('region', { name: '交易详情', exact: true })).toContainText(
    'RM12.34',
  );
  for (const route of [
    'home',
    'bills',
    'statistics',
    'settings/data',
    'settings/recurring',
    'settings/monthly-rates',
    'settings/pwa',
    'accounts',
  ]) {
    await cold.goto(path + '#/' + route);
    await expect(cold.locator('.page-stack').first()).toBeVisible();
    await expect(cold.getByRole('alert')).toHaveCount(0);
  }
  await expect(cold.getByTestId('myr-total')).toHaveText('RM87.66');
  await context.setOffline(false);
  await cold.reload();
  await expect(cold.getByTestId('myr-total')).toHaveText('RM87.66');
});
test('月度汇率设置可离线保存、关闭重开并在应用更新后保留', async ({ page, context, request }) => {
  const path = scope();
  await boot(page, path);
  await context.setOffline(true);
  await page.goto(path + '#/settings/monthly-rates?month=2026-12');
  await page.getByRole('button', { name: '设置2026-12汇率', exact: true }).click();
  await page.getByLabel('1 MYR 等于多少 CNY').fill('1.66');
  await page.getByRole('button', { name: '保存本月汇率', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.close();
  const cold = await context.newPage();
  await cold.goto(path + '#/statistics?tab=analysis&period=month&date=2026-12-01');
  await expect(cold.getByTestId('month-rate-value')).toHaveText('1.6600');
  await context.setOffline(false);
  await change(request, path, 'b');
  await waiting(cold);
  await update(cold);
  await expect(cold.getByTestId('month-rate-value')).toHaveText('1.6600');
});

test('私人请求和回调参数永不缓存，另一子路径缓存与数据库不受清理影响', async ({
  page,
  request,
}) => {
  const path = scope();
  await boot(page, path);
  await page.evaluate(async () => {
    await fetch('./rest/v1/private');
    await fetch('./auth/v1/token?token=secret');
    await fetch('./version.json?access_token=secret', {
      headers: { Authorization: 'Bearer private' },
    });
    await caches
      .open('unrelated-app-cache')
      .then((c) => c.put('/other-app-public-file', new Response('keep')));
  });
  await page.goto(path + '?code=callback-secret&recovery=1#/settings/pwa');
  await expect(
    page.getByText('离线资源已准备，可离线重新打开此站点', { exact: true }),
  ).toBeVisible();
  const keys = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys())
      for (const req of await (await caches.open(name)).keys()) urls.push(req.url);
    return urls;
  });
  expect(
    keys.some(
      (u) =>
        u.includes('/auth/') ||
        u.includes('/rest/') ||
        u.includes('secret') ||
        u.includes('access_token') ||
        u.includes('?code='),
    ),
  ).toBe(false);
  await change(request, path, 'b');
  await waiting(page);
  await update(page);
  await expect
    .poll(() => page.evaluate(async () => await (await fetch('./version.json')).json()))
    .toMatchObject({ build: 'pwa-isolated-b' });
  expect(await page.evaluate(() => caches.has('unrelated-app-cache'))).toBe(true);
});
test('新版本不会自动刷新；未保存草稿可取消更新，确认后账本保留', async ({ page, request }) => {
  const path = scope();
  await boot(page, path);
  await account(page, path);
  await page.goto(path + '#/entry');
  await page.getByLabel('金额（MYR）', { exact: true }).fill('5.67');
  await page.getByRole('button', { name: '隐藏金额', exact: true }).click();
  await page.getByRole('button', { name: '显示金额', exact: true }).click();
  await expect(page.getByRole('button', { name: '隐藏金额', exact: true })).toBeEnabled();
  await change(request, path, 'b');
  await waiting(page);
  await expect(page.getByLabel('金额（MYR）', { exact: true })).toHaveValue('5.67');
  let dialogs = 0;
  page.on('dialog', async (dialog) => {
    dialogs++;
    await dialog.dismiss();
  });
  await page.getByRole('button', { name: '更新应用', exact: true }).first().click();
  expect(dialogs).toBe(1);
  await expect(page.getByLabel('金额（MYR）', { exact: true })).toHaveValue('5.67');
  await page.getByRole('button', { name: '餐饮', exact: true }).click();
  await page.getByRole('button', { name: '保存交易', exact: true }).click();
  await expect(page.getByRole('region', { name: '交易详情', exact: true })).toBeVisible();
  const persisted = await persistentState(page);
  expect(persisted.syncQueue.length).toBeGreaterThan(0);
  await update(page);
  await expect(page.getByRole('region', { name: '交易详情', exact: true })).toBeVisible();
  expect(await persistentState(page)).toEqual(persisted);
  await page.goto(path + '#/accounts');
  await expect(page.getByTestId('myr-total')).toHaveText('RM94.33');
  expect(dialogs).toBe(1);
});
test('更新保留旧标签懒加载资源；所有标签升级后仅清理本作用域旧静态缓存', async ({
  page,
  context,
  request,
}) => {
  const path = scope();
  await boot(page, path);
  await account(page, path);
  const second = await context.newPage();
  await boot(second, path);
  const oldAsset = await second.evaluate(async () => {
    for (const name of await caches.keys())
      for (const req of await (await caches.open(name)).keys())
        if (/StatisticsPage-/.test(req.url)) return req.url;
    throw new Error('Statistics chunk missing');
  });
  await change(request, path, 'b');
  await waiting(page);
  await update(page);
  await expect
    .poll(() => page.evaluate(async () => await (await fetch('./version.json')).json()))
    .toMatchObject({ build: 'pwa-isolated-b' });
  await expect(second.getByRole('button', { name: '更新应用', exact: true }).first()).toBeVisible();
  const ownCaches = () =>
    second.evaluate(
      async (p) =>
        (await caches.keys()).filter((n) =>
          n.startsWith('myledger-static:' + location.origin + p + '-'),
        ),
      path,
    );
  await expect.poll(ownCaches).toHaveLength(2);
  expect(await second.evaluate(async (u) => (await fetch(u)).ok, oldAsset)).toBe(true);
  await second.getByRole('navigation').getByRole('link', { name: '统计', exact: true }).click();
  await expect(second.getByTestId('analytics-ready')).toBeVisible();
  await update(second);
  await expect.poll(ownCaches).toHaveLength(1);
});
test('不完整的新版本下载失败时旧版仍可离线打开，账本保持原值', async ({
  page,
  request,
  context,
}) => {
  const path = scope();
  await boot(page, path);
  await account(page, path);
  await change(request, path, 'b', true);
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.ready).update();
  });
  await expect
    .poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.ready).installing))
    .toBe(false);
  await expect(page.getByRole('button', { name: '更新应用', exact: true })).toHaveCount(0);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('region', { name: '账户详情', exact: true })).toContainText(
    'RM100.00',
  );
});
test('iPad横竖屏及iPhone深浅色安装页、离线状态无横向溢出', async ({ page, context }) => {
  const path = scope();
  await boot(page, path);
  await context.setOffline(true);
  await mkdir('docs/screenshots', { recursive: true });
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
    [1024, 768],
  ])
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme });
      await expect(page.locator('.pwa-notice')).toContainText('当前离线');
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      await expect(page.getByRole('button', { name: '检查应用更新' })).toHaveCSS(
        'background-color',
        colorScheme === 'dark' ? 'rgb(23, 45, 73)' : 'rgb(234, 243, 255)',
      );
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      expect(overflow).toBe(false);
      if (width === 390 || width === 1024)
        await page.screenshot({
          path: `docs/screenshots/stage8-pwa-${width}-${colorScheme}-${test.info().project.name}.png`,
          fullPage: true,
        });
    }
});
test('部署前JSON真实下载到全新隔离账本恢复，稳定ID、原币余额和交易一致', async ({
  page,
  browser,
}) => {
  const path = scope();
  await boot(page, path);
  await account(page, path);
  await page.goto(path + '#/entry');
  await page.getByLabel('金额（MYR）', { exact: true }).fill('16.78');
  await page.getByRole('button', { name: '餐饮', exact: true }).click();
  await page.getByRole('button', { name: '保存交易', exact: true }).click();
  await expect(page.getByRole('region', { name: '交易详情', exact: true })).toBeVisible();
  await page.goto(path + '#/settings/data');
  await page.getByRole('button', { name: '导出完整备份', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('link', { name: '下载文件', exact: true }).click();
  const download = await downloading;
  const buffer = await readFile((await download.path())!);
  const original = JSON.parse(buffer.toString('utf8'));
  expect(original.data.accounts).toHaveLength(1);
  expect(original.data.transactions).toHaveLength(1);
  const otherContext = await browser.newContext(),
    other = await otherContext.newPage();
  try {
    await boot(other, path);
    await other.goto(path + '#/accounts');
    await expect(other.getByTestId('account-row')).toHaveCount(0);
    await other.goto(path + '#/settings/data');
    await other.getByLabel('选择 JSON 备份', { exact: true }).setInputFiles({
      name: 'predeploy-isolated-backup.json',
      mimeType: 'application/json',
      buffer,
    });
    await expect(other.getByRole('region', { name: '恢复预览' })).toBeVisible();
    await other.getByRole('button', { name: '检查完毕，继续恢复' }).click();
    await other
      .getByRole('dialog', { name: '确认合并恢复' })
      .getByRole('button', { name: '确认合并恢复', exact: true })
      .click();
    await expect(other.getByRole('region', { name: '恢复预览' })).not.toBeVisible();
    const restored = await persistentState(other);
    expect(restored.accounts).toEqual(original.data.accounts);
    expect(restored.transactions).toEqual(original.data.transactions);
    await other.goto(path + '#/accounts');
    await expect(other.getByTestId('myr-total')).toHaveText('RM83.22');
  } finally {
    await otherContext.close();
  }
});
