import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function seedVersion(page: Page, version: number) {
  // An inert same-origin document: the application has not opened its database yet.
  await page.goto('/favicon.svg');
  await page.evaluate(async (version) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('qingji-ledger', version);
      request.onupgradeneeded = () => {
        const db = request.result;
        const accounts = db.createObjectStore('accounts', { keyPath: 'id' });
        accounts.createIndex('sortOrder', 'sortOrder');
        const entries = db.createObjectStore('ledgerEntries', { keyPath: 'id' });
        entries.createIndex('accountId', 'accountId');
        if (version >= 2) {
          accounts.createIndex('status', 'status');
          entries.createIndex('groupId', 'groupId');
          entries.createIndex('operationId', 'operationId', { unique: true });
        }
        const settings = db.createObjectStore('appSettings', { keyPath: 'key' });
        const timestamps = {
          createdAt: '2000-01-01T00:00:00.000Z',
          updatedAt: '2000-01-01T00:00:00.000Z',
          version: 1,
          deletedAt: null,
        };
        accounts.add({
          id: 'preserved-account',
          name: '升级前真实存储测试',
          type: 'bank',
          currency: 'CNY',
          openingBalance: '125050',
          openingBalanceDate: '2000-01-01',
          openingBalanceKnown: true,
          openingEntryId: 'opening',
          status: 'active',
          sortOrder: 0,
          lastReconciledAt: null,
          ...timestamps,
        });
        entries.add({
          id: 'opening',
          accountId: 'preserved-account',
          groupId: 'opening',
          operationId: 'opening',
          kind: 'opening_balance',
          currency: 'CNY',
          amountMinor: '125050',
          businessDate: '2000-01-01',
          occurredAt: timestamps.createdAt,
          timeZone: 'Asia/Shanghai',
          utcOffsetMinutes: 480,
          note: '升级前基准',
          supersedesId: null,
          actualBalanceMinor: null,
          previousBalanceMinor: null,
          ...timestamps,
        });
        settings.add({
          key: 'preferences',
          defaultCurrency: 'CNY',
          assetRate: '1.7',
          rateConfirmedAt: timestamps.createdAt,
          hideAmounts: true,
          createdAt: timestamps.createdAt,
          updatedAt: timestamps.updatedAt,
          version: 1,
        });
        if (version === 2)
          entries.add({
            id: 'adjustment',
            accountId: 'preserved-account',
            groupId: 'adjustment',
            operationId: 'adjustment',
            kind: 'balance_adjustment',
            currency: 'CNY',
            amountMinor: '-2000',
            businessDate: '2000-01-01',
            occurredAt: timestamps.createdAt,
            timeZone: 'Asia/Shanghai',
            utcOffsetMinutes: 480,
            note: '第二阶段核对调整',
            supersedesId: null,
            actualBalanceMinor: '123050',
            previousBalanceMinor: '125050',
            ...timestamps,
          });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
  }, version);
}

test('真实浏览器 v1 数据库升级到 v8 后账户、基准、汇率和隐私均保留', async ({ page }) => {
  await seedVersion(page, 1);
  await page.goto('/#/accounts');
  await expect(page.getByTestId('account-row')).toHaveCount(1);
  await expect(page.getByTestId('account-row')).toContainText('升级前真实存储测试');
  await expect(page.getByTestId('asset-total')).toHaveText('••••');
  await page.getByRole('button', { name: '显示金额', exact: true }).click();
  await expect(page.getByTestId('cny-total')).toHaveText('¥1,250.50');
  await expect(page.getByTestId('asset-total')).toHaveText('¥1,250.50');
  await expect(page.getByText('已确认：1 MYR = 1.7000 CNY')).toBeVisible();
  await page.getByTestId('account-row').getByRole('link').click();
  await expect(page.locator('.ledger-history > li')).toHaveCount(1);
  await expect(page.getByRole('region', { name: '账户真实流水' })).toContainText('升级前基准');
  await page.reload();
  await expect(page.locator('.account-detail-balance')).toContainText('¥1,250.50');
  expect(
    await page.evaluate(
      () =>
        new Promise<number>((resolve, reject) => {
          const request = indexedDB.open('qingji-ledger');
          request.onsuccess = () => {
            const version = request.result.version;
            request.result.close();
            resolve(version);
          };
          request.onerror = () => reject(request.error);
        }),
    ),
  ).toBe(8);
});

