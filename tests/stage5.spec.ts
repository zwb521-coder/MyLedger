import { expect, test } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';
import { seedStage5 } from './stage5-fixture';

async function capture(page: Page, name: string, info: TestInfo) {
  if (!process.env.CAPTURE_STAGE5) return;
  await mkdir('docs/screenshots', { recursive: true });
  const text = await page.locator('.preview-notice strong').textContent();
  await page.locator('.preview-notice strong').evaluate((node) => {
    node.textContent = '第五阶段验收 · 隔离测试数据';
  });
  await page.screenshot({
    path: `docs/screenshots/stage5-${name}-${info.project.name}.png`,
    fullPage: true,
    animations: 'disabled',
    scale: 'css',
    style:
      '[aria-label="主导航"] { visibility:hidden!important; } .save-toast { visibility:hidden!important; }',
  });
  await page.locator('.preview-notice strong').evaluate((node, value) => {
    node.textContent = value;
  }, text);
}

test('真实周月年统计排除转移本金，手续费一次，环形分类与退款正确，图表复用账单筛选', async ({
  page,
}, info) => {
  await seedStage5(page);
  await expect(page.getByTestId('analytics-income')).toHaveText('RM500.00');
  await expect(page.getByTestId('analytics-consumption')).toHaveText('RM207.00');
  await expect(page.getByTestId('analytics-refunds')).toHaveText('RM40.00');
  await expect(page.getByTestId('analytics-expense')).toHaveText('RM167.00');
  await expect(page.getByTestId('analytics-surplus')).toHaveText('RM333.00');
  await capture(page, 'analysis', info);
  await expect(page.getByRole('region', { name: '消费分类统计' })).toContainText('手续费');
  await page.locator('.category-stat-row').filter({ hasText: '餐饮' }).click();
  await expect(page.getByTestId('history-count')).toHaveText('匹配 2 笔');
  await expect(page.locator('.transaction-list')).toHaveCount(2);
  await page.goBack();
  await expect(page.getByTestId('analytics-expense')).toHaveText('RM167.00');
  await page.getByRole('button', { name: '周', exact: true }).click();
  await page.getByLabel('统计周日期').fill('2024-10-10');
  await expect(page.getByTestId('analytics-expense')).toHaveText('−RM35.00');
  await page.getByRole('button', { name: /2024-10-10，收入/ }).click();
  await expect(page.locator('.trend-detail')).toContainText('−RM40.00');
  await page.getByRole('link', { name: '查看这段时间的账单' }).click();
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  await expect(page.locator('.transaction-list')).toContainText('退款');
  await page.goto('/#/statistics?tab=analysis&period=year&date=2024-01-01');
  await expect(page.getByTestId('analytics-expense')).toHaveText('RM267.00');
  await page.getByRole('button', { name: '统计下一期' }).click();
  await expect(page.getByTestId('analytics-expense')).toHaveText('RM0.00');
  await expect(page.getByRole('region', { name: '收支趋势统计' })).toContainText('没有可绘制');
});

