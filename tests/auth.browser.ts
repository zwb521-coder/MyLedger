import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
const base = 'http://127.0.0.1:4174';
const email = () => `isolated-${crypto.randomUUID()}@example.test`;
test('静态子目录真实SDK的PKCE协议交换回调进入重置页，不需要服务端回调路由', async ({ page }) => {
  const mail = email();
  await login(page, mail);
  await logout(page);
  await page.getByRole('button', { name: '忘记密码', exact: true }).click();
  await page.getByLabel('邮箱', { exact: true }).fill(mail);
  await page.getByRole('button', { name: '发送重置邮件', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '重置链接' })).toBeVisible();
  const exchange = page.waitForRequest((r) => r.url().includes('grant_type=pkce'));
  await page.goto(`${base}/nested/?code=${encodeURIComponent(mail)}&recovery=1`);
  expect((await exchange).postDataJSON().code_verifier.length).toBeGreaterThan(40);
  await expect(page.getByRole('heading', { name: '设置新密码', exact: true })).toBeVisible();
  await page.getByLabel('新密码', { exact: true }).fill('new-pkce-password');
  await page.getByRole('button', { name: '更新密码', exact: true }).click();
  await expect(page.locator('.cloud-account')).toContainText(mail);
  expect(page.url()).toContain('/nested/');
});
async function cloud(page: Page) {
  await page.goto(`${base}/#/settings/cloud`);
  await expect(page.getByRole('heading', { name: '登录与云同步', exact: true })).toBeVisible();
}
async function login(page: Page, mail: string) {
  await cloud(page);
  await page.getByLabel('邮箱', { exact: true }).fill(mail);
  await page.getByLabel('密码', { exact: true }).fill('correct-password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.locator('.cloud-account')).toContainText(mail);
}
async function account(page: Page, name: string) {
  await page.goto(`${base}/#/accounts`);
  await page.getByRole('button', { name: '添加账户', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('账户名称', { exact: true }).fill(name);
  await dialog.getByLabel('初始余额（MYR）', { exact: true }).fill('1000');
  await dialog.getByLabel('余额生效日期').fill('2000-01-01');
  await dialog.getByRole('button', { name: '保存账户', exact: true }).click();
  await expect(dialog).not.toBeVisible();
}
async function bind(page: Page) {
  await cloud(page);
  await page.getByRole('button', { name: '预览首次同步', exact: true }).click();
  await expect(page.getByRole('region', { name: '首次同步预览' })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: '确认首次同步', exact: true }).click();
  await expect(
    page
      .getByRole('region', { name: '真实同步状态' })
      .getByRole('heading', { name: '已同步', exact: true }),
  ).toBeVisible();
}
async function spend(page: Page, amount: string) {
  await page.goto(`${base}/#/entry`);
  await page.getByLabel('金额（MYR）', { exact: true }).fill(amount);
  await page.getByRole('button', { name: '餐饮', exact: true }).click();
  await page.locator('#transaction-account').selectOption({ index: 1 });
  await page.getByRole('button', { name: '保存交易', exact: true }).click();
  await expect(page.getByRole('region', { name: '交易详情', exact: true })).toBeVisible();
  return page.url();
}
async function logout(page: Page) {
  await cloud(page);
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.getByRole('button', { name: '保留缓存并退出', exact: true }).click();
  await expect(page.getByRole('heading', { name: '轻记 · 云账本', exact: true })).toBeVisible();
}

test('Auth协议：错误登录不改本机账本，邮箱注册与找回密码提供反馈及静态回调', async ({ page }) => {
  await account(page, '登录前账本');
  await cloud(page);
  await page.getByLabel('邮箱', { exact: true }).fill(email());
  await page.getByLabel('密码', { exact: true }).fill('wrong-password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('邮箱或密码不正确');
  await page.getByRole('button', { name: '注册账号', exact: true }).click();
  await page.getByLabel('密码', { exact: true }).fill('new-password');
  const signup = page.waitForRequest((r) => r.url().includes('/auth/v1/signup'));
  await page.getByRole('button', { name: '注册', exact: true }).click();
  expect((await signup).url()).toContain(encodeURIComponent(base + '/'));
  await expect(page.getByRole('status').filter({ hasText: '注册请求已提交' })).toBeVisible();
  await page.getByRole('button', { name: '忘记密码', exact: true }).click();
  const reset = page.waitForRequest((r) => r.url().includes('/auth/v1/recover'));
  await page.getByRole('button', { name: '发送重置邮件', exact: true }).click();
  expect((await reset).url()).toContain('recovery');
  await expect(page.getByRole('status').filter({ hasText: '重置链接' })).toBeVisible();
  await page.goto(`${base}/#/accounts`);
  await expect(page.getByTestId('account-row')).toContainText('登录前账本');
});
test('原本机迁移需确认，真实SQL上传/另一设备下载，离线新增恢复联网自动同步', async ({
  page,
  browser,
}) => {
  const mail = email();
  await account(page, '原本机真实余额');
  await login(page, mail);
  await expect(page.getByRole('region', { name: '原本机账本迁移' })).toBeVisible();
  await page.getByRole('button', { name: '预览迁移原本机账本', exact: true }).click();
  await page.getByRole('button', { name: '确认迁移到当前账号本机账本', exact: true }).click();
  await expect(page.getByRole('region', { name: '原本机迁移预览' })).not.toBeVisible();
  await bind(page);
  const context = await browser.newContext(),
    second = await context.newPage();
  try {
    await login(second, mail);
    await bind(second);
    await second.goto(`${base}/#/accounts`);
    await expect(second.getByTestId('account-row')).toContainText('原本机真实余额');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    const detail = await spend(page, '18');
    await page.context().setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await cloud(page);
    await expect(
      page
        .getByRole('region', { name: '真实同步状态' })
        .getByRole('heading', { name: '已同步', exact: true }),
    ).toBeVisible();
    await cloud(second);
    await second.getByRole('button', { name: '手动同步 / 重试', exact: true }).click();
    await second.goto(detail);
    await expect(second.getByRole('region', { name: '交易详情', exact: true })).toBeVisible();
    await second.getByRole('button', { name: '显示金额', exact: true }).click();
    await expect(second.getByRole('region', { name: '交易详情', exact: true })).toContainText(
      'RM18.00',
    );
    // Lost Auth storage must keep claimed legacy data locked and still offer login.
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByRole('heading', { name: '登录云账本', exact: true })).toBeVisible();
    await page.getByLabel('邮箱', { exact: true }).fill(mail);
    await page.getByLabel('密码', { exact: true }).fill('correct-password');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.goto(`${base}/#/accounts`);
    await expect(page.getByTestId('account-row')).toContainText('原本机真实余额');
  } finally {
    await context.close();
  }
});

test('离线关闭页面冷启动后继续记账，队列跨刷新保留并实际同步到另一隔离设备；Auth/RPC不入缓存', async ({
  page,
  browser,
}) => {
  const mail = email();
  await login(page, mail);
  await account(page, '离线冷启动账户');
  await bind(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const first = page.context();
  await first.setOffline(true);
  await page.close();
  const cold = await first.newPage();
  await cold.goto(`${base}/#/accounts`);
  await expect(cold.getByTestId('account-row')).toContainText('离线冷启动账户');
  const detail = await spend(cold, '23.45');
  await cold.reload();
  await expect(cold.getByRole('region', { name: '交易详情', exact: true })).toBeVisible();
  await cloud(cold);
  await expect(cold.getByRole('region', { name: '真实同步状态' })).toContainText('待上传操作：1');
  await first.setOffline(false);
  await cold.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(
    cold
      .getByRole('region', { name: '真实同步状态' })
      .getByRole('heading', { name: '已同步', exact: true }),
  ).toBeVisible();
  const secondContext = await browser.newContext(),
    second = await secondContext.newPage();
  try {
    await login(second, mail);
    await bind(second);
    await second.goto(detail);
    await second.getByRole('button', { name: '显示金额', exact: true }).click();
    await expect(second.getByRole('region', { name: '交易详情', exact: true })).toContainText(
      'RM23.45',
    );
  } finally {
    await secondContext.close();
  }
  const keys = await cold.evaluate(async () => {
    const result: string[] = [];
    for (const name of await caches.keys())
      for (const req of await (await caches.open(name)).keys()) result.push(req.url);
    return result;
  });
  expect(
    keys.some(
      (u) =>
        u.includes('/auth/v1/') ||
        u.includes('/rest/v1/') ||
        u.includes('access_token') ||
        u.includes('refresh_token'),
    ),
  ).toBe(false);
});
test('恢复会话保留待同步数据，退出锁定缓存，访客与另一账号均不显示旧账本', async ({ page }) => {
  const mail = email();
  await login(page, mail);
  await account(page, '账号A的私人账户');
  await page.reload();
  await expect(page.getByRole('region', { name: '账户详情', exact: true })).toContainText(
    '账号A的私人账户',
  );
  await logout(page);
  await page.reload();
  await expect(page.getByTestId('account-row')).toHaveCount(0);
  await page.getByRole('button', { name: '使用独立的本地访客账本', exact: true }).click();
  await page.goto(`${base}/#/accounts`);
  await expect(page.getByTestId('account-row')).toHaveCount(0);
  await login(page, email());
  await page.goto(`${base}/#/accounts`);
  await expect(page.getByTestId('account-row')).toHaveCount(0);
  await logout(page);
  await page.getByLabel('邮箱', { exact: true }).fill(mail);
  await page.getByLabel('密码', { exact: true }).fill('correct-password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.goto(`${base}/#/accounts`);
  await expect(page.getByTestId('account-row')).toContainText('账号A的私人账户');
});
test('恢复密码会话可更新密码并退出恢复界面，320px深浅色登录及云同步页无溢出', async ({ page }) => {
  await login(page, email());
  await page.goto(`${base}/?recovery=1#/settings/cloud`);
  await expect(page.getByRole('heading', { name: '设置新密码', exact: true })).toBeVisible();
  await page.getByLabel('新密码', { exact: true }).fill('changed-password');
  const update = page.waitForRequest(
    (r) => r.url().includes('/auth/v1/user') && r.method() === 'PUT',
  );
  await page.getByRole('button', { name: '更新密码', exact: true }).click();
  await update;
  await expect(page.getByRole('heading', { name: '设置新密码', exact: true })).not.toBeVisible();
  await cloud(page);
  await page.setViewportSize({ width: 320, height: 844 });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await mkdir('docs/screenshots', { recursive: true });
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
    await page.screenshot({
      path: `docs/screenshots/stage7-cloud-320-${colorScheme}-${test.info().project.name}.png`,
      fullPage: true,
      animations: 'disabled',
    });
  }
  await logout(page);
  await expect(page.getByRole('heading', { name: '登录云账本', exact: true })).toBeVisible();
  await page.screenshot({
    path: `docs/screenshots/stage7-login-${test.info().project.name}.png`,
    fullPage: true,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('退出清理需备份与文字确认，清理后锁定退出', async ({ page }) => {
  await login(page, email());
  await account(page, '待清理私有账本');
  await cloud(page);
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '安全退出登录' });
  await dialog.getByRole('checkbox').first().check();
  await expect(dialog.getByRole('button', { name: '清理并退出', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: '生成退出前完整备份', exact: true }).click();
  await expect(dialog.getByRole('link', { name: '下载文件', exact: true })).toBeVisible();
  await dialog.getByRole('checkbox').nth(1).check();
  await dialog.getByLabel('输入“清理当前账号缓存”确认', { exact: true }).fill('清理当前账号缓存');
  await dialog.getByRole('button', { name: '清理并退出', exact: true }).click();
  await expect(page.getByRole('heading', { name: '轻记 · 云账本', exact: true })).toBeVisible();
});
test('真实SQL两设备编辑冲突，版本金额对比、暂缓与保留云端整组均生效', async ({ page, browser }) => {
  const mail = email();
  await login(page, mail);
  await account(page, '冲突账户');
  await bind(page);
  const detail = await spend(page, '15');
  await cloud(page);
  await page.getByRole('button', { name: '手动同步 / 重试', exact: true }).click();
  await expect(
    page
      .getByRole('region', { name: '真实同步状态' })
      .getByRole('heading', { name: '已同步', exact: true }),
  ).toBeVisible();
  const context = await browser.newContext(),
    second = await context.newPage();
  try {
    await login(second, mail);
    await bind(second);
    await page.context().setOffline(true);
    await context.setOffline(true);
    for (const [p, amount] of [
      [page, '20'],
      [second, '18'],
    ] as const) {
      await p.goto(detail);
      await p.getByRole('link', { name: '编辑交易', exact: true }).click();
      await p.getByLabel('金额（MYR）', { exact: true }).fill(amount);
      await p.getByRole('button', { name: '保存修改', exact: true }).click();
      await expect(p.getByRole('region', { name: '交易详情', exact: true })).toBeVisible();
    }
    await page.context().setOffline(false);
    await cloud(page);
    await page.getByRole('button', { name: '手动同步 / 重试', exact: true }).click();
    await expect(
      page
        .getByRole('region', { name: '真实同步状态' })
        .getByRole('heading', { name: '已同步', exact: true }),
    ).toBeVisible();
    await context.setOffline(false);
    await cloud(second);
    await second.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(second.getByRole('button', { name: '查看并处理冲突', exact: true })).toBeVisible();
    await second.getByRole('button', { name: '查看并处理冲突', exact: true }).click();
    await second.getByRole('button', { name: '显示金额', exact: true }).click();
    const preview = second.getByRole('region', { name: '同步冲突预览' });
    await expect(preview.locator('.cloud-version').filter({ hasText: '本机版本' })).toContainText(
      'RM18.00',
    );
    await expect(preview.locator('.cloud-version').filter({ hasText: '云端版本' })).toContainText(
      'RM20.00',
    );
    await mkdir('docs/screenshots', { recursive: true });
    await expect(second.locator('.save-toast')).toHaveCount(0);
    await second.setViewportSize({
      width: test.info().project.name.includes('webkit') ? 390 : 1440,
      height: 844,
    });
    await second.screenshot({
      path: `docs/screenshots/stage7-conflict-${test.info().project.name}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await preview.getByRole('button', { name: '暂不处理', exact: true }).click();
    await expect(second.getByRole('button', { name: '查看并处理冲突', exact: true })).toBeVisible();
    await second.getByRole('button', { name: '查看并处理冲突', exact: true }).click();
    await preview.getByRole('combobox').selectOption('cloud');
    await preview.getByRole('button', { name: '确认所选版本并继续同步', exact: true }).click();
    await expect(
      second
        .getByRole('region', { name: '真实同步状态' })
        .getByRole('heading', { name: '已同步', exact: true }),
    ).toBeVisible();
    await second.goto(detail);
    await expect(second.getByRole('region', { name: '交易详情', exact: true })).toContainText(
      'RM20.00',
    );
  } finally {
    await context.close();
  }
});
