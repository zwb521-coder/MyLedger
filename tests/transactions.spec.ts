import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function account(page: Page, name: string, currency = 'MYR', amount = '1000') {
  await page.goto('http://127.0.0.1:4173/#/accounts');
  await page.getByRole('button', { name: '添加账户', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('账户名称', { exact: true }).fill(name);
  await dialog.getByLabel('账户币种', { exact: true }).selectOption(currency);
  if (amount) {
    await dialog.getByLabel(`初始余额（${currency}）`, { exact: true }).fill(amount);
    await dialog.getByLabel('余额生效日期').fill('2000-01-01');
  }
  await dialog.getByRole('button', { name: '保存账户' }).click();
  await expect(dialog).not.toBeVisible();
  return page.url().split('/').at(-1)!;
}
async function mode(page: Page, name: string) {
  await page.goto('http://127.0.0.1:4173/#/entry');
  await page
    .getByRole('group', { name: '记账类型' })
    .getByRole('button', { name, exact: true })
    .click();
}
async function save(page: Page) {
  await page.getByRole('button', { name: '保存交易', exact: true }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
  return page.url();
}
async function simple(
  page: Page,
  type: string,
  amount: string,
  category: string,
  id?: string,
  currency = 'MYR',
) {
  await mode(page, type);
  if (id)
    await page
      .getByLabel(type === '收入' ? '收款账户' : '付款账户', { exact: true })
      .selectOption(id);
  await page.getByLabel(`金额（${currency}）`, { exact: true }).fill(amount);
  await page
    .getByRole('group', { name: '选择分类' })
    .getByRole('button', { name: category, exact: true })
    .click();
}
async function balance(page: Page, id: string, text: string) {
  await page.goto(`http://127.0.0.1:4173/#/accounts/${id}`);
  await expect(page.locator('.account-detail-balance')).toContainText(text);
}
async function erase(page: Page) {
  await page.getByRole('button', { name: '删除交易', exact: true }).click();
  await page
    .getByRole('dialog', { name: '确认删除交易' })
    .getByRole('button', { name: '确认删除', exact: true })
    .click();
  await expect(page.getByRole('region', { name: '交易详情' })).not.toBeVisible();
}
async function moving(
  page: Page,
  type: string,
  from: string,
  to: string,
  amount = '100',
  source = 'MYR',
  received?: string,
  target = 'MYR',
) {
  await mode(page, type);
  await page.getByLabel('转出账户', { exact: true }).selectOption(from);
  await page.getByLabel('转入账户', { exact: true }).selectOption(to);
  await page.getByLabel(`转出金额（${source}）`, { exact: true }).fill(amount);
  if (received) await page.getByLabel(`实际到账金额（${target}）`, { exact: true }).fill(received);
}

test('收入支出实时更新首页，修改删除余额精确且刷新不丢失', async ({ page }) => {
  const id = await account(page, '日常账户');
  await simple(page, '收入', '200', '工资');
  await save(page);
  await simple(page, '支出', '15', '餐饮');
  const expense = await save(page);
  await page.goto('/#/home');
  await expect(page.getByTestId('monthly-income')).toHaveText('RM200.00');
  await expect(page.getByTestId('monthly-expense')).toHaveText('RM15.00');
  await expect(page.getByTestId('monthly-surplus')).toContainText('RM185.00');
  await page.goto(expense);
  await page.getByRole('link', { name: '编辑交易' }).click();
  await page.getByLabel('金额（MYR）', { exact: true }).fill('18');
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toContainText('RM18.00');
  await page.reload();
  await balance(page, id, 'RM1,182.00');
  await page.goto(expense);
  await erase(page);
  await balance(page, id, 'RM1,200.00');
  await page.goto(expense);
  await expect(page.getByRole('heading', { name: '此交易已删除' })).toBeVisible();
});

test('每笔账单显示交易后双币总资产，修改删除重建后续金额及隐私遮蔽', async ({ page }) => {
  const myr = await account(page, '资产马币');
  await account(page, '资产人民币', 'CNY', '1700');
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '设置汇率以计算总资产' }).click();
  await page.getByRole('dialog').getByLabel('1 MYR = 多少 CNY？').fill('1.7');
  await page.getByRole('button', { name: '确认汇率', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const urls: string[] = [];
  for (const [amount, time] of [
    ['100', '09:00'],
    ['200', '10:00'],
  ]) {
    await simple(page, '支出', amount, '购物', myr);
    await page.locator('.entry-more > summary').click();
    await page.getByLabel('交易日期和时间').fill(`2000-02-10T${time}`);
    urls.push(await save(page));
  }
  await page.goto('/#/bills');
  await page.getByLabel('账单月份').fill('2000-02');
  const row = (url: string) =>
    page
      .locator('.transaction-list > li')
      .filter({ has: page.locator(`a[href="${new URL(url).hash}"]`) });
  await expect(row(urls[0]).getByTestId('post-assets-cny')).toHaveText('CNY ¥3,230.00');
  await expect(row(urls[0]).getByTestId('post-assets-myr')).toHaveText('MYR RM1,900.00');
  await expect(row(urls[1]).getByTestId('post-assets-cny')).toHaveText('CNY ¥2,890.00');
  await expect(row(urls[1]).getByTestId('post-assets-myr')).toHaveText('MYR RM1,700.00');
  await page.reload();
  await page.getByLabel('账单月份').fill('2000-02');
  await expect(row(urls[0]).getByTestId('post-assets-myr')).toContainText('RM1,900.00');
  await page.goto(urls[0]);
  await page.getByRole('link', { name: '编辑交易' }).click();
  await page.getByLabel('金额（MYR）', { exact: true }).fill('150');
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
  await page.goto('/#/bills');
  await expect(row(urls[1]).getByTestId('post-assets-myr')).toContainText('RM1,650.00');
  await page.goto(urls[0]);
  await erase(page);
  await expect(row(urls[1]).getByTestId('post-assets-myr')).toContainText('RM1,800.00');
  await page.goto('/#/home');
  await page.getByRole('button', { name: '隐藏金额', exact: true }).click();
  await expect(page.getByRole('button', { name: '显示金额', exact: true })).toBeEnabled();
  await page.goto('/#/bills');
  await expect(row(urls[1]).getByTestId('post-assets-myr')).toHaveText('MYR ••••');
  await expect(row(urls[1]).getByTestId('post-assets-cny')).toHaveText('CNY ••••');
});

test('缺少估值汇率或余额基准时逐笔资产明确提示，不伪造完整余额', async ({ page }) => {
  const known = await account(page, '已知基准');
  await account(page, '未知基准', 'CNY', '');
  await simple(page, '支出', '100', '餐饮', known);
  await save(page);
  await page.goto('/#/bills');
  await expect(page.getByTestId('post-transaction-assets')).toContainText(
    '交易后已知资产（不完整）',
  );
  await expect(page.getByTestId('post-assets-cny')).toHaveText('CNY 待确认汇率');
  await expect(page.getByTestId('post-transaction-assets')).toContainText(
    '1 个账户缺少该时点的可靠余额基准',
  );
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '设置汇率以计算总资产' }).click();
  await page.getByRole('dialog').getByLabel('1 MYR = 多少 CNY？').fill('1.7');
  await page.getByRole('button', { name: '确认汇率', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.goto('/#/bills');
  await expect(page.getByTestId('post-assets-cny')).toHaveText('CNY ¥1,530.00');
  await expect(page.getByTestId('post-assets-myr')).toHaveText('MYR RM900.00');
  await expect(page.getByTestId('post-transaction-assets')).toContainText('不完整');
});

test('非法金额阻止保存，双击仅入账一次，负余额给出提醒', async ({ page }) => {
  const id = await account(page, '小额账户', 'MYR', '5');
  await simple(page, '支出', '0', '餐饮');
  for (const value of ['0', '-1', 'NaN', '1.234']) {
    await page.getByLabel('金额（MYR）', { exact: true }).fill(value);
    await page.getByRole('button', { name: '保存交易' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
  }
  await page.getByLabel('金额（MYR）', { exact: true }).fill('10.01');
  await expect(page.getByText('余额可能不足，仍可记录真实交易。')).toBeVisible();
  await page.getByRole('button', { name: '保存交易' }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
  await page.goto('/#/bills');
  await expect(page.locator('.transaction-list > li')).toHaveCount(1);
  await balance(page, id, '−RM5.01');
});

test('未知基准仍可保存人民币收入，保持未知而非假余额', async ({ page }) => {
  const id = await account(page, '未知人民币', 'CNY', '');
  await simple(page, '收入', '12.34', '兼职', id, 'CNY');
  await expect(page.getByText('基准未知，仅记录真实变动，不会变为已知余额。')).toBeVisible();
  await save(page);
  await balance(page, id, '余额待设置');
  await expect(page.getByText('这不是完整余额', { exact: false })).toBeVisible();
  await expect(page.getByRole('region', { name: '账户真实流水' })).toContainText('¥12.34');
});

test('内部转账双方原子更新，修改和删除同步恢复且不计收支', async ({ page }) => {
  const a = await account(page, 'Maybank');
  const b = await account(page, "Touch 'n Go", 'MYR', '0');
  await moving(page, '转账', a, b);
  const url = await save(page);
  await expect(page.getByRole('region', { name: '交易详情' })).toContainText('+RM100.00');
  await balance(page, a, 'RM900.00');
  await balance(page, b, 'RM100.00');
  await page.goto('/#/home');
  await expect(page.getByTestId('monthly-income')).toHaveText('RM0.00');
  await expect(page.getByTestId('monthly-expense')).toHaveText('RM0.00');
  await page.goto(url);
  await page.getByRole('link', { name: '编辑交易' }).click();
  await page.getByLabel('转出金额（MYR）').fill('120');
  await page.getByRole('button', { name: '保存修改' }).click();
  await page
    .getByRole('dialog', { name: '确认修改资金转移' })
    .getByRole('button', { name: '确认修改', exact: true })
    .click();
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
  await balance(page, a, 'RM880.00');
  await balance(page, b, 'RM120.00');
  await page.goto(url);
  await erase(page);
  await balance(page, a, 'RM1,000.00');
  await balance(page, b, 'RM0.00');
});

test('转账仅显示同币不同账户，换汇仅显示异币账户，切换转出清除失效选择', async ({ page }) => {
  const a = await account(page, '马币');
  const b = await account(page, '人民币', 'CNY');
  const c = await account(page, '马币钱包');
  const d = await account(page, '人民币钱包', 'CNY');
  await moving(page, '转账', a, c);
  await expect(page.getByLabel('转入账户', { exact: true }).locator('option')).toHaveText([
    '请选择账户',
    '马币钱包 · MYR',
  ]);
  await page.getByLabel('转出账户', { exact: true }).selectOption(b);
  await expect(page.getByLabel('转入账户', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('转入账户', { exact: true }).locator('option')).toHaveText([
    '请选择账户',
    '人民币钱包 · CNY',
  ]);
  await page.getByRole('button', { name: '保存交易' }).click();
  await expect(page.getByRole('alert')).toContainText('有效账户');
  await expect(page.getByLabel('转出金额（CNY）')).toHaveValue('100');
  await page.getByLabel('转入账户', { exact: true }).selectOption(d);
  await save(page);
  await mode(page, '换汇');
  await page.getByLabel('转出账户', { exact: true }).selectOption(a);
  await expect(page.getByLabel('转入账户', { exact: true }).locator('option')).toHaveText([
    '请选择账户',
    '人民币 · CNY',
    '人民币钱包 · CNY',
  ]);
  await page.getByLabel('转入账户', { exact: true }).selectOption(b);
  await page.getByLabel('实际到账金额（CNY）').fill('170');
  await page.getByLabel('转出账户', { exact: true }).selectOption(b);
  await expect(page.getByLabel('转入账户', { exact: true })).toHaveValue('');
  await expect(page.getByLabel(/实际到账金额/)).toHaveValue('');
  await expect(page.getByLabel('转入账户', { exact: true }).locator('option')).toHaveText([
    '请选择账户',
    '马币 · MYR',
    '马币钱包 · MYR',
  ]);
});

test('没有同币转入账户时不显示异币账户并明确引导换汇', async ({ page }) => {
  const a = await account(page, '只有马币');
  await account(page, '只有人民币', 'CNY');
  await mode(page, '转账');
  await page.getByLabel('转出账户', { exact: true }).selectOption(a);
  await expect(page.getByLabel('转入账户', { exact: true }).locator('option')).toHaveText([
    '请选择账户',
  ]);
  await expect(page.getByText('当前没有匹配账户', { exact: false })).toContainText(
    '跨币种请使用换汇',
  );
});

test('双向换汇按实际原币变动，手续费另扣一次，估值不改变历史', async ({ page }) => {
  const cny = await account(page, '中国银行', 'CNY', '2000');
  const myr = await account(page, 'Maybank', 'MYR', '0');
  await moving(page, '换汇', cny, myr, '1000', 'CNY', '580');
  await expect(page.getByText('实际成交：1 MYR = 1.7241 CNY')).toBeVisible();
  await page.getByLabel('手续费处理').selectOption('separate');
  await page.getByLabel('手续费扣款账户').selectOption(myr);
  await page.getByLabel('手续费金额（MYR）').fill('5');
  const url = await save(page);
  await balance(page, cny, '¥1,000.00');
  await balance(page, myr, 'RM575.00');
  await page.goto('/#/home');
  await expect(page.getByTestId('monthly-income')).toHaveText('RM0.00');
  await expect(page.getByTestId('monthly-expense')).toHaveText('RM5.00');
  await page.goto('/#/accounts');
  await expect(page.getByText('已确认：1 MYR = 1.724138 CNY')).toBeVisible();
  await page.getByRole('button', { name: '修改汇率', exact: true }).click();
  await page.getByRole('dialog').getByLabel('1 MYR = 多少 CNY？').fill('2');
  await page.getByRole('button', { name: '确认汇率', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.goto(url);
  await expect(page.getByText('实际成交：1 MYR = 1.7241 CNY')).toBeVisible();
  await moving(page, '换汇', myr, cny, '100', 'MYR', '170', 'CNY');
  await save(page);
  await balance(page, cny, '¥1,170.00');
  await balance(page, myr, 'RM475.00');
});

test('取消同步可保留旧估值，已保存换汇可主动采用，刷新后保留', async ({ page }) => {
  const cny = await account(page, '同步人民币', 'CNY');
  const myr = await account(page, '同步马币');
  await moving(page, '换汇', cny, myr, '1000', 'CNY', '580');
  await expect(page.getByRole('checkbox', { name: '保存时同步为总资产估值汇率' })).toBeChecked();
  await page.getByRole('checkbox', { name: '保存时同步为总资产估值汇率' }).uncheck();
  const url = await save(page);
  await page.goto('/#/accounts');
  await expect(page.getByTestId('asset-total')).toContainText('待确认汇率');
  await page.goto(url);
  await page.getByRole('button', { name: '用于总资产估值', exact: true }).click();
  await expect(page.getByRole('button', { name: '已用于总资产估值' })).toBeDisabled();
  await page.goto('/#/accounts');
  await expect(page.getByText('已确认：1 MYR = 1.724138 CNY')).toBeVisible();
  await page.reload();
  await expect(page.getByText('已确认：1 MYR = 1.724138 CNY')).toBeVisible();
  await page.goto(url);
  await page.getByRole('link', { name: '编辑交易' }).click();
  await expect(
    page.getByRole('checkbox', { name: '保存时同步为总资产估值汇率' }),
  ).not.toBeChecked();
  await page.getByLabel('实际到账金额（MYR）').fill('500');
  await page.getByRole('checkbox', { name: '保存时同步为总资产估值汇率' }).check();
  await page.getByRole('button', { name: '保存修改' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认修改', exact: true }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
  await page.goto('/#/accounts');
  await expect(page.getByText('已确认：1 MYR = 2.0000 CNY')).toBeVisible();
});

test('换汇到账已含费用不二次扣款，删除本金和关联费用一起撤销', async ({ page }) => {
  const cny = await account(page, '人民币', 'CNY');
  const myr = await account(page, '马币', 'MYR', '0');
  await moving(page, '换汇', cny, myr, '1000', 'CNY', '575');
  await page.getByLabel('手续费处理').selectOption('included');
  await page.getByLabel('手续费金额（MYR）').fill('5');
  const url = await save(page);
  await balance(page, myr, 'RM575.00');
  await page.goto('/#/home');
  await expect(page.getByTestId('monthly-expense')).toHaveText('RM5.00');
  await page.goto(url);
  await erase(page);
  await balance(page, cny, '¥1,000.00');
  await balance(page, myr, 'RM0.00');
  await page.goto('/#/home');
  await expect(page.getByTestId('monthly-expense')).toHaveText('RM0.00');
});

test('跨月多次部分退款归到账月，上限和原消费删除保护', async ({ page }) => {
  const id = await account(page, '购物账户');
  await simple(page, '支出', '100', '购物');
  await page.locator('.entry-more > summary').click();
  const previous = new Date();
  previous.setDate(1);
  previous.setMonth(previous.getMonth() - 1);
  const previousDate = `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}-15T12:00`;
  await page.getByLabel('交易日期和时间').fill(previousDate);
  const purchase = await save(page);
  for (const value of ['30', '20']) {
    await page.goto(purchase);
    await page.getByRole('link', { name: '退款', exact: true }).click();
    await page.getByLabel('本次退款抵扣原消费金额（MYR）').fill(value);
    await save(page);
    await expect(page.getByRole('link', { name: '查看原消费' })).toHaveAttribute(
      'href',
      new URL(purchase).hash,
    );
  }
  await page.goto(purchase);
  await expect(page.getByText('累计退款', { exact: false })).toContainText('仍可退 RM50.00');
  await expect(page.getByRole('button', { name: '删除交易', exact: true })).toBeDisabled();
  await page.getByRole('link', { name: '退款', exact: true }).click();
  await page.getByLabel('本次退款抵扣原消费金额（MYR）').fill('51');
  await page.getByRole('button', { name: '保存交易' }).click();
  await expect(page.getByRole('alert')).toContainText('不能超过');
  await page.goto('/#/home');
  await expect(page.getByTestId('monthly-income')).toHaveText('RM0.00');
  await expect(page.getByTestId('monthly-expense')).toHaveText('−RM50.00');
  await page.getByRole('button', { name: '上个月' }).click();
  await expect(page.getByTestId('monthly-expense')).toHaveText('RM100.00');
  await balance(page, id, 'RM950.00');
});

test('跨币种退款保存实际到账与原消费抵扣，不把汇差当收入', async ({ page }) => {
  const myr = await account(page, '原消费马币');
  const cny = await account(page, '到账人民币', 'CNY', '0');
  await simple(page, '支出', '100', '购物', myr);
  await page.locator('.statistics-rate-field > summary').click();
  await page.getByLabel('本笔历史汇率：1 MYR = 多少 CNY？').fill('1.7');
  const purchase = await save(page);
  await page.getByRole('link', { name: '退款', exact: true }).click();
  await page.getByLabel('本次退款抵扣原消费金额（MYR）').fill('100');
  await page.getByLabel('退款到账账户').selectOption(cny);
  await page.getByLabel('实际到账金额（CNY）').fill('180');
  await save(page);
  await balance(page, cny, '¥180.00');
  await balance(page, myr, 'RM900.00');
  await page.goto('/#/home');
  await page.getByLabel('默认统计币种').selectOption('CNY');
  await expect(page.getByTestId('monthly-income')).toHaveText('¥0.00');
  await expect(page.getByTestId('monthly-expense')).toHaveText('¥0.00');
  await page.goto(purchase);
  await page.getByRole('link', { name: '编辑交易' }).click();
  await expect(page.getByLabel('金额（MYR）', { exact: true })).toBeDisabled();
});

test('记账类型切换保留未保存草稿，最近收入支出账户分别持久记忆', async ({ page }) => {
  const a = await account(page, '支出常用');
  const b = await account(page, '收入常用');
  await simple(page, '支出', '12', '交通', a);
  await page
    .getByRole('group', { name: '记账类型' })
    .getByRole('button', { name: '收入', exact: true })
    .click();
  await page.getByLabel('金额（MYR）', { exact: true }).fill('50');
  await page
    .getByRole('group', { name: '记账类型' })
    .getByRole('button', { name: '支出', exact: true })
    .click();
  await expect(page.getByLabel('金额（MYR）', { exact: true })).toHaveValue('12');
  await expect(page.getByLabel('付款账户', { exact: true })).toHaveValue(a);
  await save(page);
  await simple(page, '收入', '50', '工资', b);
  await save(page);
  await mode(page, '收入');
  await expect(page.getByLabel('收款账户', { exact: true })).toHaveValue(b);
  await mode(page, '支出');
  await expect(page.getByLabel('付款账户', { exact: true })).toHaveValue(a);
});

test('首页收支使用月度汇率，不要求每笔重新填写历史依据', async ({ page }) => {
  const id = await account(page, '人民币支出', 'CNY');
  await simple(page, '支出', '170', '生活', id, 'CNY');
  const url = await save(page);
  await page.goto('/#/home');
  await expect(page.getByRole('region', { name: '本月真实收支' })).toContainText(
    '不能视为完整合计',
  );
  await page.getByRole('link', { name: '设置月度汇率' }).click();
  await page
    .getByRole('button', { name: /^设置\d{4}-\d{2}汇率$/ })
    .first()
    .click();
  await page.getByRole('dialog').getByLabel('1 MYR 等于多少 CNY').fill('1.7');
  await page.getByRole('button', { name: '保存本月汇率', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.goto('/#/home');
  await expect(page.getByTestId('monthly-expense')).toHaveText('RM100.00');
  await expect(page.getByRole('region', { name: '本月真实收支' })).not.toContainText(
    '不能视为完整合计',
  );
  await page.goto(url);
  await page.getByRole('link', { name: '编辑交易' }).click();
  await page.locator('.statistics-rate-field > summary').click();
  await page.getByLabel('本笔历史汇率：1 MYR = 多少 CNY？').fill('2');
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
  await page.goto('/#/home');
  await expect(page.getByTestId('monthly-expense')).toHaveText('RM100.00');
});

test('双币收支按月度汇率合并，改当前资产估值不回算，主动改本月才更新', async ({ page }) => {
  const myr = await account(page, '收支马币');
  const cny = await account(page, '收支人民币', 'CNY');
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '设置汇率以计算总资产' }).click();
  await page.getByRole('dialog').getByLabel('1 MYR = 多少 CNY？').fill('1.7');
  await page.getByRole('button', { name: '确认汇率', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  for (const [type, amount, category, id, currency] of [
    ['收入', '100', '工资', myr, 'MYR'],
    ['收入', '170', '工资', cny, 'CNY'],
    ['支出', '10', '餐饮', myr, 'MYR'],
    ['支出', '17', '购物', cny, 'CNY'],
  ]) {
    await simple(page, type, amount, category, id, currency);
    await save(page);
  }
  await page.goto('/#/home');
  await expect(page.getByTestId('monthly-income')).toHaveText('RM200.00');
  await expect(page.getByTestId('monthly-expense')).toHaveText('RM20.00');
  await expect(page.getByTestId('monthly-surplus')).toContainText('RM180.00');
  await page.getByLabel('默认统计币种').selectOption('CNY');
  await expect(page.getByTestId('monthly-income')).toHaveText('¥340.00');
  await expect(page.getByTestId('monthly-expense')).toHaveText('¥34.00');
  await expect(page.getByTestId('monthly-surplus')).toContainText('¥306.00');
  await page.reload();
  await expect(page.getByTestId('monthly-income')).toHaveText('¥340.00');
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '修改汇率', exact: true }).click();
  await page.getByRole('dialog').getByLabel('1 MYR = 多少 CNY？').fill('2');
  await page.getByRole('button', { name: '确认汇率', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.goto('/#/home');
  await expect(page.getByTestId('monthly-income')).toHaveText('¥340.00');
  await expect(page.getByTestId('monthly-expense')).toHaveText('¥34.00');
  await page.goto('/#/settings/monthly-rates');
  await page
    .getByRole('button', { name: /^修改\d{4}-\d{2}汇率$/ })
    .first()
    .click();
  await page.getByLabel('1 MYR 等于多少 CNY').fill('2');
  await page.getByRole('button', { name: '保存本月汇率', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('/#/home');
  await expect(page.getByTestId('monthly-income')).toHaveText('¥370.00');
  await expect(page.getByTestId('monthly-expense')).toHaveText('¥37.00');
  await expect(page.getByTestId('monthly-surplus')).toContainText('¥333.00');
  await page.getByRole('button', { name: '隐藏金额', exact: true }).click();
  await expect(page.getByTestId('monthly-income')).toHaveText('••••');
});

test('关闭并重开隔离浏览器后交易及删除标记均保留', async ({
  playwright,
  browserName,
}, testInfo) => {
  test.setTimeout(90000);
  const profile = testInfo.outputPath('transaction-profile');
  const options = { headless: true, ...(browserName === 'chromium' ? { channel: 'msedge' } : {}) };
  let url = '',
    removed = '';
  const first = await playwright[browserName].launchPersistentContext(profile, options);
  try {
    const page = first.pages()[0];
    await account(page, '持久账本');
    await simple(page, '收入', '100', '工资');
    url = await save(page);
    await simple(page, '支出', '15', '餐饮');
    removed = await save(page);
    await erase(page);
  } finally {
    await first.close();
  }
  const second = await playwright[browserName].launchPersistentContext(profile, options);
  try {
    const page = second.pages()[0];
    await page.goto(url);
    await expect(page.getByRole('region', { name: '交易详情' })).toContainText('RM100.00', {
      timeout: 20000,
    });
    await page.goto(removed);
    await expect(page.getByRole('heading', { name: '此交易已删除' })).toBeVisible({
      timeout: 20000,
    });
    await page.goto('http://127.0.0.1:4173/#/accounts');
    await expect(page.getByTestId('myr-total')).toHaveText('RM1,100.00', { timeout: 20000 });
  } finally {
    await second.close();
  }
});

test('换汇第二条流水写入失败整笔回滚，草稿保留且可安全重试', async ({ page }) => {
  const cny = await account(page, '失败测试人民币', 'CNY');
  const myr = await account(page, '失败测试马币', 'MYR', '0');
  await moving(page, '换汇', cny, myr, '1000', 'CNY', '580');
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add;
    let failed = false;
    IDBObjectStore.prototype.add = function (value, key) {
      if (!failed && this.name === 'ledgerEntries' && value.entryRole === 'in') {
        failed = true;
        throw new DOMException('Injected failure', 'QuotaExceededError');
      }
      return original.call(this, value, key);
    };
  });
  await page.getByRole('button', { name: '保存交易' }).click();
  await expect(page.getByRole('alert')).toContainText('存储空间不足');
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByLabel('转出金额（CNY）')).toHaveValue('1000');
  const persisted = await page.evaluate(
    () =>
      new Promise<{ transactions: number; amounts: string[] }>((resolve, reject) => {
        const request = indexedDB.open('qingji-ledger');
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(['transactions', 'ledgerEntries']);
          const count = tx.objectStore('transactions').count();
          const entries = tx.objectStore('ledgerEntries').getAll();
          tx.oncomplete = () => {
            db.close();
            resolve({
              transactions: count.result,
              amounts: entries.result.map((item) => item.amountMinor),
            });
          };
          tx.onerror = () => reject(tx.error);
        };
        request.onerror = () => reject(request.error);
      }),
  );
  expect(persisted).toEqual({ transactions: 0, amounts: expect.arrayContaining(['100000', '0']) });
  await save(page);
  await balance(page, cny, '¥0.00');
  await balance(page, myr, 'RM580.00');
});

for (const width of [320, 390, 768, 1440]) {
  test(`${width}px 记账换汇表单及真实交易深浅色无溢出，保存按钮可见`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const myr = await account(page, '超长账户名称'.repeat(5));
    const cny = await account(page, '人民币账户', 'CNY');
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await moving(page, '换汇', myr, cny, '999999999999.99', 'MYR', '999999999999.99', 'CNY');
      await page.getByLabel('手续费处理').selectOption('included');
      await page.getByLabel('手续费金额（CNY）').fill('1');
      await page.getByRole('button', { name: '保存交易' }).scrollIntoViewIfNeeded();
      const button = await page.getByRole('button', { name: '保存交易' }).boundingBox();
      const nav = await page.getByRole('navigation', { name: '主导航' }).boundingBox();
      if (width < 1000) expect(button!.y + button!.height).toBeLessThanOrEqual(nav!.y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    await save(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.goto('/#/home');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}
