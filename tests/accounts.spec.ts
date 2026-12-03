import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function createAccount(page: Page, name: string, amount = '', currency = 'MYR') {
  await page.goto('http://127.0.0.1:4173/#/accounts');
  await page.getByRole('button', { name: '添加账户', exact: true }).click();
  const form = page.getByRole('dialog', { name: '添加账户' });
  await expect(form.getByLabel('账户名称', { exact: true })).toBeFocused();
  await form.getByLabel('账户名称', { exact: true }).fill(name);
  await form.getByLabel('账户币种', { exact: true }).selectOption(currency);
  if (amount) await form.getByLabel(`初始余额（${currency}）`, { exact: true }).fill(amount);
  await form.getByRole('button', { name: '保存账户', exact: true }).click();
  await expect(form).not.toBeVisible();
  await expect(
    page
      .getByRole('region', { name: '账户详情', exact: true })
      .getByRole('heading', { name, exact: true }),
  ).toBeVisible();
}
async function confirmRate(page: Page, rate: string) {
  await page.getByRole('button', { name: /设置汇率以计算总资产|修改汇率/ }).click();
  const form = page.getByRole('dialog', { name: '确认总资产估值汇率' });
  await form.getByLabel('1 MYR = 多少 CNY？', { exact: true }).fill(rate);
  await form.getByRole('button', { name: '确认汇率', exact: true }).click();
  await expect(form).not.toBeVisible();
}

test('创建双币账户、未知余额和零余额，编辑后刷新仍保留', async ({ page }) => {
  await createAccount(page, '马币账户', '2000');
  await createAccount(page, '人民币账户', '1700', 'CNY');
  await createAccount(page, '余额未知');
  await expect(page.getByRole('region', { name: '账户详情', exact: true })).toContainText(
    '余额待设置',
  );
  await expect(page.getByRole('button', { name: '核对余额', exact: true })).toBeDisabled();
  await createAccount(page, '确认零余额', '0');
  await expect(page.getByRole('region', { name: '账户详情', exact: true })).toContainText('RM0.00');
  await page.getByRole('button', { name: '编辑账户', exact: true }).click();
  await page.getByRole('dialog').getByLabel('账户名称', { exact: true }).fill('零余额已改名');
  await expect(page.getByRole('dialog').getByLabel('账户币种', { exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '保存账户', exact: true }).click();
  await expect(page.getByRole('region', { name: '账户详情', exact: true })).toContainText(
    '零余额已改名',
  );
  await page.reload();
  await expect(page.getByRole('region', { name: '账户详情', exact: true })).toContainText(
    '零余额已改名',
  );
  await page.goto('/#/accounts');
  await expect(page.getByTestId('account-row')).toHaveCount(4);
  await expect(page.getByTestId('myr-total')).toHaveText('RM2,000.00');
  await expect(page.getByTestId('cny-total')).toHaveText('¥1,700.00');
  await expect(
    page.getByText('1 个账户余额待设置，尚未计入；此处不是完整真实总资产。'),
  ).toBeVisible();
  await expect(page.getByTestId('asset-total')).toHaveText('待确认汇率');
});

test('金额校验阻止保存，初始余额和核对调整留有真实历史', async ({ page }) => {
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '添加账户', exact: true }).click();
  const create = page.getByRole('dialog');
  await create.getByRole('button', { name: '保存账户' }).click();
  await expect(create.getByRole('alert')).toContainText('名称不能为空');
  await create.getByLabel('账户名称', { exact: true }).fill('核对账户');
  await create.getByLabel('初始余额（MYR）', { exact: true }).fill('1.234');
  await create.getByRole('button', { name: '保存账户' }).click();
  await expect(create.getByRole('alert')).toContainText('有效金额');
  await create.getByLabel('初始余额（MYR）', { exact: true }).fill('1250');
  await create.getByRole('button', { name: '保存账户' }).click();
  await expect(create).not.toBeVisible();
  await page.getByRole('button', { name: '核对余额', exact: true }).click();
  const check = page.getByRole('dialog', { name: '核对余额', exact: true });
  await check.getByLabel('银行或钱包实际余额').fill('1230');
  await expect(check.getByTestId('reconcile-difference')).toHaveText('−RM20.00');
  await check.getByLabel('核对备注（可选）').fill('银行真实余额');
  await check.getByRole('button', { name: '确认核对并保存' }).click();
  await expect(check).not.toBeVisible();
  await expect(page.locator('.account-detail-balance')).toContainText('RM1,230.00');
  await expect(page.getByRole('region', { name: '账户真实流水' })).toContainText('−RM20.00');
  await page.getByRole('button', { name: '修改初始余额' }).click();
  const edit = page.getByRole('dialog');
  await edit.getByLabel('初始余额（MYR）', { exact: true }).fill('1500');
  await edit.getByRole('button', { name: '保存账户' }).click();
  await expect(edit).not.toBeVisible();
  await expect(page.locator('.account-detail-balance')).toContainText('RM1,480.00');
  await expect(page.locator('.ledger-history > li')).toHaveCount(3);
  await expect(page.getByRole('heading', { name: '初始余额 · 已被替代' })).toBeVisible();
  await page.goto('/#/home');
  await expect(page.getByRole('region', { name: '本月真实收支' })).not.toContainText('1,480');
  await expect(page.getByTestId('monthly-income')).toHaveText('RM0.00');
  await expect(page.getByTestId('monthly-expense')).toHaveText('RM0.00');
});

