import { expect, test } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { seedStage5 } from './stage5-fixture';
import type { LedgerBackup } from '../src/domain/backup';

async function createRule(page: Page, date = '2024-10-15', frequency = 'monthly') {
  await page.goto('/#/settings/recurring');
  await page.getByRole('button', { name: '创建周期账单', exact: true }).click();
  const form = page.getByRole('dialog', { name: '创建周期账单', exact: true });
  await form.getByLabel('名称', { exact: true }).fill('手机套餐');
  await form.getByLabel('预计金额', { exact: true }).fill('45');
  await form.getByLabel('扣款账户', { exact: true }).selectOption('a');
  await form.getByLabel('开始日期', { exact: true }).fill(date);
  await form.getByLabel('重复周期', { exact: true }).selectOption(frequency);
  await form.getByRole('button', { name: '保存周期规则' }).click();
  await expect(form).not.toBeVisible();
}
async function pay(page: Page, amount: string, date: string) {
  const modal = page.getByRole('dialog', { name: '确认周期付款' });
  await modal.getByLabel('实际支付金额', { exact: true }).fill(amount);
  await modal.getByLabel('实际付款日期', { exact: true }).fill(date);
  await modal.getByRole('button', { name: '确认已支付', exact: true }).click();
  await expect(modal).not.toBeVisible();
}
async function backup(page: Page): Promise<LedgerBackup> {
  await page.goto('/#/settings/data');
  await page.getByRole('button', { name: '导出完整备份', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '导出文件' });
  const event = page.waitForEvent('download');
  await dialog.getByRole('link', { name: '下载文件', exact: true }).click();
  const download = await event;
  expect(download.suggestedFilename()).toMatch(/^ledger-backup-.*\.json$/);
  const content = await readFile((await download.path())!, 'utf8');
  await dialog.getByRole('button', { name: '关闭弹窗' }).click();
  return JSON.parse(content);
}
async function choose(page: Page, value: unknown) {
  await page.getByLabel('选择 JSON 备份', { exact: true }).setInputFiles({
    name: 'ledger-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)),
  });
}
async function merge(page: Page) {
  await page.getByRole('button', { name: '检查完毕，继续恢复' }).click();
  await page
    .getByRole('dialog', { name: '确认合并恢复' })
    .getByRole('button', { name: '确认合并恢复' })
    .click();
  await expect(page.getByRole('region', { name: '恢复预览' })).not.toBeVisible();
}
async function newExpense(page: Page, note: string) {
  await page.goto('/#/entry');
  await page.getByLabel('付款账户', { exact: true }).selectOption('a');
  await page.getByLabel('金额（MYR）', { exact: true }).fill('15');
  await page
    .getByRole('group', { name: '选择分类' })
    .getByRole('button', { name: '餐饮', exact: true })
    .click();
  await page.locator('details').filter({ hasText: '日期、时间和备注' }).locator('summary').click();
  await page.getByLabel('备注（可选）', { exact: true }).fill(note);
  await page.getByRole('button', { name: '保存交易', exact: true }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
}
async function capture(page: Page, name: string, info: TestInfo) {
  if (!process.env.CAPTURE_STAGE6) return;
  await mkdir('docs/screenshots', { recursive: true });
  await page.locator('.preview-notice strong').evaluate((n) => {
    n.textContent = '第六阶段验收 · 隔离测试数据';
  });
  await page.screenshot({
    path: `docs/screenshots/stage6-${name}-${info.project.name}.png`,
    fullPage: (await page.locator('dialog[open]').count()) === 0,
    animations: 'disabled',
    scale: 'css',
    style:
      '[aria-label="主导航"], .skip-link { visibility: hidden!important; } .save-toast { visibility: hidden!important; }',
  });
}

test('周期创建不扣款，确认付款联动首页和预算，提前付款按实际日期归期', async ({ page }, info) => {
  await seedStage5(page);
  await createRule(page);
  await page.goto('/#/home');
  await expect(page.getByTestId('recurring-count')).toHaveText('1 笔周期账单待确认');
  await expect(page.getByTestId('monthly-expense')).toHaveText('RM0.00');
  await page.goto('/#/statistics?tab=budget&month=2024-11');
  await page.getByRole('button', { name: '设置预算', exact: true }).click();
  await page.getByRole('dialog').getByLabel('月度总预算', { exact: true }).fill('100');
  await page.getByRole('button', { name: '保存预算', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.goto('/#/settings/recurring');
  await capture(page, 'pending', info);
  await page.getByRole('button', { name: '确认付款', exact: true }).click();
  await pay(page, '42', '2024-11-01');
  await expect(page.getByRole('region', { name: '周期待确认列表' })).toContainText(
    '没有到期待确认',
  );
  await page.goto('/#/home');
  await expect(page.getByTestId('monthly-expense')).toHaveText('RM42.00');
  await expect(page.getByTestId('budget-total')).toContainText('已用 RM42.00');
  await page.goto('/#/settings/recurring');
  await page.getByRole('button', { name: '计划与管理', exact: true }).click();
  await page.getByRole('button', { name: '提前支付', exact: true }).click();
  await pay(page, '44', '2024-10-30');
  await page.getByRole('button', { name: '处理记录', exact: true }).click();
  await expect(page.getByRole('region', { name: '周期处理记录' })).toContainText(
    '计划 2024-11-15 · 实付 2024-10-30',
  );
  await capture(page, 'paid', info);
  await page.reload();
  await expect(page.getByRole('region', { name: '周期待确认列表' })).toContainText(
    '没有到期待确认',
  );
  const data = await backup(page);
  expect(data.data.recurringOccurrences.filter((o) => o.status === 'confirmed')).toHaveLength(2);
  expect(data.data.transactions.filter((t) => t.id.startsWith('recurring:'))).toHaveLength(2);
});

test('周期跳过、暂停保留、恢复不补暂停期及取消未来均真实保存', async ({ page }) => {
  await seedStage5(page);
  await createRule(page);
  await page.getByRole('button', { name: '跳过本期', exact: true }).click();
  await expect(page.getByRole('region', { name: '周期待确认列表' })).toContainText(
    '没有到期待确认',
  );
  await page.getByRole('button', { name: '计划与管理', exact: true }).click();
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  await page.getByRole('button', { name: '确认暂停', exact: true }).click();
  await expect(page.getByRole('region', { name: '周期规则列表' })).toContainText('已暂停');
  await page.clock.setFixedTime(new Date('2025-03-20T04:00:00Z'));
  await page.reload();
  await expect(page.getByRole('region', { name: '周期待确认列表' })).toContainText(
    '没有到期待确认',
  );
  await page.getByRole('button', { name: '计划与管理', exact: true }).click();
  await page.getByRole('button', { name: '恢复', exact: true }).click();
  await page.getByLabel('恢复日期', { exact: true }).fill('2025-03-21');
  await page.getByRole('button', { name: '确认恢复', exact: true }).click();
  await expect(page.getByRole('region', { name: '周期规则列表' })).toContainText('2025-04-15');
  await page.getByRole('button', { name: '取消未来周期', exact: true }).click();
  await page.getByRole('button', { name: '确认取消未来周期', exact: true }).click();
  await expect(page.getByRole('region', { name: '周期规则列表' })).toContainText('已取消');
  const data = await backup(page);
  expect(data.data.recurringOccurrences).toHaveLength(1);
  expect(data.data.recurringOccurrences[0].status).toBe('skipped');
  expect(data.data.transactions.filter((t) => t.id.startsWith('recurring:'))).toHaveLength(0);
});

test('关联交易编辑付款金额、删除后重新待确认，重新付款只生成新的有效交易', async ({ page }) => {
  await seedStage5(page);
  await createRule(page);
  await page.getByRole('button', { name: '确认付款', exact: true }).click();
  await pay(page, '45', '2024-11-01');
  await page.getByRole('button', { name: '处理记录', exact: true }).click();
  await page.getByRole('link', { name: '查看正式交易' }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toContainText('来自周期账单');
  await page.getByRole('link', { name: '编辑交易', exact: true }).click();
  await page.getByLabel('金额（MYR）', { exact: true }).fill('40');
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
  await page.goto('/#/settings/recurring');
  await page.getByRole('button', { name: '处理记录', exact: true }).click();
  await expect(page.getByRole('region', { name: '周期处理记录' })).toContainText('RM40.00');
  await page.getByRole('link', { name: '查看正式交易' }).click();
  await page.getByRole('button', { name: '删除交易', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('重新待确认');
  await page.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(page).toHaveURL(/#\/bills$/);
  await page.goto('/#/settings/recurring');
  await expect(page.getByRole('region', { name: '周期待确认列表' })).toContainText(
    '关联支出已删除',
  );
  await page.getByRole('button', { name: '确认付款', exact: true }).click();
  await pay(page, '45', '2024-11-02');
  const data = await backup(page);
  expect(
    data.data.transactions.filter((t) => t.id.startsWith('recurring:') && !t.deletedAt),
  ).toHaveLength(1);
  expect(
    data.data.transactions.filter((t) => t.id.startsWith('recurring:') && t.deletedAt),
  ).toHaveLength(1);
});

test('JSON下载可从文件选择恢复，默认去重，冲突保留/采用明确，系统分享有回退', async ({
  page,
}, info) => {
  test.setTimeout(60000);
  await seedStage5(page);
  await createRule(page);
  const original = await backup(page);
  expect(original.data.recurringRules).toHaveLength(1);
  expect(original.data.transactions.find((t) => t.type === 'refund')!.refundOfTransactionId).toBe(
    'expense-sep',
  );
  original.createdAt = '2020-01-02T03:04:05.000Z';
  await choose(page, original);
  await expect(page.getByRole('region', { name: '恢复预览' })).toContainText('2020');
  await expect(page.getByTestId('restore-counts')).toContainText('新增 0 组');
  await capture(page, 'restore-preview', info);
  await merge(page);
  await choose(page, original);
  await merge(page);
  expect((await backup(page)).data.transactions).toHaveLength(original.data.transactions.length);
  await page.goto('/#/bills/income-oct');
  await page.getByRole('link', { name: '编辑交易', exact: true }).click();
  await page.getByLabel('金额（MYR）', { exact: true }).fill('700');
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
  await page.goto('/#/settings/data');
  await choose(page, original);
  await expect(page.getByTestId('restore-counts')).not.toContainText('冲突 0 组');
  await merge(page);
  expect(
    (await backup(page)).data.transactions.find((t) => t.id === 'income-oct')!.amountMinor,
  ).toBe('70000');
  await choose(page, original);
  await page.getByRole('button', { name: '全部采用导入', exact: true }).click();
  await merge(page);
  expect(
    (await backup(page)).data.transactions.find((t) => t.id === 'income-oct')!.amountMinor,
  ).toBe('50000');
  await page.getByRole('button', { name: '导出完整备份', exact: true }).click();
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true }),
  );
  await page.getByRole('dialog').getByRole('button', { name: '系统分享', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('请使用下载或打开文件');
  await expect(page.getByRole('link', { name: '下载文件', exact: true })).toBeVisible();
});

test('损坏与新版本和失效关联拒绝导入，完整替换二次确认且留可恢复安全副本', async ({
  page,
}, info) => {
  test.setTimeout(60000);
  await seedStage5(page);
  const original = await backup(page);
  await choose(page, '{broken');
  await expect(page.getByRole('alert')).toContainText('JSON');
  await choose(page, { ...original, formatVersion: 99 });
  await expect(page.getByRole('alert')).toContainText('版本');
  const broken = structuredClone(original);
  broken.data.ledgerEntries = broken.data.ledgerEntries.filter(
    (e) => e.transactionId !== 'exchange-oct',
  );
  await choose(page, broken);
  await expect(page.getByRole('alert')).toContainText('流水不完整');
  expect((await backup(page)).data.transactions).toHaveLength(original.data.transactions.length);
  await newExpense(page, '替换前额外真实测试');
  await page.goto('/#/settings/data');
  await choose(page, original);
  await page.getByLabel('恢复方式', { exact: true }).selectOption('replace');
  await page.getByRole('button', { name: '检查完毕，继续恢复' }).click();
  const modal = page.getByRole('dialog', { name: '二次确认完整替换' });
  await expect(modal.getByRole('button', { name: '确认完整替换', exact: true })).toBeDisabled();
  await capture(page, 'replace-confirm', info);
  await modal.getByLabel('输入“替换当前账本”', { exact: true }).fill('替换当前账本');
  await modal.getByRole('button', { name: '确认完整替换', exact: true }).click();
  await expect(modal).not.toBeVisible();
  expect((await backup(page)).data.transactions).toHaveLength(original.data.transactions.length);
  const safety = page.getByRole('region', { name: '恢复前安全副本' });
  await expect(safety.getByRole('button', { name: '下载安全副本', exact: true })).toHaveCount(1);
  await safety.getByRole('button', { name: '预览此副本', exact: true }).click();
  await page.getByLabel('恢复方式', { exact: true }).selectOption('replace');
  await page.getByRole('button', { name: '检查完毕，继续恢复' }).click();
  await modal.getByLabel('输入“替换当前账本”', { exact: true }).fill('替换当前账本');
  await modal.getByRole('button', { name: '确认完整替换', exact: true }).click();
  await expect(modal).not.toBeVisible();
  expect((await backup(page)).data.transactions.some((t) => t.note === '替换前额外真实测试')).toBe(
    true,
  );
});

test('CSV有中文BOM，筛选导出保留匹配全集和退款/资金转移，安全处理备注公式', async ({ page }) => {
  await seedStage5(page);
  await newExpense(page, '=SUM(A1:A2), "中文"\n第二行');
  await page.goto('/#/bills');
  await page.getByPlaceholder('备注、分类、账户或类型').fill('SUM');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 1 笔');
  await page.getByRole('button', { name: '导出当前筛选 CSV', exact: true }).click();
  let event = page.waitForEvent('download');
  await page.getByRole('link', { name: '下载文件', exact: true }).click();
  let download = await event,
    content = await readFile((await download.path())!, 'utf8');
  expect(content.charCodeAt(0)).toBe(0xfeff);
  expect(content).toContain(`"'=SUM(A1:A2), ""中文""\n第二行"`);
  expect(content).not.toContain('"exchange-oct"');
  await page.getByRole('button', { name: '关闭弹窗' }).click();
  await page.goto('/#/settings/data');
  await page.getByRole('button', { name: '导出全部交易 CSV', exact: true }).click();
  event = page.waitForEvent('download');
  await page.getByRole('link', { name: '下载文件', exact: true }).click();
  download = await event;
  content = await readFile((await download.path())!, 'utf8');
  expect(content).toContain('"exchange-oct"');
  expect(content).toContain('"refund-oct"');
  expect(content).toContain('"1000.00","CNY","580.00","MYR"');
});

test('320px深浅色周期与数据页可用，无横向溢出且文件预览不立即写入', async ({ page }, info) => {
  await seedStage5(page);
  await createRule(page);
  await page.setViewportSize({ width: 320, height: 740 });
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const route of ['recurring', 'data']) {
      await page.goto(`/#/settings/${route}`);
      await expect(
        page
          .locator('h2')
          .filter({ hasText: route === 'data' ? '数据管理' : '周期账单' })
          .first(),
      ).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        321,
      );
      await capture(page, `${route}-320-${theme}`, info);
    }
  }
  const original = await backup(page);
  await choose(page, original);
  await expect(page.getByRole('region', { name: '恢复预览' })).toBeVisible();
  await page.getByRole('button', { name: '取消导入', exact: true }).click();
  expect((await backup(page)).data).toEqual(original.data);
});
