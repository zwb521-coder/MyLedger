import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newId } from '../../src/domain/accounts';
import type { TransactionInput, TransactionType } from '../../src/domain/models';
import { transactionAssetBalances } from '../../src/domain/transaction-assets';
import { openLedgerDatabase } from '../../src/infrastructure/storage/database';
import type { Database } from '../../src/infrastructure/storage/database';
import { LedgerRepository } from '../../src/infrastructure/storage/repository';

let db: Database;
let repo: LedgerRepository;
function input(type: TransactionType, patch: Partial<TransactionInput> = {}): TransactionInput {
  return {
    type,
    accountId: 'a',
    toAccountId: 'b',
    amount: '100',
    receivedAmount: '',
    categoryId: type === 'income' ? 'income-0' : 'expense-0',
    localDateTime: '2000-02-10T09:00',
    note: '',
    statisticsRate: '',
    feeMode: 'none',
    feeAmount: '',
    feeAccountId: 'a',
    refundOfTransactionId: '',
    refundSourceAmount: '',
    ...patch,
  };
}
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2000-02-11T12:00:00Z'));
  db = await openLedgerDatabase(`asset-history-${newId()}`);
  repo = new LedgerRepository(db);
  for (const [id, currency, openingAmount] of [
    ['a', 'MYR', '1000'],
    ['b', 'MYR', '0'],
    ['c', 'CNY', '1700'],
  ] as const)
    await repo.create(id, {
      name: id,
      type: 'bank',
      currency,
      openingAmount,
      openingDate: '1999-01-01',
    });
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
});
async function assets(rate: string | null = '1.7') {
  const state = await repo.snapshot();
  return transactionAssetBalances(state.accounts, state.entries, state.transactions, rate);
}