test('隐藏、归档、恢复及资产范围，排序可持久保存', async ({ page }) => {
  await createAccount(page, '首个账户', '100');
  await createAccount(page, '第二账户', '200');
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '上移 第二账户', exact: true }).click();
  await expect(page.getByTestId('account-row').first()).toContainText('第二账户');
  await page.reload();
  await expect(page.getByTestId('account-row').first()).toContainText('第二账户');
  await page.getByTestId('account-row').filter({ hasText: '第二账户' }).getByRole('link').click();
  await page.getByRole('button', { name: '隐藏账户', exact: true }).click();
  await expect(page.getByRole('button', { name: '恢复隐藏账户' })).toBeEnabled();
  await page.goto('/#/accounts');
  await expect(page.getByTestId('account-row')).toHaveCount(1);
  await expect(page.getByTestId('myr-total')).toHaveText('RM300.00');
  await page
    .getByRole('group', { name: '账户状态筛选' })
    .getByRole('button', { name: '隐藏', exact: true })
    .click();
  await page.getByTestId('account-row').getByRole('link').click();
  await page.getByRole('button', { name: '恢复隐藏账户' }).click();
  await expect(page.getByRole('button', { name: '隐藏账户', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '归档账户', exact: true }).click();
  const archive = page.getByRole('dialog', { name: '确认归档账户' });
  await expect(archive).toContainText('此账户仍有余额，是否继续归档？');
  await archive.getByRole('button', { name: '取消' }).click();
  await expect(page.getByRole('button', { name: '归档账户', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '归档账户', exact: true }).click();
  await page.getByRole('button', { name: '继续归档' }).click();
  await expect(page.getByRole('button', { name: '恢复归档账户' })).toBeEnabled();
  await page.goto('/#/accounts');
  await expect(page.getByTestId('myr-total')).toHaveText('RM300.00');
  await page.locator('.asset-scope > summary').click();
  await page.getByRole('checkbox', { name: '第二账户 · MYR · 已归档' }).uncheck();
  await expect(page.getByTestId('myr-total')).toHaveText('RM100.00');
  await page.locator('.archived-accounts > summary').click();
  await page.locator('.archived-accounts').getByRole('link').click();
  await page.getByRole('button', { name: '恢复归档账户' }).click();
  await expect(page.getByRole('button', { name: '归档账户', exact: true })).toBeEnabled();
});

