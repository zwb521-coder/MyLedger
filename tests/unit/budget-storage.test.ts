import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDB } from 'idb';
import { openLedgerDatabase } from '../../src/infrastructure/storage/database';
import type { Database } from '../../src/infrastructure/storage/database';
import { LedgerRepository } from '../../src/infrastructure/storage/repository';
import type { BudgetInput } from '../../src/domain/models';
let db: Database, repo: LedgerRepository, name: string;
const input = (patch: Partial<BudgetInput> = {}): BudgetInput => ({
  month: '2024-10',
  currency: 'MYR',
  total: '200',
  categories: { 'expense-0': '60', 'expense-1': '40' },
  ...patch,
});
beforeEach(async () => {
  name = `stage5-budget-${crypto.randomUUID()}`;
  db = await openLedgerDatabase(name);
  repo = new LedgerRepository(db);
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});
describe('预算与报告的真实事务存储', () => {
  it('预算及币种真实保存，重开后保留，账户和交易均不变', async () => {
    const before = await repo.snapshot();
    await repo.saveBudget(input(), 0);
    db.close();
    db = await openLedgerDatabase(name);
    repo = new LedgerRepository(db);
    const after = await repo.snapshot();
    expect(after.budgets?.[0]).toMatchObject({
      month: '2024-10',
      currency: 'MYR',
      totalBudget: '20000',
      categoryBudgets: { 'expense-0': '6000', 'expense-1': '4000' },
      version: 1,
    });
    expect(after.accounts).toEqual(before.accounts);
    expect(after.transactions).toEqual(before.transactions);
    expect(after.entries).toEqual(before.entries);
    expect(after.settings).toEqual(before.settings);
  });
  it('复制的月份是独立记录，后续改上月不修改本月，也不结转已用金额', async () => {
    await repo.saveBudget(input({ month: '2024-09' }), 0);
    await repo.saveBudget(input(), 0);
    await repo.saveBudget(input({ month: '2024-09', total: '500' }), 1);
    const budgets = (await repo.snapshot()).budgets!;
    expect(budgets.find((item) => item.month === '2024-10')?.totalBudget).toBe('20000');
    expect(budgets.find((item) => item.month === '2024-09')?.totalBudget).toBe('50000');
  });
  it('旧版本编辑不能覆盖新预算，负值不会写入数据库', async () => {
    await repo.saveBudget(input(), 0);
    await repo.saveBudget(input({ total: '300' }), 1);
    await expect(repo.saveBudget(input({ total: '400' }), 1)).rejects.toThrow('其他页面');
    await expect(repo.saveBudget(input({ total: '-1' }), 2)).rejects.toThrow();
    expect((await repo.snapshot()).budgets![0].totalBudget).toBe('30000');
  });
  it('预算写入失败整笔回滚，可重试且没有假成功', async () => {
    const original = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (this.name === 'budgets') throw new DOMException('Injected failure', 'QuotaExceededError');
      return original.apply(this, args);
    });
    await expect(repo.saveBudget(input(), 0)).rejects.toThrow();
    expect((await repo.snapshot()).budgets).toHaveLength(0);
    vi.restoreAllMocks();
    await repo.saveBudget(input(), 0);
    expect((await repo.snapshot()).budgets).toHaveLength(1);
  });
  it('自动报告登记并发幂等，只存可用性元数据，报告数字不会成为陈旧缓存', async () => {
    await Promise.all([repo.ensureReport('2024-09'), repo.ensureReport('2024-09')]);
    const reports = (await repo.snapshot()).reports!;
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ month: '2024-09', version: 1 });
    expect(reports[0]).not.toHaveProperty('netExpense');
  });
  it('v4 增量升级只增加预算和月报表，保留所有既有存储内容', async () => {
    await repo.create('preserved-account', {
      name: '第四阶段真实测试账户',
      type: 'bank',
      currency: 'MYR',
      openingAmount: '1000',
      openingDate: '2000-01-01',
    });
    await repo.saveTransaction('preserved-expense', {
      type: 'expense',
      accountId: 'preserved-account',
      toAccountId: '',
      amount: '12.34',
      receivedAmount: '',
      categoryId: 'expense-0',
      localDateTime: '2024-10-01T12:00',
      note: '迁移前记录',
      statisticsRate: '1.7',
      feeMode: 'none',
      feeAmount: '',
      feeAccountId: '',
      refundOfTransactionId: '',
      refundSourceAmount: '',
    });
    const before = await repo.snapshot();
    const oldName = `${name}-v4`;
    const old = await openDB(oldName, 4, {
      upgrade(database) {
        const accounts = database.createObjectStore('accounts', { keyPath: 'id' });
        accounts.createIndex('sortOrder', 'sortOrder');
        accounts.createIndex('status', 'status');
        const entries = database.createObjectStore('ledgerEntries', { keyPath: 'id' });
        for (const key of ['accountId', 'groupId', 'operationId', 'transactionId', 'businessDate'])
          entries.createIndex(key, key, { unique: key === 'operationId' });
        const transactions = database.createObjectStore('transactions', { keyPath: 'id' });
        for (const key of ['businessDate', 'type', 'refundOfTransactionId'])
          transactions.createIndex(key, key);
        database.createObjectStore('appSettings', { keyPath: 'key' });
      },
    });
    const settings = {
      ...before.settings,
      themeMode: 'dark',
      customFutureField: 'preserve-me',
    };
    await old.put('appSettings', settings);
    for (const item of before.accounts) await old.put('accounts', item);
    for (const item of before.entries) await old.put('ledgerEntries', item);
    for (const item of before.transactions) await old.put('transactions', item);
    old.close();
    const upgraded = await openLedgerDatabase(oldName);
    try {
      expect(await upgraded.get('appSettings', 'preferences')).toEqual(settings);
      const after = await new LedgerRepository(upgraded).snapshot();
      expect(after.accounts).toEqual(before.accounts);
      expect(after.entries).toEqual(before.entries);
      expect(after.transactions).toEqual(before.transactions);
      expect(await upgraded.getAll('budgets')).toEqual([]);
      expect(await upgraded.getAll('monthlyReports')).toEqual([]);
      expect(upgraded.version).toBe(8);
    } finally {
      upgraded.close();
    }
  });
});
