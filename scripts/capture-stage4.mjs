import { devices, webkit } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
const origin = 'http://127.0.0.1:5173';
await mkdir('docs/screenshots', { recursive: true });
const browser = await webkit.launch();
try {
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({
      ...devices['iPhone 13'],
      viewport: { width: 390, height: 844 },
      colorScheme,
    });
    try {
      const page = await context.newPage();
      async function create(name, currency, amount) {
        await page.goto(`${origin}/#/accounts`);
        await page.getByRole('button', { name: '添加账户', exact: true }).click();
        const form = page.getByRole('dialog');
        await form.getByLabel('账户名称', { exact: true }).fill(name);
        await form.getByLabel('账户币种', { exact: true }).selectOption(currency);
        await form.getByLabel(`初始余额（${currency}）`, { exact: true }).fill(amount);
        await form.getByLabel('余额生效日期').fill('2000-01-01');
        await form.getByRole('button', { name: '保存账户' }).click();
        await form.waitFor({ state: 'detached' });
        return page.url().split('/').at(-1);
      }
      async function record(account, date, amount, currency, category, note) {
        await page.goto(`${origin}/#/entry?date=${date}`);
        await page.getByLabel('付款账户', { exact: true }).selectOption(account);
        await page.getByLabel(`金额（${currency}）`, { exact: true }).fill(amount);
        await page.getByRole('button', { name: category, exact: true }).click();
        await page.getByLabel('备注（可选）').fill(note);
        await page.getByRole('button', { name: '保存交易' }).click();
        await page.getByRole('region', { name: '交易详情' }).waitFor();
        return page.url();
      }
      async function shot(name, fullPage = false) {
        await page.locator('.save-toast').waitFor({ state: 'detached' });
        await page.locator('.preview-notice strong').evaluate((node) => {
          node.textContent = '验收截图 · 隔离测试数据';
        });
        await page.screenshot({
          path: `docs/screenshots/stage4-${name}-${colorScheme}.png`,
          scale: 'css',
          fullPage,
          animations: 'disabled',
        });
      }
      const myr = await create('验收 · Maybank', 'MYR', '2000');
      const cny = await create('验收 · 中国银行卡', 'CNY', '1700');
      await page.goto(`${origin}/#/accounts`);
      await page.getByRole('button', { name: '设置汇率以计算总资产' }).click();
      await page.getByLabel('1 MYR = 多少 CNY？').fill('1.7');
      await page.getByRole('button', { name: '确认汇率', exact: true }).click();
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      const expense = await record(myr, '2024-02-28', '15', 'MYR', '餐饮', '午餐 · 真实测试消费');
      await record(cny, '2024-02-29', '170', 'CNY', '购物', '网购 · 双币账单');
      await page.goto(expense);
      await page.getByRole('link', { name: '退款', exact: true }).click();
      await page.getByLabel('本次退款抵扣原消费金额（MYR）').fill('5');
      await page.locator('.entry-more > summary').click();
      await page.getByLabel('实际到账时间').fill('2024-02-29T12:00');
      await page.getByRole('button', { name: '保存交易' }).click();
      await page.getByRole('region', { name: '交易详情' }).waitFor();
      await page.goto(`${origin}/#/bills`);
      await page.getByLabel('账单月份').fill('2024-02');
      await page.getByTestId('history-count').filter({ hasText: '3' }).waitFor();
      await shot('list-iphone');
      if (colorScheme === 'light') {
        await page.setViewportSize({ width: 1440, height: 1100 });
        await shot('list-desktop', true);
        await page.setViewportSize({ width: 390, height: 844 });
      }
      await page
        .getByRole('navigation', { name: '主导航' })
        .getByRole('link', { name: '统计', exact: true })
        .click();
      await page.getByRole('tab', { name: '日历', exact: true }).click();
      await page.getByLabel('日历月份').fill('2024-02');
      await page.getByTestId('history-count').filter({ hasText: '3' }).waitFor();
      await page.locator('.calendar').scrollIntoViewIfNeeded();
      await shot('calendar-iphone');
      await page.getByRole('button', { name: /^2024-02-29，/ }).click();
      await page.getByRole('link', { name: '补记这一天' }).scrollIntoViewIfNeeded();
      await shot('day-iphone');
      await page.getByRole('button', { name: /^筛选账单/ }).click();
      await page.getByRole('dialog').waitFor();
      await shot('filter-iphone');
      await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
      await page.getByRole('button', { name: '全年', exact: true }).click();
      await page.getByTestId('history-count').filter({ hasText: '3' }).waitFor();
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await shot('year-iphone', true);
      if (colorScheme === 'light') {
        await page.setViewportSize({ width: 1440, height: 1100 });
        await shot('year-desktop', true);
      }
      await page.setViewportSize({ width: 320, height: 844 });
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
        throw new Error('Calendar overflow at 320px');
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
console.log('Stage 4 isolated screenshots captured.');