test('必须确认合法汇率才折算，修改汇率及显示币种不会改原币余额', async ({ page }) => {
  await createAccount(page, 'MYR资产', '2000');
  await createAccount(page, 'CNY资产', '1700', 'CNY');
  await page.goto('/#/accounts');
  await expect(page.getByTestId('asset-total')).toHaveText('待确认汇率');
  await page.getByRole('button', { name: '设置汇率以计算总资产' }).click();
  const dialog = page.getByRole('dialog');
  for (const value of ['0', '-1', 'NaN', 'Infinity']) {
    await dialog.getByLabel('1 MYR = 多少 CNY？').fill(value);
    await dialog.getByRole('button', { name: '确认汇率', exact: true }).click();
    await expect(dialog.getByRole('alert')).toBeVisible();
  }
  await dialog.getByLabel('1 MYR = 多少 CNY？').fill('1.70');
  await dialog.getByRole('button', { name: '确认汇率', exact: true }).click();
  await expect(page.getByTestId('asset-total')).toHaveText('RM3,000.00');
  await page.getByRole('combobox', { name: '总资产显示币种' }).selectOption('CNY');
  await expect(page.getByTestId('asset-total')).toHaveText('¥5,100.00');
  await confirmRate(page, '2');
  await expect(page.getByTestId('asset-total')).toHaveText('¥5,700.00');
  await expect(page.getByTestId('myr-total')).toHaveText('RM2,000.00');
  await expect(page.getByTestId('cny-total')).toHaveText('¥1,700.00');
  await page.reload();
  await expect(page.getByTestId('asset-total')).toHaveText('¥5,700.00');
  await expect(page.getByText('已确认：1 MYR = 2.0000 CNY')).toBeVisible();
});

test('金额隐藏跨页面及刷新持久生效，表单中的已有余额也遮蔽', async ({ page }) => {
  await createAccount(page, '隐私账户', '1234.56');
  await page.getByRole('button', { name: '隐藏金额', exact: true }).click();
  await expect(page.locator('.account-detail-balance')).toContainText('••••');
  await expect(page.getByRole('region', { name: '账户真实流水' })).not.toContainText('1,234.56');
  await page.getByRole('button', { name: '编辑账户', exact: true }).click();
  await expect(
    page.getByRole('dialog').getByLabel('初始余额（MYR）', { exact: true }),
  ).toHaveAttribute('type', 'password');
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  await page.goto('/#/home');
  for (const metric of ['monthly-income', 'monthly-expense', 'monthly-surplus'])
    await expect(page.getByTestId(metric).locator('.money-masked')).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole('button', { name: '显示金额', exact: true })).toBeEnabled();
  await page.goto('/#/accounts');
  await expect(page.getByTestId('myr-total')).toHaveText('••••');
  await page.getByRole('button', { name: '显示金额', exact: true }).click();
  await expect(page.getByTestId('myr-total')).toHaveText('RM1,234.56');
});

