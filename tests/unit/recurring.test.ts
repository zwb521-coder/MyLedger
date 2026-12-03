import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDB } from 'idb';
import { ledgerFixture, recurring, expense } from './stage6-helpers';
import type { Database } from '../../src/infrastructure/storage/database';
import { openLedgerDatabase } from '../../src/infrastructure/storage/database';
import { LedgerRepository } from '../../src/infrastructure/storage/repository';
import { nextScheduled, scheduledAt, occurrenceId } from '../../src/domain/recurring';
import { accountBalance } from '../../src/domain/accounts';
import { aggregateAnalytics, statisticsIndex, monthlyReport } from '../../src/domain/analytics';

let db: Database, repo: LedgerRepository;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2024-10-24T08:00:00Z'));
  ({ db, repo } = await ledgerFixture());
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  db.close();
});
describe('日历锚点和真实周期事务', () => {
  it.each(['weekly', 'monthly', 'yearly'] as const)(
    '创建 %s，无确认无扣款，重开保持',
    async (frequency) => {
      const before = await repo.snapshot();
      await repo.saveRecurring('r', recurring({ frequency, startDate: '2024-10-01' }), 0);
      const state = await repo.snapshot();
      expect(state.entries).toEqual(before.entries);
      expect(state.transactions).toHaveLength(0);
      expect(state.recurringOccurrences!.length).toBeGreaterThan(0);
      const name = db.name;
      db.close();
      db = await openLedgerDatabase(name);
      repo = new LedgerRepository(db);
      expect((await repo.snapshot()).recurringRules![0].frequency).toBe(frequency);
    },
  );
  it('31 日跨闰月不漂移，30日、闰年年周期和跨年正确', () => {
    const rule = { ...recurring(), endDate: null, startDate: '2024-01-31' };
    expect([0, 1, 2, 3].map((n) => scheduledAt(rule, n))).toEqual([
      '2024-01-31',
      '2024-02-29',
      '2024-03-31',
      '2024-04-30',
    ]);
    expect(scheduledAt({ ...rule, startDate: '2023-01-30' }, 1)).toBe('2023-02-28');
    expect(scheduledAt({ ...rule, startDate: '2024-02-29', frequency: 'yearly' }, 1)).toBe(
      '2025-02-28',
    );
    expect(scheduledAt({ ...rule, startDate: '2024-02-29', frequency: 'yearly' }, 4)).toBe(
      '2028-02-29',
    );
    expect(nextScheduled({ ...rule, startDate: '2023-12-31' }, '2024-01-01')).toBe('2024-01-31');
    expect(scheduledAt({ ...rule, startDate: '9999-12-31' }, 1)).toBeNull();
    expect(nextScheduled(rule, '9999-12-32')).toBeNull();
  });
  it('周间隔、结束日期与不同本地时区不引入 UTC 前一天', () => {
    const rule = {
      ...recurring(),
      endDate: '2024-11-04',
      frequency: 'weekly' as const,
      interval: 2,
      startDate: '2024-10-07',
    };
    expect(scheduledAt(rule, 1)).toBe('2024-10-21');
    expect(nextScheduled(rule, '2024-10-22')).toBe('2024-11-04');
    expect(scheduledAt(rule, 3)).toBeNull();
    const zone = process.env.TZ;
    for (const tz of ['Asia/Shanghai', 'America/Los_Angeles', 'Pacific/Auckland']) {
      process.env.TZ = tz;
      expect(scheduledAt(rule, 1)).toBe('2024-10-21');
    }
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  it('很久未打开补全所有期数，多次刷新不重生；未到期不计待办', async () => {
    await repo.saveRecurring('r', recurring({ startDate: '2024-01-31' }), 0);
    await Promise.all([repo.refreshRecurring(), repo.refreshRecurring()]);
    const state = await repo.snapshot();
    expect(state.recurringOccurrences).toHaveLength(9);
    expect(state.recurringRules![0].nextDueDate).toBe('2024-10-31');
    expect(state.transactions).toHaveLength(0);
    expect(new Set(state.recurringOccurrences!.map((o) => o.id)).size).toBe(9);
  });
  it('实际确认创建一笔支出，余额、预算和报告一致，双重确认幂等', async () => {
    await repo.saveBudget({ month: '2024-10', currency: 'MYR', total: '100', categories: {} }, 0);
    await repo.saveRecurring('r', recurring(), 0);
    const ids = await Promise.all([
      repo.resolveOccurrence('r', '2024-10-15', 'confirm', expense({ amount: '42' })),
      repo.resolveOccurrence('r', '2024-10-15', 'confirm', expense({ amount: '42' })),
    ]);
    expect(ids[0]).toBe(ids[1]);
    const state = await repo.snapshot();
    expect(state.transactions).toHaveLength(1);
    expect(
      accountBalance(
        state.accounts.find((a) => a.id === 'a')!,
        state.entries,
      ).minor,
    ).toBe('95800');
    const index = statisticsIndex(state.transactions, 'MYR', state.settings);
    expect(aggregateAnalytics(index, '2024-10-01', '2024-10-31').netExpense).toBe('4200');
    expect(monthlyReport(index, '2024-10', state.budgets![0], index).budgetSummary.netExpense).toBe(
      '4200',
    );
    expect(state.recurringOccurrences![0]).toMatchObject({
      status: 'confirmed',
      actualAmount: '4200',
      linkedTransactionId: ids[0],
    });
  });
  it('跳过不扣款，后续继续，不可对已跳过项再次付款', async () => {
    await repo.saveRecurring('r', recurring(), 0);
    await repo.resolveOccurrence('r', '2024-10-15', 'skip');
    await repo.resolveOccurrence('r', '2024-10-15', 'skip');
    await expect(repo.resolveOccurrence('r', '2024-10-15', 'confirm', expense())).rejects.toThrow(
      '已跳过',
    );
    vi.setSystemTime(new Date('2024-11-20T08:00:00Z'));
    await repo.refreshRecurring();
    const state = await repo.snapshot();
    expect(state.transactions).toHaveLength(0);
    expect(state.recurringOccurrences).toHaveLength(2);
    expect(state.recurringOccurrences!.find((o) => o.scheduledDate === '2024-11-15')!.status).toBe(
      'pending',
    );
  });
  it('提前付款按实际日期归期，到期不重复生成', async () => {
    await repo.saveRecurring('r', recurring({ startDate: '2024-11-15' }), 0);
    await repo.resolveOccurrence(
      'r',
      '2024-11-15',
      'confirm',
      expense({ amount: '45', localDateTime: '2024-10-24T12:00' }),
    );
    vi.setSystemTime(new Date('2024-11-20T08:00:00Z'));
    await repo.refreshRecurring();
    const state = await repo.snapshot();
    expect(state.recurringOccurrences).toHaveLength(1);
    expect(state.recurringOccurrences![0].scheduledDate).toBe('2024-11-15');
    expect(state.transactions[0].businessDate).toBe('2024-10-24');
    expect(state.recurringRules![0].nextDueDate).toBe('2024-12-15');
  });
  it('暂停保留已有待办，恢复不补暂停期间，取消保留历史', async () => {
    await repo.saveRecurring('r', recurring(), 0);
    let rule = (await repo.snapshot()).recurringRules![0];
    await repo.setRecurringStatus('r', rule.version, 'paused');
    vi.setSystemTime(new Date('2025-03-20T08:00:00Z'));
    await repo.refreshRecurring();
    expect((await repo.snapshot()).recurringOccurrences).toHaveLength(1);
    rule = (await repo.snapshot()).recurringRules![0];
    await repo.setRecurringStatus('r', rule.version, 'active', '2025-03-21');
    expect((await repo.snapshot()).recurringRules![0].nextDueDate).toBe('2025-04-15');
    rule = (await repo.snapshot()).recurringRules![0];
    await repo.setRecurringStatus('r', rule.version, 'cancelled');
    vi.setSystemTime(new Date('2026-01-01T08:00:00Z'));
    await repo.refreshRecurring();
    expect((await repo.snapshot()).recurringOccurrences).toHaveLength(1);
    await repo.resolveOccurrence('r', '2024-10-15', 'confirm', expense());
    expect((await repo.snapshot()).transactions).toHaveLength(1);
  });
  it('规则编辑只改未来，过期待办与已支付实际不变，旧版本拒绝', async () => {
    await repo.saveRecurring('r', recurring({ startDate: '2024-09-15' }), 0);
    const id = await repo.resolveOccurrence(
      'r',
      '2024-09-15',
      'confirm',
      expense({ localDateTime: '2024-09-20T12:00' }),
    );
    const before = await repo.snapshot(),
      rule = before.recurringRules![0];
    await repo.saveRecurring(
      'r',
      recurring({ amount: '60', startDate: '2024-09-15' }),
      rule.version,
    );
    const after = await repo.snapshot();
    expect(after.transactions.find((t) => t.id === id)).toEqual(
      before.transactions.find((t) => t.id === id),
    );
    expect(
      after.recurringOccurrences!.find((o) => o.scheduledDate === '2024-10-15')!.expectedAmount,
    ).toBe('4500');
    expect(after.recurringRules![0].expectedAmount).toBe('6000');
    await expect(repo.saveRecurring('r', recurring(), rule.version)).rejects.toThrow('已变化');
  });
  it('编辑实际付款与删除联动，删除后重付不复活墓碑或重复入账', async () => {
    await repo.saveRecurring('r', recurring(), 0);
    const first = (await repo.resolveOccurrence('r', '2024-10-15', 'confirm', expense()))!;
    await repo.saveTransaction(first, expense({ amount: '80', accountId: 'c' }), 1);
    expect((await repo.snapshot()).recurringOccurrences![0]).toMatchObject({
      actualAmount: '8000',
      actualCurrency: 'CNY',
      actualAccountId: 'c',
    });
    await repo.deleteTransaction(first, 2);
    expect((await repo.snapshot()).recurringOccurrences![0]).toMatchObject({
      status: 'pending',
      linkedTransactionId: null,
      previousTransactionIds: [first],
    });
    const second = await repo.resolveOccurrence(
      'r',
      '2024-10-15',
      'confirm',
      expense({ amount: '45' }),
    );
    expect(second).not.toBe(first);
    const state = await repo.snapshot();
    expect(state.transactions.filter((t) => !t.deletedAt)).toHaveLength(1);
    expect(state.transactions.find((t) => t.id === first)!.deletedAt).toBeTruthy();
  });
  it('任何周期状态写入失败时正式支出和余额整笔回滚，可重试', async () => {
    await repo.saveRecurring('r', recurring(), 0);
    const before = await repo.snapshot(),
      original = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (this.name === 'recurringOccurrences') throw new Error('injected occurrence failure');
      return original.apply(this, args);
    });
    await expect(repo.resolveOccurrence('r', '2024-10-15', 'confirm', expense())).rejects.toThrow(
      'injected',
    );
    expect(await repo.snapshot()).toEqual(before);
    vi.restoreAllMocks();
    await repo.resolveOccurrence('r', '2024-10-15', 'confirm', expense());
    expect((await repo.snapshot()).transactions).toHaveLength(1);
  });
  it('无效账户/币种/金额/日期拒绝，归档后付款须换有效账户', async () => {
    for (const patch of [
      { amount: '0' },
      { currency: 'CNY' },
      { startDate: '2024-02-30' },
      { endDate: '2023-01-01' },
      { interval: 0 },
      { accountId: 'missing' },
    ])
      await expect(
        repo.saveRecurring('bad', recurring(patch as Partial<ReturnType<typeof recurring>>), 0),
      ).rejects.toThrow();
    await repo.saveRecurring('r', recurring(), 0);
    const account = (await repo.snapshot()).accounts.find((a) => a.id === 'a')!;
    await repo.setStatus('a', account.version, 'archived', true);
    await expect(repo.resolveOccurrence('r', '2024-10-15', 'confirm', expense())).rejects.toThrow(
      '归档',
    );
    await repo.resolveOccurrence('r', '2024-10-15', 'confirm', expense({ accountId: 'b' }));
    expect((await repo.snapshot()).transactions[0].accountId).toBe('b');
  });
  it('v5→v6 只新增三个仓库，既有数据字节内容不变，唯一规则日期受约束', async () => {
    await repo.saveTransaction('old', expense());
    const before = await repo.backupData();
    const name = `${db.name}-v5`,
      old = await openDB(name, 5, {
        upgrade(database) {
          for (const store of [
            'accounts',
            'ledgerEntries',
            'transactions',
            'appSettings',
            'budgets',
            'monthlyReports',
          ])
            database.createObjectStore(store, { keyPath: store === 'appSettings' ? 'key' : 'id' });
        },
      });
    for (const store of [
      'accounts',
      'ledgerEntries',
      'transactions',
      'appSettings',
      'budgets',
    ] as const)
      for (const row of before[store]) await old.put(store, row);
    old.close();
    const upgraded = await openLedgerDatabase(name);
    expect(upgraded.version).toBe(8);
    const after = await new LedgerRepository(upgraded).backupData();
    expect({ ...after, monthlyRates: [] }).toEqual(before);
    expect(after.monthlyRates[0].rate).toBe('1.7');
    expect(upgraded.objectStoreNames.length).toBe(14);
    upgraded.close();
    await repo.saveRecurring('r', recurring(), 0);
    const item = (await repo.snapshot()).recurringOccurrences![0];
    await expect(
      db.add('recurringOccurrences', { ...item, id: 'duplicate-slot' }),
    ).rejects.toThrow();
    expect(item.id).toBe(occurrenceId('r', '2024-10-15'));
  });
});
