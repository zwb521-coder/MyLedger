import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function account(page: Page, name: string, currency = 'MYR') {
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '添加账户', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('账户名称', { exact: true }).fill(name);
  await dialog.getByLabel('账户币种', { exact: true }).selectOption(currency);
  await dialog.getByLabel(`初始余额（${currency}）`, { exact: true }).fill('1000');
  await dialog.getByLabel('余额生效日期').fill('2000-01-01');
  await dialog.getByRole('button', { name: '保存账户' }).click();
  await expect(dialog).not.toBeVisible();
  return page.url().split('/').at(-1)!;
}
async function entry(
  page: Page,
  id: string,
  date: string,
  amount: string,
  note: string,
  currency = 'MYR',
) {
  await page.goto(`/#/entry?date=${date}`);
  await page.getByLabel('付款账户', { exact: true }).selectOption(id);
  await page.getByLabel(`金额（${currency}）`, { exact: true }).fill(amount);
  await page
    .getByRole('button', { name: currency === 'MYR' ? '餐饮' : '购物', exact: true })
    .click();
  await expect(page.getByLabel('交易日期和时间')).toHaveValue(new RegExp(`^${date}T`));
  await page.getByLabel('备注（可选）').fill(note);
  await page.getByRole('button', { name: '保存交易', exact: true }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
  return page.url();
}
async function seed(page: Page) {
  const myr = await account(page, 'Maybank');
  const cny = await account(page, '中国银行卡', 'CNY');
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '设置汇率以计算总资产' }).click();
  await page.getByRole('dialog').getByLabel('1 MYR = 多少 CNY？').fill('1.7');
  await page.getByRole('button', { name: '确认汇率', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const first = await entry(page, myr, '2024-02-28', '15', '午餐 Lunch');
  const second = await entry(page, cny, '2024-02-29', '170', '中文网购 Shopping', 'CNY');
  await page.goto('/#/bills');
  await page.getByLabel('账单月份').fill('2024-02');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 2 笔');
  return { myr, cny, first, second };
}
async function filters(page: Page) {
  await page.getByRole('button', { name: /^筛选账单/ }).click();
  return page.getByRole('dialog', { name: '筛选账单' });
}
async function calendar(page: Page, month = '2024-02') {
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('link', { name: '统计', exact: true })
    .click();
  await page.getByRole('tab', { name: '日历', exact: true }).click();
  await page.getByLabel('日历月份').fill(month);
  await expect(page.locator('.calendar')).toBeVisible();
}

test('账单和统计不显示独立收支卡片，日期明细正确且刷新保留记录', async ({ page }) => {
  await seed(page);
  await expect(page.getByRole('region', { name: '2024年2月29日星期四' })).toBeVisible();
  await expect(page.getByRole('region', { name: '账单收支合计' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '2024年2月29日星期四' })).toContainText('RM100.00');
  await expect(page.locator('.transaction-list').first()).toContainText('¥170.00');
  await expect(page.locator('.calendar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '日历', exact: true })).toHaveCount(0);
  await calendar(page);
  await expect(page.getByRole('region', { name: '账单收支合计' })).toHaveCount(0);
  await page.getByRole('button', { name: /^2024-02-28，/ }).click();
  await expect(page.getByTestId('calendar-day-total')).toContainText('RM15.00');
  await expect(page.locator('.transaction-list')).toHaveCount(1);
  await expect(page.locator('.transaction-list')).toContainText('午餐 Lunch');
  await page.reload();
  await page.getByLabel('日历月份').fill('2024-02');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 2 笔');
});
test('账单和统计日历独立保留查询，日历详情编辑后仍返回原选日', async ({ page }) => {
  await seed(page);
  await page.getByRole('searchbox').fill('Lunch');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  await calendar(page);
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 2 笔');
  await page.getByRole('button', { name: /^2024-02-29，/ }).click();
  await page.getByRole('searchbox').fill('Shopping');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  await page.getByRole('navigation').getByRole('link', { name: '账单', exact: true }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('Lunch');
  await expect(page.getByLabel('账单月份')).toHaveValue('2024-02');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  await page.getByRole('navigation').getByRole('link', { name: '统计', exact: true }).click();
  await page.getByRole('tab', { name: '日历', exact: true }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('Shopping');
  await expect(page.getByRole('button', { name: /^2024-02-29，/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.locator('.transaction-list a').click();
  await expect(page.getByRole('link', { name: '返回日历' })).toHaveAttribute(
    'href',
    '#/statistics?tab=calendar',
  );
  await page.getByRole('link', { name: '编辑交易' }).click();
  await page.getByRole('link', { name: '取消编辑' }).click();
  await expect(page.getByRole('link', { name: '返回日历' })).toBeVisible();
  await page.getByRole('link', { name: '编辑交易' }).click();
  await page.getByLabel('金额（CNY）', { exact: true }).fill('340');
  await page.getByRole('button', { name: '保存修改' }).click();
  await page.getByRole('link', { name: '返回日历' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('统计');
  await expect(page.getByRole('searchbox')).toHaveValue('Shopping');
  await expect(page.getByRole('button', { name: /^2024-02-29，/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByTestId('calendar-day-total')).toContainText('RM200.00');
});
test('全年视图涵盖年初年末、跨年切换、月份明细、筛选与金额隐私', async ({ page }) => {
  test.setTimeout(60000);
  const { myr } = await seed(page);
  await entry(page, myr, '2024-01-01', '3', '年初');
  await entry(page, myr, '2024-12-31', '2', '年末');
  await entry(page, myr, '2025-01-01', '7', '下一年');
  await page.goto('/#/settings/monthly-rates');
  for (const month of ['2024-01', '2024-12', '2025-01']) {
    await page.getByRole('button', { name: `设置${month}汇率`, exact: true }).click();
    await page.getByLabel('1 MYR 等于多少 CNY').fill('1.7');
    await page.getByRole('button', { name: '保存本月汇率', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await calendar(page);
  await page.getByRole('button', { name: '全年', exact: true }).click();
  await expect(page.getByLabel('统计年份')).toHaveValue('2024');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 4 笔');
  await expect(page.locator('.year-table tbody tr')).toHaveCount(12);
  await expect(page.getByTestId('year-total-expense')).toHaveText('RM120.00');
  await expect(page.getByTestId('year-month-2024-01')).toContainText('RM3.00');
  await expect(page.getByTestId('year-month-2024-02')).toContainText('RM115.00');
  await expect(page.getByTestId('year-month-2024-12')).toContainText('RM2.00');
  await page.getByLabel('日历显示币种').selectOption('CNY');
  await expect(page.getByTestId('year-total-expense')).toHaveText('¥204.00');
  await expect(page.getByTestId('year-month-2024-02')).toContainText('¥195.50');
  await page.getByLabel('日历显示币种').selectOption('MYR');
  await page.getByRole('button', { name: '统计上一年' }).click();
  await expect(page.getByTestId('history-count')).toHaveText('匹配 0 笔');
  await expect(page.getByTestId('year-total-expense')).toHaveText('RM0.00');
  await page.getByRole('button', { name: '统计下一年' }).click();
  await expect(page.getByLabel('统计年份')).toHaveValue('2024');
  await page.getByLabel('统计年份').fill('2025');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  await expect(page.getByTestId('year-total-expense')).toHaveText('RM7.00');
  await page.getByLabel('统计年份').fill('2024');
  await page.getByRole('button', { name: '查看2024年2月明细' }).click();
  await expect(page.getByLabel('日历月份')).toHaveValue('2024-02');
  await expect(page.locator('.calendar-day')).toHaveCount(29);
  await expect(page.getByTestId('history-count')).toHaveText('匹配 2 笔');
  await page.getByRole('button', { name: '全年', exact: true }).click();
  await page.getByRole('searchbox').fill('Shopping');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  await expect(page.getByTestId('year-total-expense')).toHaveText('RM100.00');
  await expect(page.locator('.year-table tfoot th')).toHaveText('筛选合计');
  await page.getByRole('navigation').getByRole('link', { name: '账单', exact: true }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await expect(page.locator('.history-query-card .history-explanation')).not.toHaveAttribute(
    'open',
  );
  await page.getByRole('navigation').getByRole('link', { name: '统计', exact: true }).click();
  await page.getByRole('tab', { name: '日历', exact: true }).click();
  await expect(page.getByLabel('统计年份')).toHaveValue('2024');
  await expect(page.getByRole('searchbox')).toHaveValue('Shopping');
  await page.setViewportSize({ width: 320, height: 844 });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await page.getByRole('button', { name: '隐藏金额', exact: true }).click();
  await expect(page.getByTestId('year-total-expense')).toHaveText('••••');
  await expect(page.getByTestId('year-month-2024-02')).not.toContainText('100.00');
});
test('防抖关键词支持中英文、分类、账户和清除无结果', async ({ page }) => {
  await seed(page);
  const search = page.getByRole('searchbox', { name: '搜索账单' });
  for (const word of ['lUnCh', '餐饮', 'Maybank']) {
    await search.fill(word);
    await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
    await expect(page.locator('.transaction-list')).toContainText('午餐 Lunch');
  }
  await search.fill('网购');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  await expect(page.locator('.transaction-list')).toContainText('中文网购');
  await search.fill('不存在的账单');
  await expect(page.getByRole('heading', { name: '没有找到符合条件的账单' })).toBeVisible();
  await page.getByRole('button', { name: '清除搜索条件' }).click();
  await expect(page.getByTestId('history-count')).toHaveText('匹配 2 笔');
});
test('组合筛选、金额与日期校验、取消不会清掉已应用条件', async ({ page }) => {
  await seed(page);
  let dialog = await filters(page);
  await dialog.getByLabel('最低金额', { exact: true }).fill('100');
  await dialog.getByLabel('最高金额', { exact: true }).fill('10');
  await dialog.getByRole('button', { name: '应用筛选' }).click();
  await expect(dialog.getByRole('alert')).toContainText('最低金额不能大于');
  await dialog.getByLabel('最低金额', { exact: true }).fill('100');
  await dialog.getByLabel('最高金额', { exact: true }).fill('200');
  await dialog.getByLabel('金额筛选币种').selectOption('CNY');
  await dialog.getByRole('checkbox', { name: '支出', exact: true }).check();
  await dialog.getByRole('checkbox', { name: '中国银行卡 · CNY' }).check();
  await dialog.getByRole('checkbox', { name: '购物（支出）' }).check();
  await dialog.getByRole('button', { name: '应用筛选' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  dialog = await filters(page);
  await dialog.getByLabel('开始日期').fill('2024-03-01');
  await dialog.getByRole('button', { name: '应用筛选' }).click();
  await expect(dialog.getByRole('alert')).toContainText('开始日期不能晚于');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  await page.getByRole('button', { name: '清除全部', exact: true }).click();
  await expect(page.getByTestId('history-count')).toHaveText('匹配 2 笔');
  dialog = await filters(page);
  await dialog.getByRole('button', { name: '本月', exact: true }).click();
  await dialog.getByRole('button', { name: '应用筛选' }).click();
  const current = await page.evaluate(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  await expect(page.getByLabel('账单月份')).toHaveValue(current);
});
test('排序切换与币种切换不修改原币，返回详情保留搜索条件', async ({ page }) => {
  const { first } = await seed(page);
  await page.getByLabel('交易排序').selectOption('smallest');
  await expect(page.locator('.transaction-list').first()).toContainText('午餐');
  await page.getByLabel('交易排序').selectOption('largest');
  await expect(page.locator('.transaction-list').first()).toContainText('中文网购');
  await page.getByLabel('账单显示币种').selectOption('CNY');
  await expect(page.getByLabel('账单显示币种')).toHaveValue('CNY');
  await expect(page.locator('.transaction-list').filter({ hasText: '午餐' })).toContainText(
    'RM15.00',
  );
  await page.getByRole('searchbox').fill('午餐');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  await page.locator(`a[href="${new URL(first).hash}"]`).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
  await page.getByRole('link', { name: '返回账单', exact: true }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('午餐');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
});
test('闰年日历、跨年导航及选中历史日期快捷补记使用同一记账服务', async ({ page }) => {
  await account(page, '补记账户');
  await calendar(page);
  await expect(page.locator('.calendar-day')).toHaveCount(29);
  await page.getByRole('button', { name: /^2024-02-29，/ }).click();
  await page.getByRole('link', { name: '补记这一天' }).click();
  await expect(page.getByLabel('交易日期和时间')).toHaveValue(/^2024-02-29T/);
  await page.getByLabel('金额（MYR）', { exact: true }).fill('12.34');
  await page.getByRole('button', { name: '餐饮', exact: true }).click();
  await page.getByRole('button', { name: '保存交易' }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toContainText('2024-02-29');
  await page.getByRole('link', { name: '返回日历', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('统计');
  await expect(page.getByRole('button', { name: /^2024-02-29，/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByTestId('calendar-day-total')).toContainText('RM12.34');
  await page.getByLabel('日历月份').fill('2026-01');
  await page.getByRole('button', { name: '日历上个月' }).click();
  await expect(page.getByLabel('日历月份')).toHaveValue('2025-12');
  await page.getByRole('button', { name: '日历下个月' }).click();
  await expect(page.getByLabel('日历月份')).toHaveValue('2026-01');
});
test('编辑删除联动日历及列表，归档账户历史仍可筛选', async ({ page }) => {
  const { cny, first } = await seed(page);
  await page.goto(first);
  await page.getByRole('link', { name: '编辑交易' }).click();
  await page.getByLabel('金额（MYR）', { exact: true }).fill('20');
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
  await page.getByRole('link', { name: '返回账单', exact: true }).click();
  await expect(page.getByRole('region', { name: '2024年2月28日星期三' })).toContainText('RM20.00');
  await calendar(page);
  await page.getByRole('button', { name: /^2024-02-28，/ }).click();
  await expect(page.getByTestId('calendar-day-total')).toContainText('RM20.00');
  await page.locator('.transaction-list a').click();
  await page.getByRole('button', { name: '删除交易', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(page.getByTestId('calendar-day-total')).toContainText('RM0.00');
  await expect(page.locator('.transaction-list')).toHaveCount(0);
  await page.goto(`/#/accounts/${cny}`);
  await page.getByRole('button', { name: '归档账户', exact: true }).click();
  await page.getByRole('button', { name: '继续归档' }).click();
  await page.goto('/#/bills');
  const dialog = await filters(page);
  await dialog.getByRole('checkbox', { name: '中国银行卡 · CNY（归档）' }).check();
  await dialog.getByRole('button', { name: '应用筛选' }).click();
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
});
test('真实余额调整进入历史详情但不计消费', async ({ page }) => {
  const id = await account(page, '核对账户');
  await page.getByRole('button', { name: '核对余额', exact: true }).click();
  await page.getByRole('dialog').getByLabel('银行或钱包实际余额').fill('990');
  await page.getByRole('button', { name: '确认核对并保存' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.goto('/#/bills');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  await expect(page.locator('.history-day-heading')).toContainText('RM0.00');
  await page.locator('.history-adjustment a').click();
  await expect(page.getByRole('region', { name: '余额调整详情' })).toContainText('−RM10.00');
  await expect(page.getByRole('link', { name: '前往账户核对余额' })).toHaveAttribute(
    'href',
    `#/accounts/${id}`,
  );
});
test('窄屏深浅色日历及筛选面板无横向溢出，金额隐私涵盖日历', async ({ page }) => {
  await seed(page);
  await calendar(page);
  await page.setViewportSize({ width: 320, height: 844 });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('.calendar')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const dialog = await filters(page);
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
  }
  await page.getByRole('button', { name: '隐藏金额', exact: true }).click();
  await expect(page.getByRole('button', { name: /^2024-02-28，/ })).toHaveAccessibleName(
    /金额已隐藏/,
  );
});

test('旧记录缺少可选字段仍可读，异常交易被隔离而非清除', async ({ page }) => {
  await seed(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('qingji-ledger');
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction('transactions', 'readwrite'),
            store = tx.objectStore('transactions');
          const all = store.getAll();
          all.onsuccess = () => {
            const legacy = all.result[0];
            delete legacy.note;
            delete legacy.localDateTime;
            delete legacy.statisticsRate;
            store.put(legacy);
            store.add({
              ...legacy,
              id: 'corrupt-test-only',
              groupId: 'corrupt-test-only',
              amountMinor: 'NaN',
            });
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      }),
  );
  await page.reload();
  await page.getByLabel('账单月份').fill('2024-02');
  await expect(page.getByText('1 笔旧交易字段不完整', { exact: false })).toBeVisible();
  await expect(page.getByTestId('history-count')).toHaveText('匹配 2 笔');
  expect(await page.evaluate(async () => (await indexedDB.databases())[0].version)).toBe(8);
  await calendar(page);
  await page.getByRole('button', { name: /^2024-02-29，/ }).click();
  await expect(page.getByTestId('calendar-day-total')).toContainText('RM100.00');
});

test('范围读取失败有重试且不显示旧结果，快速切月只显示最后一次请求', async ({ page }) => {
  await seed(page);
  await page.evaluate(() => {
    const original = IDBIndex.prototype.getAll;
    let failed = false;
    IDBIndex.prototype.getAll = function (...args: Parameters<IDBIndex['getAll']>) {
      if (!failed && this.name === 'businessDate' && this.objectStore.name === 'transactions') {
        failed = true;
        throw new DOMException('Injected read failure', 'UnknownError');
      }
      return original.apply(this, args);
    };
  });
  await page.getByLabel('账单月份').fill('2024-03');
  await expect(page.getByRole('button', { name: '重试读取账单' })).toBeVisible();
  await expect(page.getByTestId('history-count')).toHaveCount(0);
  await page.getByRole('button', { name: '重试读取账单' }).click();
  await expect(page.getByTestId('history-count')).toHaveText('匹配 0 笔');
  await page.getByLabel('账单月份').fill('2024-02');
  await page.getByLabel('账单月份').fill('2024-03');
  await page.getByLabel('账单月份').fill('2024-02');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 2 笔');
});

test('大量账单分页限制 DOM 数量，防抖搜索定位范围内记录', async ({ page }) => {
  test.setTimeout(60000);
  await seed(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('qingji-ledger');
        open.onsuccess = () => {
          const db = open.result,
            tx = db.transaction('transactions', 'readwrite'),
            store = tx.objectStore('transactions');
          const all = store.getAll();
          all.onsuccess = () => {
            const template = all.result[0];
            for (let index = 0; index < 1200; index++)
              store.add({
                ...template,
                id: `page-test-${index}`,
                groupId: `page-test-${index}`,
                note: index === 1199 ? '唯一分页目标 Needle' : `隔离分页测试 ${index}`,
              });
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      }),
  );
  await page.reload();
  await page.getByLabel('账单月份').fill('2024-02');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1202 笔');
  await expect(page.locator('.transaction-list > li')).toHaveCount(50);
  await page.getByRole('button', { name: '显示更多交易' }).click();
  await expect(page.locator('.transaction-list > li')).toHaveCount(100);
  await page.getByRole('searchbox').fill('nEeDlE');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  await expect(page.locator('.transaction-list')).toContainText('唯一分页目标');
});
