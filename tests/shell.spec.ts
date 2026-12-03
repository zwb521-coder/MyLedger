import { expect, test } from '@playwright/test';

test('六个基础页面可导航，支持浏览器后退及直接刷新', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('本月概览');
  for (const [name, title] of [
    ['账单', '账单'],
    ['记账', '记一笔'],
    ['统计', '统计'],
    ['账户', '我的账户'],
    ['首页', '本月概览'],
  ]) {
    await page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name, exact: true })
      .click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(
      page.getByRole('navigation').locator('[aria-current="page"]'),
    ).toHaveAccessibleName(name);
  }
  await page.getByRole('link', { name: '设置', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('设置');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('设置');
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('本月概览');
  expect(errors).toEqual([]);
});

test('系统浅色与深色变化即时作用于界面', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(245, 246, 250)');
  await expect(page.locator('.card').first()).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(16, 17, 20)');
  await expect(page.locator('.card').first()).toHaveCSS('background-color', 'rgb(28, 30, 36)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(245, 246, 250)');
});

test('手动深浅色覆盖系统、跨页及刷新保留，切回跟随系统后恢复自动变化', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#/settings');
  const mode = page.getByLabel('外观模式');
  await expect(mode).toHaveValue('system');
  await mode.selectOption('dark');
  await expect(mode).toHaveValue('dark');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(16, 17, 20)');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute(
    'content',
    '#101114',
  );
  await page.getByRole('navigation').getByRole('link', { name: '账单', exact: true }).click();
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(16, 17, 20)');
  await page.reload();
  await expect(page.getByTestId('history-count')).toBeVisible();
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(16, 17, 20)');
  await page.getByRole('link', { name: '设置', exact: true }).click();
  await expect(mode).toHaveValue('dark');
  await page.emulateMedia({ colorScheme: 'dark' });
  await mode.selectOption('light');
  await expect(mode).toHaveValue('light');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(245, 246, 250)');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await page.reload();
  await expect(mode).toHaveValue('light');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(245, 246, 250)');
  await mode.selectOption('system');
  await expect(mode).toHaveValue('system');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(16, 17, 20)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(245, 246, 250)');
});

test('外观保存失败保持原模式，提示错误后可重试', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#/settings');
  await expect(page.getByLabel('外观模式')).toBeEnabled();
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    let failed = false;
    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore['put']>) {
      if (!failed && this.name === 'appSettings') {
        failed = true;
        throw new DOMException('Injected settings failure', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });
  await page.getByLabel('外观模式').selectOption('dark');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('外观模式')).toHaveValue('system');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(245, 246, 250)');
  await page.getByLabel('外观模式').selectOption('dark');
  await expect(page.getByLabel('外观模式')).toHaveValue('dark');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(16, 17, 20)');
  await page.reload();
  await expect(page.getByLabel('外观模式')).toHaveValue('dark');
});

test('首页真实收支、预算与周期待办、最近交易入口可用', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('note')).toContainText('当前数据仅保存在本设备，尚未同步到云端。');
  for (const label of ['本月真实收支', '月度预算', '周期账单待办', '最近真实交易']) {
    await expect(page.getByRole('region', { name: label })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: '隐藏金额', exact: true })).toBeEnabled();
  await expect(page.getByTestId('monthly-income')).toHaveText('RM0.00');
  await page.getByRole('link', { name: '开始记账' }).click();
  await expect(page.getByRole('link', { name: '前往账户管理' })).toBeVisible();
});

test('月份切换、默认币种持久保存，仅本地数据库无云端请求', async ({ page }) => {
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith('http://127.0.0.1:4173')) externalRequests.push(request.url());
  });
  await page.goto('/');
  const month = await page.locator('.month-switcher > span').textContent();
  await page.getByRole('button', { name: '上个月' }).click();
  await expect(page.locator('.month-switcher > span')).not.toHaveText(month!);
  await page.getByRole('button', { name: '下个月' }).click();
  await expect(page.locator('.month-switcher > span')).toHaveText(month!);
  await page.getByRole('combobox', { name: '默认统计币种' }).selectOption('CNY');
  await expect(page.getByRole('region', { name: '本月真实收支' })).toContainText('CNY · 合并收支');
  const storage = await page.evaluate(async () => ({
    databases: await indexedDB.databases(),
    local: localStorage.length,
    session: sessionStorage.length,
    workers: (await navigator.serviceWorker.getRegistrations()).length,
  }));
  expect(storage.databases).toEqual([
    expect.objectContaining({ name: 'qingji-ledger', version: 8 }),
  ]);
  expect(storage.local).toBe(0);
  expect(storage.session).toBe(0);
  expect(storage.workers).toBe(1);
  await page.reload();
  await expect(page.getByRole('combobox', { name: '默认统计币种' })).toHaveValue('CNY');
  expect(externalRequests).toEqual([]);
});

test('账单提供搜索，统计提供日历，账户与统计没有模拟数据', async ({ page }) => {
  await page.goto('/#/bills');
  await expect(page.getByRole('searchbox')).toBeEnabled();
  await expect(page.getByRole('button', { name: '日历', exact: true })).toHaveCount(0);
  await expect(page.locator('.calendar')).toHaveCount(0);
  await page.goto('/#/accounts');
  await expect(page.getByRole('button', { name: '添加账户' })).toBeEnabled();
  await expect(page.getByTestId('account-row')).toHaveCount(0);
  await expect(page.getByTestId('asset-total')).toContainText('待确认汇率');
  await page.goto('/#/statistics');
  await page.getByRole('tab', { name: '日历', exact: true }).click();
  await expect(page.locator('.calendar')).toBeVisible();
  await expect(page.getByLabel('日历月份')).toBeEnabled();
  await page.getByRole('tab', { name: '收支分析', exact: true }).click();
  await expect(page.getByRole('region', { name: '消费分类统计' })).toContainText(
    '暂无消费分类记录',
  );
});

for (const width of [320, 390, 768, 1440]) {
  test(`${width}px 下所有页面无横向溢出且导航不遮挡页尾`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    for (const route of ['home', 'bills', 'entry', 'statistics', 'accounts', 'settings']) {
      await page.goto(`/#/${route}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('.preview-notice')).toBeVisible();
      await expect(page.locator('.report-notice[data-preparing="true"]')).toHaveCount(0);
      // History queries replace the loading card and change page height asynchronously.
      if (route === 'bills') await expect(page.getByTestId('history-count')).toBeVisible();
      if (route === 'statistics') await expect(page.getByTestId('analytics-ready')).toBeVisible();
      const size = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        width: window.innerWidth,
      }));
      expect(size.scroll, route).toBeLessThanOrEqual(size.width);
      await page
        .locator('.page-footer')
        .evaluate((element) => element.scrollIntoView({ block: 'end', behavior: 'instant' }));
      const footer = await page.locator('.page-footer').boundingBox();
      const nav = await page.getByRole('navigation').boundingBox();
      if (width < 1000) expect(footer!.y + footer!.height, route).toBeLessThanOrEqual(nav!.y);
    }
  });
}

test('减少动态效果设置下没有界面过渡', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByRole('link', { name: '设置', exact: true })).toHaveCSS(
    'transition-duration',
    '0s',
  );
});

test('未知哈希回到首页，静态子目录可直接打开及刷新', async ({ page }) => {
  await page.goto('/#/unknown');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('本月概览');
  await page.goto('/nested/index.html#/accounts');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('我的账户');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('我的账户');
});