test('存储写入失败不假报成功，保留表单且可重试', async ({ page }) => {
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '添加账户', exact: true }).click();
  await page.getByLabel('账户名称', { exact: true }).fill('失败后重试');
  await page.getByLabel('初始余额（MYR）', { exact: true }).fill('10');
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add;
    let failed = false;
    IDBObjectStore.prototype.add = function (value, key) {
      if (!failed && this.name === 'ledgerEntries') {
        failed = true;
        throw new DOMException('Injected quota failure', 'QuotaExceededError');
      }
      return original.call(this, value, key);
    };
  });
  await page.getByRole('button', { name: '保存账户', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('存储空间不足');
  await expect(page.getByLabel('账户名称', { exact: true })).toHaveValue('失败后重试');
  await expect(page.getByRole('status')).toHaveCount(0);
  await page.getByRole('button', { name: '保存账户', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByRole('region', { name: '账户详情', exact: true })).toContainText(
    'RM10.00',
  );
  await page.goto('/#/accounts');
  await expect(page.getByTestId('account-row')).toHaveCount(1);
  await page.getByTestId('account-row').getByRole('link').click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test('多标签页旧表单不可覆盖新版本，提交会明确提示', async ({ page, context }) => {
  await createAccount(page, '同一账户', '100');
  const url = page.url();
  await page.getByRole('button', { name: '编辑账户', exact: true }).click();
  await page.getByRole('dialog').getByLabel('账户名称', { exact: true }).fill('旧表单');
  const second = await context.newPage();
  await second.goto(url);
  await second.getByRole('button', { name: '编辑账户', exact: true }).click();
  await second.getByRole('dialog').getByLabel('账户名称', { exact: true }).fill('新版本');
  await second.getByRole('button', { name: '保存账户', exact: true }).click();
  await expect(second.getByRole('dialog')).not.toBeVisible();
  await page.bringToFront();
  await page.getByRole('button', { name: '保存账户', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('其他页面修改');
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('region', { name: '账户详情', exact: true })).toContainText('新版本');
  await second.close();
});

test('真正关闭并重启隔离浏览器配置后账户及隐私仍保存', async ({
  playwright,
  browserName,
}, testInfo) => {
  test.setTimeout(60000);
  const profile = testInfo.outputPath('persistent-profile');
  const options = {
    headless: true,
    viewport: { width: 390, height: 844 },
    ...(browserName === 'chromium' ? { channel: 'msedge' } : {}),
  };
  const first = await playwright[browserName].launchPersistentContext(profile, options);
  try {
    const tab = first.pages()[0];
    await createAccount(tab, '浏览器重开保留', '-12.34', 'CNY');
    await tab.getByRole('button', { name: '隐藏金额', exact: true }).click();
    await expect(tab.getByRole('button', { name: '显示金额', exact: true })).toBeEnabled();
  } finally {
    await first.close();
  }
  const reopened = await playwright[browserName].launchPersistentContext(profile, options);
  try {
    const tab = reopened.pages()[0];
    await tab.goto('http://127.0.0.1:4173/#/accounts');
    // A newly started WebKit process also cold-loads the lazy account module.
    await expect(tab.getByTestId('account-row')).toHaveCount(1, { timeout: 20000 });
    await expect(tab.getByTestId('account-row')).toContainText('浏览器重开保留');
    await expect(tab.getByTestId('cny-total')).toHaveText('••••');
    await tab.getByRole('button', { name: '显示金额', exact: true }).click();
    await expect(tab.getByTestId('cny-total')).toHaveText('−¥12.34');
  } finally {
    await reopened.close();
  }
});

test('双击保存只创建一个账户，长名称和大金额在小屏及深色下不溢出', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '添加账户', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('账户名称', { exact: true }).fill('Ledger'.repeat(10));
  await dialog.getByLabel('初始余额（MYR）', { exact: true }).fill('999999999999.99');
  await dialog.getByRole('button', { name: '保存账户' }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(dialog).not.toBeVisible();
  for (const destination of [page.url(), 'http://127.0.0.1:4173/#/accounts']) {
    await page.goto(destination);
    await expect(page.getByRole('button', { name: '隐藏金额', exact: true })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await expect(page.getByTestId('account-row')).toHaveCount(1);
});

test('IndexedDB 不可用时提供错误与重试，不能显示假账户或假零余额', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new DOMException('Unavailable', 'SecurityError');
      },
    });
  });
  await page.goto('/#/accounts');
  await expect(page.getByRole('alert')).toContainText('无法访问本地数据库');
  await expect(page.getByRole('button', { name: '重试读取' })).toBeEnabled();
  await expect(page.getByTestId('asset-total')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '添加账户', exact: true })).toHaveCount(0);
});

test('手机数字键盘可通过正负按钮录入负余额并核对负数', async ({ page }) => {
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '添加账户', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('账户名称', { exact: true }).fill('负余额账户');
  await form.getByLabel('初始余额（MYR）', { exact: true }).fill('12.34');
  await form.getByRole('button', { name: '切换初始余额正负' }).click();
  await expect(form.getByLabel('初始余额（MYR）', { exact: true })).toHaveValue('-12.34');
  await form.getByRole('button', { name: '保存账户' }).click();
  await expect(form).not.toBeVisible();
  await expect(page.locator('.account-detail-balance')).toContainText('−RM12.34');
  await page.getByRole('button', { name: '核对余额', exact: true }).click();
  await form.getByLabel('银行或钱包实际余额').fill('20');
  await form.getByRole('button', { name: '切换实际余额正负' }).click();
  await expect(form.getByTestId('reconcile-difference')).toHaveText('−RM7.66');
  await form.getByRole('button', { name: '确认核对并保存' }).click();
  await expect(form).not.toBeVisible();
  await expect(page.locator('.account-detail-balance')).toContainText('−RM20.00');
});
