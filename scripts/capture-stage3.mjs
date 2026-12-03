import { devices, webkit } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

// Only isolated browser contexts; never open a user's profile or copy their ledger.
const origin = process.env.CAPTURE_ORIGIN || 'http://127.0.0.1:5173';
const output = 'docs/screenshots';
await mkdir(output, { recursive: true });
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
      async function account(name, currency, amount) {
        await page.goto(`${origin}/#/accounts`);
        await page.getByRole('button', { name: '添加账户', exact: true }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByLabel('账户名称', { exact: true }).fill(name);
        await dialog.getByLabel('账户币种', { exact: true }).selectOption(currency);
        await dialog.getByLabel(`初始余额（${currency}）`, { exact: true }).fill(amount);
        await dialog.getByLabel('余额生效日期').fill('2000-01-01');
        await dialog.getByRole('button', { name: '保存账户' }).click();
        await dialog.waitFor({ state: 'detached' });
        return page.url().split('/').at(-1);
      }
      async function mode(name) {
        await page.goto(`${origin}/#/entry`);
        await page
          .getByRole('group', { name: '记账类型' })
          .getByRole('button', { name, exact: true })
          .click();
      }
      async function shot(name, fullPage = false) {
        await page.locator('.save-toast').waitFor({ state: 'detached' });
        await page.locator('.preview-notice strong').evaluate((element) => {
          element.textContent = '验收截图 · 隔离测试数据';
        });
        await page.screenshot({
          path: `${output}/stage3-${name}-${colorScheme}.png`,
          scale: 'css',
          fullPage,
          animations: 'disabled',
        });
      }
      const myr = await account('验收 · Maybank', 'MYR', '2000');
      const cny = await account('验收 · 中国银行卡', 'CNY', '5000');
      await mode('收入');
      await page.getByLabel('收款账户', { exact: true }).selectOption(myr);
      await page.getByLabel('金额（MYR）', { exact: true }).fill('1000');
      await page.getByRole('button', { name: '工资', exact: true }).click();
      await page.getByRole('button', { name: '保存交易' }).click();
      await page.getByRole('region', { name: '交易详情' }).waitFor();
      await mode('支出');
      await page.getByLabel('付款账户', { exact: true }).selectOption(myr);
      await page.getByLabel('金额（MYR）', { exact: true }).fill('100');
      await page.getByRole('button', { name: '购物', exact: true }).click();
      await page.getByRole('button', { name: '保存交易' }).click();
      await page.getByRole('region', { name: '交易详情' }).waitFor();
      const purchase = page.url();
      await mode('支出');
      await page.getByLabel('付款账户', { exact: true }).selectOption(cny);
      await page.getByLabel('金额（CNY）', { exact: true }).fill('17');
      await page.getByRole('button', { name: '生活', exact: true }).click();
      await page.getByRole('button', { name: '保存交易' }).click();
      await page.getByRole('region', { name: '交易详情' }).waitFor();
      await mode('换汇');
      await page.getByLabel('转出账户', { exact: true }).selectOption(cny);
      await page.getByLabel('转入账户', { exact: true }).selectOption(myr);
      await page.getByLabel('转出金额（CNY）').fill('1000');
      await page.getByLabel('实际到账金额（MYR）').fill('580');
      await page.getByLabel('手续费处理').selectOption('separate');
      await page.getByLabel('手续费扣款账户').selectOption(myr);
      await page.getByLabel('手续费金额（MYR）').fill('5');
      await page.locator('.entry-form-heading').click();
      await shot('exchange-iphone');
      await page.locator('.transaction-effects').scrollIntoViewIfNeeded();
      await shot('exchange-effects-iphone');
      await page.getByRole('button', { name: '保存交易' }).click();
      await page.getByRole('region', { name: '交易详情' }).waitFor();
      await page.goto(purchase);
      await page.getByRole('link', { name: '退款', exact: true }).click();
      await page.getByLabel('本次退款抵扣原消费金额（MYR）').fill('30');
      await page.getByRole('button', { name: '保存交易' }).click();
      await page.getByRole('region', { name: '交易详情' }).waitFor();
      if (colorScheme === 'light') await shot('refund-detail-iphone');
      await page.goto(`${origin}/#/home`);
      await page.getByRole('region', { name: '最近真实交易' }).waitFor();
      await shot('home-iphone');
      await page.goto(`${origin}/#/bills`);
      await page.getByTestId('post-transaction-assets').first().waitFor();
      await shot('bills-iphone');
      if (colorScheme === 'light') {
        await page.setViewportSize({ width: 320, height: 844 });
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
          throw new Error('320px bills overflow');
        await shot('bills-320');
        await page.setViewportSize({ width: 1440, height: 1100 });
        await shot('bills-desktop', true);
        await page.goto(`${origin}/#/home`);
        await page.setViewportSize({ width: 1440, height: 1100 });
        await shot('home-desktop', true);
        await page.setViewportSize({ width: 390, height: 844 });
        await mode('支出');
        await page.getByLabel('付款账户', { exact: true }).selectOption(myr);
        await page.getByLabel('金额（MYR）', { exact: true }).fill('18');
        await page.getByRole('button', { name: '餐饮', exact: true }).click();
        await page.locator('.entry-form-heading').click();
        await shot('expense-iphone');
      }
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
console.log('Stage 3 screenshots saved from isolated test contexts.');