describe('逐笔交易后双币资产重建', () => {
  it('按时间逐笔累计，不把当前余额复制到每笔账单', async () => {
    await repo.saveTransaction('t1', input('expense'));
    await repo.saveTransaction(
      't2',
      input('expense', { amount: '200', localDateTime: '2000-02-10T10:00' }),
    );
    const values = await assets();
    expect(values.get('t1')).toMatchObject({
      totalMYR: '190000',
      totalCNY: '323000',
      unknownAccounts: 0,
    });
    expect(values.get('t2')).toMatchObject({ totalMYR: '170000', totalCNY: '289000' });
  });
  it('同一时刻按创建时间及稳定 ID 排序，不依赖输入数组或流水编辑时间', async () => {
    await repo.saveTransaction('t2', input('expense', { amount: '200' }));
    await repo.saveTransaction('t1', input('expense'));
    const state = await repo.snapshot();
    const forward = transactionAssetBalances(
      state.accounts,
      state.entries,
      state.transactions,
      '1.7',
    );
    const reverse = transactionAssetBalances(
      state.accounts,
      [...state.entries].reverse(),
      [...state.transactions].reverse(),
      '1.7',
    );
    expect([...forward]).toEqual([...reverse]);
    expect(forward.get('t1')?.totalMYR).toBe('190000');
    expect(forward.get('t2')?.totalMYR).toBe('170000');
  });
  it('收入和全额退款增加实际资产，转账两端整组不会产生临时重复资产', async () => {
    await repo.saveTransaction('t1', input('income'));
    await repo.saveTransaction('t2', input('transfer', { localDateTime: '2000-02-10T10:00' }));
    await repo.saveTransaction('purchase', input('expense', { localDateTime: '2000-02-10T11:00' }));
    await repo.saveTransaction(
      'refund',
      input('refund', {
        accountId: 'c',
        amount: '180',
        refundSourceAmount: '100',
        refundOfTransactionId: 'purchase',
        localDateTime: '2000-02-10T12:00',
      }),
    );
    const values = await assets();
    expect(values.get('t1')?.totalMYR).toBe('210000');
    expect(values.get('t2')?.totalMYR).toBe('210000');
    expect(values.get('purchase')?.totalMYR).toBe('200000');
    expect(values.get('refund')).toMatchObject({
      myr: '100000',
      cny: '188000',
      totalMYR: '210588',
      totalCNY: '358000',
    });
  });
  it.each(['separate', 'included'] as const)('换汇 %s 手续费仅影响资产一次', async (feeMode) => {
    await repo.saveTransaction(
      'exchange',
      input('exchange', {
        accountId: 'c',
        toAccountId: 'a',
        amount: '1000',
        receivedAmount: feeMode === 'included' ? '575' : '580',
        feeMode,
        feeAccountId: 'a',
        feeAmount: '5',
      }),
    );
    expect((await assets()).get('exchange')).toMatchObject({
      myr: '157500',
      cny: '70000',
      totalMYR: '198676',
      totalCNY: '337750',
    });
  });
  it('回填、编辑和软删除重建后续余额，旧分录不会重复累加', async () => {
    await repo.saveTransaction(
      'late',
      input('expense', { amount: '200', localDateTime: '2000-02-10T10:00' }),
    );
    await repo.saveTransaction('early', input('expense'));
    await repo.saveTransaction('early', input('expense', { amount: '150' }), 1);
    expect((await assets()).get('late')?.totalMYR).toBe('165000');
    await repo.deleteTransaction('early', 2);
    const values = await assets();
    expect(values.has('early')).toBe(false);
    expect(values.get('late')?.totalMYR).toBe('180000');
  });
  it('余额调整只在实际时间之后纳入，初始余额修订只采用有效基准', async () => {
    await repo.saveTransaction('t1', input('expense'));
    await repo.saveTransaction(
      't2',
      input('expense', { amount: '200', localDateTime: '2000-02-10T11:00' }),
    );
    const state = await repo.snapshot();
    const baseline = state.entries.find((entry) => entry.accountId === 'a')!;
    const at = new Date(2000, 1, 10, 10, 0).toISOString();
    await db.add('ledgerEntries', {
      ...baseline,
      id: 'adjust',
      operationId: 'adjust',
      groupId: 'adjust',
      kind: 'balance_adjustment',
      amountMinor: '5000',
      businessDate: '2000-02-10',
      occurredAt: at,
      createdAt: at,
    });
    const account = (await repo.snapshot()).accounts.find((item) => item.id === 'a')!;
    await repo.update('a', account.version, {
      name: 'a',
      type: 'bank',
      currency: 'MYR',
      openingAmount: '1200',
      openingDate: '1999-01-01',
    });
    const values = await assets();
    expect(values.get('t1')?.totalMYR).toBe('210000');
    expect(values.get('t2')?.totalMYR).toBe('195000');
  });
  it('隐藏和归档账户仍计入，未知账户标明已知部分', async () => {
    await repo.setStatus('b', 1, 'hidden');
    await repo.setStatus('c', 1, 'archived', true);
    await repo.create('unknown', {
      name: '未知',
      type: 'bank',
      currency: 'MYR',
      openingAmount: '',
      openingDate: '',
    });
    await repo.saveTransaction('t1', input('expense'));
    expect((await assets()).get('t1')).toMatchObject({
      totalMYR: '190000',
      knownAccounts: 3,
      unknownAccounts: 1,
    });
  });
  it('晚于交易的基准不能伪造成该时点余额，全部未知时不显示假零', async () => {
    await repo.saveTransaction('early', input('expense', { localDateTime: '1998-01-01T12:00' }));
    await repo.saveTransaction('late', input('expense'));
    const values = await assets();
    expect(values.get('early')).toMatchObject({
      totalMYR: null,
      totalCNY: null,
      knownAccounts: 0,
      unknownAccounts: 3,
    });
    expect(values.get('late')?.totalMYR).toBe('190000');
  });
  it('缺少汇率保留原币、拒绝虚构合计，更新估值只重算显示', async () => {
    await repo.saveTransaction('t1', input('expense'));
    const before = await repo.snapshot();
    expect((await assets(null)).get('t1')).toMatchObject({
      myr: '90000',
      cny: '170000',
      totalMYR: null,
      totalCNY: null,
    });
    expect((await assets('2')).get('t1')).toMatchObject({ totalMYR: '175000', totalCNY: '350000' });
    expect(await repo.snapshot()).toEqual(before);
  });
  it('同日交易基准按期初生效，负数及大额保持整数精确', async () => {
    const account = (await repo.snapshot()).accounts.find((item) => item.id === 'a')!;
    await repo.update('a', account.version, {
      name: 'a',
      type: 'bank',
      currency: 'MYR',
      openingAmount: '-1.01',
      openingDate: '2000-02-10',
    });
    await repo.saveTransaction('t1', input('expense', { amount: '999999999999.99' }));
    expect((await assets('2')).get('t1')).toMatchObject({
      myr: '-100000000000100',
      totalCNY: '-199999999830200',
    });
  });
});