test('第二阶段 v2 账户和调整升级后有效，新增真实消费可继续重建余额', async ({ page }) => {
  await seedVersion(page, 2);
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '显示金额', exact: true }).click();
  await expect(page.getByTestId('cny-total')).toHaveText('¥1,230.50');
  await page.goto('/#/entry');
  await page.getByLabel('金额（CNY）', { exact: true }).fill('30.50');
  await page.getByRole('button', { name: '餐饮', exact: true }).click();
  await page.getByRole('button', { name: '保存交易', exact: true }).click();
  await expect(page.getByRole('region', { name: '交易详情' })).toBeVisible();
  await page.goto('/#/accounts');
  await expect(page.getByTestId('cny-total')).toHaveText('¥1,200.00');
  await page.getByTestId('account-row').getByRole('link').click();
  await expect(page.getByRole('region', { name: '账户真实流水' })).toContainText(
    '第二阶段核对调整',
  );
  await expect(page.locator('.ledger-history > li')).toHaveCount(3);
  await page.reload();
  await expect(page.locator('.account-detail-balance')).toContainText('¥1,200.00');
});

test('第三阶段 v3 成交及分录无损升级，日期索引支持旧交易查询', async ({ page }) => {
  await seedVersion(page, 2);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('qingji-ledger', 3);
        request.onupgradeneeded = () => {
          const db = request.result,
            tx = request.transaction!;
          const store = db.createObjectStore('transactions', { keyPath: 'id' });
          store.createIndex('businessDate', 'businessDate');
          store.createIndex('type', 'type');
          store.createIndex('refundOfTransactionId', 'refundOfTransactionId');
          tx.objectStore('ledgerEntries').createIndex('transactionId', 'transactionId');
          const base = {
            createdAt: '2000-01-01T04:00:00.000Z',
            updatedAt: '2000-01-01T04:00:00.000Z',
            occurredAt: '2000-01-01T04:00:00.000Z',
            timeZone: 'Asia/Shanghai',
            utcOffsetMinutes: 480,
            businessDate: '2000-01-01',
            version: 1,
            deletedAt: null,
          };
          store.add({
            ...base,
            id: 'stage3-preserved',
            groupId: 'stage3-preserved',
            type: 'expense',
            accountId: 'preserved-account',
            currency: 'CNY',
            amountMinor: '5050',
            toAccountId: null,
            toCurrency: null,
            receivedMinor: null,
            categoryId: 'expense-0',
            note: '第三阶段真实交易',
            localDateTime: '2000-01-01T12:00',
            statisticsRate: '1.7',
            exchangeRate: null,
            fee: null,
            refundOfTransactionId: null,
            refundSourceMinor: null,
            refundSourceCurrency: null,
          });
          tx.objectStore('ledgerEntries').add({
            ...base,
            id: 'stage3-preserved:v1:main',
            groupId: 'stage3-preserved',
            operationId: 'stage3-preserved:v1:main',
            transactionId: 'stage3-preserved',
            entryRole: 'main',
            accountId: 'preserved-account',
            currency: 'CNY',
            amountMinor: '-5050',
            kind: 'expense',
            categoryId: 'expense-0',
            note: '第三阶段真实交易',
            supersedesId: null,
            previousBalanceMinor: null,
            actualBalanceMinor: null,
          });
        };
        request.onsuccess = () => {
          request.result.close();
          resolve();
        };
        request.onerror = () => reject(request.error);
      }),
  );
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: '显示金额', exact: true }).click();
  await expect(page.getByTestId('cny-total')).toHaveText('¥1,180.00');
  await page.goto('/#/bills');
  await page.getByLabel('账单月份').fill('2000-01');
  await expect(page.getByTestId('history-count')).toHaveText('匹配 2 笔');
  await expect(page.getByRole('region', { name: '2000年1月1日星期六' })).toContainText('¥50.50');
  await expect(
    page.locator('.transaction-list').filter({ hasText: '第三阶段真实交易' }),
  ).toBeVisible();
  await page.reload();
  await page.goto('/#/accounts');
  await expect(page.getByTestId('cny-total')).toHaveText('¥1,180.00');
});

test('检测到较新数据库时拒绝降级或重建，不删除已有账户', async ({ page }) => {
  await seedVersion(page, 9);
  await page.goto('/#/accounts');
  await expect(page.getByRole('alert')).toContainText('数据库来自更新版本');
  await expect(page.getByTestId('asset-total')).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        new Promise<{ count: number; version: number }>((resolve, reject) => {
          const request = indexedDB.open('qingji-ledger');
          request.onsuccess = () => {
            const db = request.result;
            const count = db.transaction('accounts').objectStore('accounts').count();
            count.onsuccess = () => {
              const result = { count: count.result, version: db.version };
              db.close();
              resolve(result);
            };
            count.onerror = () => reject(count.error);
          };
          request.onerror = () => reject(request.error);
        }),
    ),
  ).toEqual({ count: 1, version: 9 });
});
