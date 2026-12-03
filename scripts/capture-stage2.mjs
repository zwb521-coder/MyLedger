import { devices, webkit } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

// Every browser context below has isolated IndexedDB. No user's browser profile
// is read or written. The screenshots explicitly label these as test records.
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
      async function create(name, currency, amount) {
        await page.goto('http://127.0.0.1:5173/#/accounts');
        await page.getByRole('button', { name: '添加账户', exact: true }).click();
        const form = page.getByRole('dialog');
        await form.getByLabel('账户名称', { exact: true }).fill(name);
        await form.getByLabel('账户币种', { exact: true }).selectOption(currency);
        if (amount) await form.getByLabel(`初始余额（${currency}）`, { exact: true }).fill(amount);
        await form.getByRole('button', { name: '保存账户' }).click();
        await form.waitFor({ state: 'detached' });
      }
      await create('测试账户 · MYR', 'MYR', '2000');
      await create('测试账户 · CNY', 'CNY', '1700');
      await create('测试账户 · 待设余额', 'MYR', '');
      await page.goto('http://127.0.0.1:5173/#/accounts');
      await page.getByRole('button', { name: '设置汇率以计算总资产' }).click();
      await page.getByLabel('1 MYR = 多少 CNY？').fill('1.7');
      await page.getByRole('button', { name: '确认汇率', exact: true }).click();
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      await page.locator('.save-toast').waitFor({ state: 'detached' });
      await page.locator('.preview-notice strong').evaluate((element) => {
        element.textContent = '验收截图 · 隔离测试数据';
      });
      await page.screenshot({
        path: `${output}/stage2-accounts-iphone-${colorScheme}.png`,
        scale: 'css',
        animations: 'disabled',
      });
      if (colorScheme === 'light') {
        await page.setViewportSize({ width: 1440, height: 1100 });
        await page.screenshot({
          path: `${output}/stage2-accounts-desktop.png`,
          scale: 'css',
          fullPage: true,
          animations: 'disabled',
        });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByRole('button', { name: '添加账户', exact: true }).click();
        await page.getByRole('dialog').waitFor();
        await page.screenshot({ path: `${output}/stage2-create-iphone.png`, scale: 'css' });
        await page.getByRole('button', { name: '取消', exact: true }).click();
        await page
          .getByTestId('account-row')
          .filter({ hasText: '测试账户 · MYR' })
          .getByRole('link')
          .click();
        await page.getByRole('region', { name: '账户详情', exact: true }).waitFor();
        await page.waitForFunction(() => window.scrollY === 0);
        await page.locator('.preview-notice strong').evaluate((element) => {
          element.textContent = '验收截图 · 隔离测试数据';
        });
        await page.screenshot({ path: `${output}/stage2-detail-iphone.png`, scale: 'css' });
      }
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
console.log('Stage 2 screenshots saved; isolated test profiles closed.');
