import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { seedStage5 } from './stage5-fixture';

test('六位原始月汇率只展示四位，保存精度不被截断', async ({ page }) => {
  await seedStage5(page);
  await page.goto('/#/settings/monthly-rates');
  await page.getByRole('button', { name: '修改2024-10汇率', exact: true }).click();
  await page.getByLabel('1 MYR 等于多少 CNY').fill('1.615689');
  await page.getByRole('button', { name: '保存本月汇率', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '修改2024-10汇率', exact: true })).toContainText(
    '1 MYR = 1.6157 CNY',
  );
  const stored = await page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const r = indexedDB.open('qingji-ledger');
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const record = db.transaction('monthlyRates').objectStore('monthlyRates').get('2024-10');
          record.onsuccess = () => {
            resolve(record.result.rate);
            db.close();
          };
          record.onerror = () => {
            reject(record.error);
            db.close();
          };
        };
      }),
  );
  expect(stored).toBe('1.615689');
  await page.goto('/#/statistics?tab=analysis&period=month&date=2024-10-01');
  await expect(page.getByTestId('month-rate-value')).toHaveText('1.6157');
});

test('设置管理月度汇率，月统计与月报在结余右侧展示，其他月份及原交易保持不变', async ({
  page,
}, info) => {
  await seedStage5(page);
  await page.getByLabel('统计币种').selectOption('CNY');
  await expect(page.getByTestId('analytics-expense')).toHaveText('¥283.90');
  await expect(page.getByTestId('month-rate-value')).toHaveText('1.7000');
  const before = await page.evaluate(
    async () =>
      new Promise<string>((resolve, reject) => {
        const request = indexedDB.open('qingji-ledger');
        request.onsuccess = () => {
          const db = request.result,
            tx = db.transaction(['accounts', 'ledgerEntries', 'transactions']);
          const data: unknown[] = [];
          for (const store of ['accounts', 'ledgerEntries', 'transactions']) {
            const r = tx.objectStore(store).getAll();
            r.onsuccess = () => data.push(r.result);
          }
          tx.oncomplete = () => {
            db.close();
            resolve(JSON.stringify(data));
          };
          tx.onerror = () => reject(tx.error);
        };
        request.onerror = () => reject(request.error);
      }),
  );
  await page.goto('/#/settings');
  await expect(
    page.getByRole('link', { name: '月度汇率 按月设置，历史月份独立保存' }),
  ).toBeVisible();
  await page.getByRole('link', { name: '月度汇率 按月设置，历史月份独立保存' }).click();
  await page.getByRole('button', { name: '修改2024-10汇率', exact: true }).click();
  await page.getByLabel('1 MYR 等于多少 CNY').fill('2');
  await page.getByRole('button', { name: '保存本月汇率', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '修改2024-09汇率', exact: true })).toContainText(
    '1.7',
  );
  await page.reload();
  await expect(page.getByRole('button', { name: '修改2024-10汇率', exact: true })).toContainText(
    '1 MYR = 2.0000 CNY',
  );
  await mkdir('docs/screenshots', { recursive: true });
  await page.getByRole('region', { name: '月度汇率管理' }).screenshot({
    path: `docs/screenshots/monthly-rates-settings-${info.project.name}.png`,
    animations: 'disabled',
  });
  const after = await page.evaluate(
    async () =>
      new Promise<string>((resolve, reject) => {
        const request = indexedDB.open('qingji-ledger');
        request.onsuccess = () => {
          const db = request.result,
            tx = db.transaction(['accounts', 'ledgerEntries', 'transactions']);
          const data: unknown[] = [];
          for (const store of ['accounts', 'ledgerEntries', 'transactions']) {
            const r = tx.objectStore(store).getAll();
            r.onsuccess = () => data.push(r.result);
          }
          tx.oncomplete = () => {
            db.close();
            resolve(JSON.stringify(data));
          };
          tx.onerror = () => reject(tx.error);
        };
        request.onerror = () => reject(request.error);
      }),
  );
  expect(after).toBe(before);
  await page.goto('/#/statistics?tab=analysis&period=month&date=2024-10-01');
  await expect(page.getByTestId('analytics-expense')).toHaveText('¥304.00');
  await expect(page.getByTestId('month-rate-value')).toHaveText('2.0000');
  await page.goto('/#/statistics?tab=report&month=2024-09');
  await expect(page.getByTestId('analytics-expense')).toHaveText('¥170.00');
  await expect(page.getByTestId('month-rate-value')).toHaveText('1.7000');
  await page.getByLabel('报告月份').fill('2024-10');
  await expect(page.getByTestId('analytics-expense')).toHaveText('¥304.00');
  await page.locator('.analytics-metrics').screenshot({
    path: `docs/screenshots/monthly-rates-report-${info.project.name}.png`,
    animations: 'disabled',
  });
  await page.goto('/#/home');
  await page.getByRole('button', { name: '上个月', exact: true }).click();
  await expect(page.getByTestId('monthly-expense')).toHaveText('¥304.00');
  await page.goto('/#/statistics?tab=analysis&period=month&date=2024-10-01');
  await page.setViewportSize({ width: 390, height: 844 });
  const a = await page.getByTestId('analytics-surplus').boundingBox(),
    b = await page.getByTestId('month-rate-value').boundingBox();
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(1);
  expect(b!.x).toBeGreaterThan(a!.x);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.statistics-tabs a').first()).toHaveCSS(
    'background-color',
    'rgb(28, 30, 36)',
  );
  await page.getByRole('region', { name: '真实统计概览' }).screenshot({
    path: `docs/screenshots/monthly-rates-analysis-${info.project.name}.png`,
    animations: 'disabled',
  });
});

test('全年按月相加并可查看各月汇率，未设置月份明确提示且手机不溢出', async ({ page }) => {
  await seedStage5(page);
  await page.getByLabel('统计币种').selectOption('CNY');
  await page.getByRole('button', { name: '年', exact: true }).click();
  await expect(page.getByTestId('analytics-expense')).toHaveText('¥453.90');
  await page.getByRole('button', { name: '按各月汇率', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('2024-10');
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(12);
  await page.getByRole('button', { name: '关闭弹窗', exact: true }).click();
  await page.getByRole('button', { name: '月', exact: true }).click();
  await page.getByLabel('统计月份').fill('2023-01');
  await expect(page.getByTestId('month-rate-value')).toHaveText('未设置');
  await page.getByRole('link', { name: '设置汇率', exact: true }).click();
  await expect(page.getByLabel('汇率月份')).toHaveValue('2023-01');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});
