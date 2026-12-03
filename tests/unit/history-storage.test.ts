import { expect, it } from 'vitest';
import { openLedgerDatabase } from '../../src/infrastructure/storage/database';
import { LedgerRepository } from '../../src/infrastructure/storage/repository';
import { newId } from '../../src/domain/accounts';
import { buildHistoryRows, emptyFilters, queryHistory } from '../../src/domain/history';
import { normalizeTransaction } from '../../src/domain/transactions';

it('两万笔历史记录使用日期索引限定范围，检索结果正确且不改原记录', async () => {
  const db = await openLedgerDatabase(`history-perf-${newId()}`);
  try {
    const repo = new LedgerRepository(db);
    await repo.create('a', {
      name: '性能测试账户',
      type: 'bank',
      currency: 'MYR',
      openingAmount: '0',
      openingDate: '2000-01-01',
    });
    const snapshot = await repo.snapshot();
    const template = normalizeTransaction(
      'fixture',
      {
        type: 'expense',
        accountId: 'a',
        toAccountId: '',
        amount: '1.01',
        receivedAmount: '',
        categoryId: 'expense-0',
        localDateTime: '2024-02-01T12:00',
        note: '受控性能测试',
        statisticsRate: '',
        feeMode: 'none',
        feeAccountId: '',
        feeAmount: '',
        refundOfTransactionId: '',
        refundSourceAmount: '',
      },
      snapshot.accounts,
      [],
    );
    const tx = db.transaction('transactions', 'readwrite');
    for (let index = 0; index < 20000; index++) {
      const date = index < 10000 ? '2024-01-01' : '2024-02-01';
      void tx.store.add({
        ...template,
        id: `t-${index}`,
        groupId: `t-${index}`,
        businessDate: date,
        note: index === 19999 ? '唯一命中 needle' : '受控性能测试',
      });
    }
    await tx.done;
    const start = performance.now();
    const data = await repo.historyRange('2024-02-01', '2024-02-29');
    expect(data.transactions).toHaveLength(10000);
    const rows = buildHistoryRows(data.transactions, [], snapshot.accounts);
    expect(
      queryHistory(rows, emptyFilters('2024-02'), 'needle', 'newest', 'MYR', null).rows.map(
        (row) => row.id,
      ),
    ).toEqual(['t-19999']);
    console.log(
      `20k fixture: indexed 10k read + search ${Math.round(performance.now() - start)}ms`,
    );
    expect(await db.count('transactions')).toBe(20000);
    expect((await db.get('transactions', 't-19999'))?.note).toBe('唯一命中 needle');
    await expect(repo.historyRange('2024-03-02', '2024-03-01')).rejects.toThrow('日期范围');
  } finally {
    db.close();
  }
}, 30000);