test('总预算和分类预算持久化、80%提醒、独立复制、首页联动及旧编辑保护', async ({ page }, info) => {
  await seedStage5(page);
  await page.goto('/#/statistics?tab=budget&month=2024-10');
  await page.getByRole('button', { name: '设置预算', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置月度预算' });
  await dialog.getByLabel('月度总预算', { exact: true }).fill('200');
  await dialog.getByLabel('餐饮预算', { exact: true }).fill('60');
  await dialog.getByLabel('购物预算', { exact: true }).fill('100');
  await dialog.getByRole('button', { name: '保存预算', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId('budget-total')).toContainText('接近上限');
  await expect(page.getByTestId('budget-total')).toContainText('83.5%');
  await expect(page.getByTestId('budget-total')).toContainText('RM33.00');
  await expect(page.getByTestId('budget-expense-0')).toContainText('已达上限');
  await capture(page, 'budget', info);
  await page.goto('/#/home');
  await page.getByRole('button', { name: '上个月', exact: true }).click();
  await expect(page.getByTestId('budget-total')).toContainText('RM167.00');
  await page.goto('/#/statistics?tab=budget&month=2024-11');
  await expect(page.getByText('尚未设置本月预算。按月独立，不结转余额。')).toBeVisible();
  await page.getByRole('button', { name: '设置预算', exact: true }).click();
  await dialog.getByRole('button', { name: '沿用上个月配置' }).click();
  await expect(dialog.getByLabel('月度总预算', { exact: true })).toHaveValue('200.00');
  await dialog.getByRole('button', { name: '保存预算', exact: true }).click();
  await expect(page.getByTestId('budget-total')).toContainText('已用 RM0.00');
  await page.goto('/#/statistics?tab=budget&month=2024-10');
  await page.getByRole('button', { name: '编辑预算', exact: true }).click();
  await dialog.getByLabel('月度总预算', { exact: true }).fill('400');
  await dialog.getByRole('button', { name: '保存预算', exact: true }).click();
  await page.goto('/#/statistics?tab=budget&month=2024-11');
  await page.reload();
  await expect(page.getByTestId('budget-total')).toContainText('RM200.00');
  await expect(page.getByTestId('budget-total')).not.toContainText('RM400.00');
  await page.goto('/#/bills/expense-oct');
  await page.getByRole('button', { name: '删除交易', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(page).toHaveURL(/#\/bills$/);
  await page.goto('/#/statistics?tab=budget&month=2024-10');
  await expect(page.getByTestId('budget-expense-0')).toContainText('−RM40.00');
  await expect(page.getByTestId('budget-expense-0')).toContainText('退款净额');
  await expect(page.getByTestId('budget-expense-0').locator('.budget-track i')).toHaveCSS(
    'width',
    '0px',
  );
});

test('预算零额度、负净支出、保存失败可重试，旧窗口不能覆盖新版本', async ({ page }) => {
  await seedStage5(page);
  await page.goto('/#/statistics?tab=budget&month=2024-10');
  await page.getByRole('button', { name: '设置预算', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('月度总预算', { exact: true }).fill('0');
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    let failed = false;
    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore['put']>) {
      if (!failed && this.name === 'budgets') {
        failed = true;
        throw new DOMException('Injected write failure', 'QuotaExceededError');
      }
      return original.apply(this, args);
    };
  });
  await dialog.getByRole('button', { name: '保存预算', exact: true }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByLabel('月度总预算', { exact: true })).toHaveValue('0');
  await dialog.getByRole('button', { name: '保存预算', exact: true }).click();
  await expect(page.getByTestId('budget-total')).toContainText('已超支');
  await expect(page.getByTestId('budget-total')).toContainText('预算为0');
  await page.getByRole('button', { name: '编辑预算', exact: true }).click();
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('qingji-ledger');
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction('budgets', 'readwrite'),
            store = tx.objectStore('budgets'),
            read = store.get('budget:2024-10');
          read.onsuccess = () =>
            store.put({ ...read.result, totalBudget: '30000', version: read.result.version + 1 });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      }),
  );
  await dialog.getByLabel('月度总预算', { exact: true }).fill('500');
  await dialog.getByRole('button', { name: '保存预算', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('其他页面');
});

test('统计统一月度汇率，缺少依据不伪造合计，设置后首页与日历一致', async ({ page }) => {
  await seedStage5(page, null);
  await expect(page.getByTestId('analytics-expense')).toHaveText('RM67.00');
  await expect(page.getByText('1 笔交易缺少换算依据', { exact: false })).toBeVisible();
  await expect(page.getByLabel('统计换算口径')).toHaveCount(0);
  await page.goto('/#/settings/monthly-rates');
  await page.getByRole('button', { name: '设置2024-10汇率', exact: true }).click();
  await page.getByLabel('1 MYR 等于多少 CNY').fill('1.7');
  await page.getByRole('button', { name: '保存本月汇率', exact: true }).click();
  await page.goto('/#/statistics?tab=analysis&period=month&date=2024-10-01');
  await expect(page.getByTestId('analytics-expense')).toHaveText('RM167.00');
  await page.getByLabel('统计币种').selectOption('CNY');
  await expect(page.getByTestId('analytics-expense')).toHaveText('¥283.90');
  await page.goto('/#/home');
  await page.getByRole('button', { name: '上个月', exact: true }).click();
  await expect(page.getByTestId('monthly-expense')).toHaveText('¥283.90');
  await page.goto('/#/statistics?tab=calendar');
  await page.getByLabel('日历月份').fill('2024-10');
  await page.getByRole('button', { name: /^2024-10-10，/ }).click();
  await expect(page.getByTestId('calendar-day-total')).toContainText('−¥68.00');
});

test('月报自动登记、环比和总结准确，历史编辑删除后预算及月报立即更新', async ({ page }) => {
  await seedStage5(page);
  await expect(page.getByRole('link', { name: '2024-10 月报已就绪', exact: true })).toHaveCount(0);
  await expect(page.getByText('根据实时账本计算，可随时重看。', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: '月报', exact: true }).click();
  await expect(page.getByLabel('报告月份')).toHaveValue('2024-10');
  await expect(page.getByTestId('analytics-expense')).toHaveText('RM167.00');
  await expect(page.getByTestId('report-summary')).toContainText('增加');
  await expect(page.getByTestId('report-summary')).not.toContainText('未超出');
  await expect(page.locator('.report-comparisons')).toContainText('67.0%');
  await page.goto('/#/bills/expense-oct');
  await page.getByRole('link', { name: '编辑交易' }).click();
  await page.getByLabel('金额（MYR）', { exact: true }).fill('200');
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toContainText('RM200.00');
  await page.goto('/#/statistics?tab=report&month=2024-10');
  await expect(page.getByTestId('analytics-expense')).toHaveText('RM267.00');
  await page.goto('/#/bills/expense-oct');
  await page.getByRole('button', { name: '删除交易', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(page).toHaveURL(/#\/bills$/);
  await page.goto('/#/statistics?tab=report&month=2024-10');
  await page.reload();
  await expect(page.getByTestId('analytics-expense')).toHaveText('RM67.00');
  await expect(page.getByTestId('report-summary')).toContainText('减少');
  expect(
    await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const open = indexedDB.open('qingji-ledger');
          open.onsuccess = () => {
            const db = open.result,
              tx = db.transaction('monthlyReports'),
              request = tx.objectStore('monthlyReports').count();
            request.onsuccess = () => {
              resolve(request.result);
              db.close();
            };
          };
        }),
    ),
  ).toBe(1);
});

test('PNG导出完整且可下载，生成失败提示，隐私改变后不保留旧完整金额图片', async ({
  page,
}, info) => {
  await seedStage5(page);
  await page.goto('/#/statistics?tab=budget&month=2024-10');
  await page.getByRole('button', { name: '设置预算', exact: true }).click();
  await page.getByRole('dialog').getByLabel('月度总预算', { exact: true }).fill('200');
  await page.getByRole('dialog').getByLabel('餐饮预算', { exact: true }).fill('60');
  await page.getByRole('dialog').getByRole('button', { name: '保存预算', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.getByRole('tab', { name: '月报', exact: true }).click();
  await page.emulateMedia({
    colorScheme: info.project.name === 'webkit-iphone' ? 'dark' : 'light',
  });
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    let failed = false;
    HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
      if (!failed) {
        failed = true;
        callback(null);
        return;
      }
      original.call(this, callback, ...args);
    };
  });
  await page.getByRole('button', { name: '生成 PNG 图片', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('PNG 生成失败');
  await page.getByRole('button', { name: '生成 PNG 图片', exact: true }).click();
  await expect(page.getByRole('link', { name: '下载 PNG', exact: true })).toBeVisible();
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('link', { name: '下载 PNG', exact: true }).click();
  const download = await downloadEvent;
  if (process.env.CAPTURE_STAGE5)
    await download.saveAs(`docs/screenshots/stage5-report-export-${info.project.name}.png`);
  const path = await download.path();
  expect(path).toBeTruthy();
  const bytes = await readFile(path!);
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect(bytes.readUInt32BE(16)).toBeGreaterThanOrEqual(500);
  expect(bytes.readUInt32BE(20)).toBeGreaterThan(1000);
  await capture(page, 'report', info);
  await page.getByRole('button', { name: '隐藏金额', exact: true }).click();
  await expect(page.getByRole('link', { name: '下载 PNG', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('report-summary')).toContainText('已隐藏');
  await page.getByRole('button', { name: '生成 PNG（隐藏金额）', exact: true }).click();
  await expect(page.getByRole('link', { name: '下载 PNG', exact: true })).toHaveAttribute(
    'download',
    /金额隐藏/,
  );
  if (process.env.CAPTURE_STAGE5) {
    const next = page.waitForEvent('download');
    await page.getByRole('link', { name: '下载 PNG', exact: true }).click();
    await (await next).saveAs(`docs/screenshots/stage5-report-masked-${info.project.name}.png`);
  }
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true }),
  );
  await page.getByRole('button', { name: '系统分享', exact: true }).click();
  await expect(
    page.getByText(/此浏览器不支持文件分享|系统分享不可用|已取消分享|系统分享操作已完成/),
  ).toBeVisible();
});

test('手机深浅色下预算、图表、报告无横向溢出，隐私隐藏图表及金额', async ({ page }, info) => {
  await seedStage5(page);
  await page.setViewportSize({ width: 320, height: 844 });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const tab of ['analysis', 'budget', 'report', 'calendar']) {
      await page.goto(`/#/statistics?tab=${tab}&month=2024-10&period=month&date=2024-10-01`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      if (info.project.name === 'webkit-iphone')
        await capture(page, `${tab}-320-${colorScheme}`, info);
    }
  }
  await page.goto('/#/statistics?tab=analysis&period=month&date=2024-10-01');
  await page.getByRole('button', { name: '隐藏金额', exact: true }).click();
  await expect(page.getByTestId('analytics-income')).toHaveText('••••');
  await expect(page.locator('.donut-chart')).toHaveCount(0);
  await expect(page.locator('.chart-scroller')).toHaveCount(0);
});
