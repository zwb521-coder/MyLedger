import { openLedgerDatabase } from '../../src/infrastructure/storage/database';
import { LedgerRepository } from '../../src/infrastructure/storage/repository';
import type { RecurringInput, TransactionInput } from '../../src/domain/models';
export function expense(patch: Partial<TransactionInput> = {}): TransactionInput {
  return {
    type: 'expense',
    accountId: 'a',
    toAccountId: '',
    amount: '100',
    receivedAmount: '',
    categoryId: 'expense-0',
    localDateTime: '2024-10-15T12:00',
    note: '真实隔离测试',
    statisticsRate: '1.7',
    feeMode: 'none',
    feeAmount: '',
    feeAccountId: '',
    refundOfTransactionId: '',
    refundSourceAmount: '',
    ...patch,
  };
}
export function recurring(patch: Partial<RecurringInput> = {}): RecurringInput {
  return {
    name: '手机套餐',
    amount: '45',
    currency: 'MYR',
    categoryId: 'expense-8',
    accountId: 'a',
    frequency: 'monthly',
    interval: 1,
    startDate: '2024-10-15',
    endDate: '',
    note: '隔离周期规则',
    ...patch,
  };
}
export async function ledgerFixture() {
  const db = await openLedgerDatabase(`stage6-${crypto.randomUUID()}`);
  const repo = new LedgerRepository(db);
  for (const [id, currency, amount] of [
    ['a', 'MYR', '1000'],
    ['b', 'MYR', '200'],
    ['c', 'CNY', '1700'],
  ] as const)
    await repo.create(id, {
      name: `测试${id}`,
      type: 'bank',
      currency,
      openingAmount: amount,
      openingDate: '2000-01-01',
    });
  await repo.settings({ assetRate: '1.7' });
  return { db, repo };
}
export async function completeFixture(repo: LedgerRepository) {
  await repo.saveTransaction('expense', expense());
  await repo.saveTransaction(
    'income',
    expense({ type: 'income', categoryId: 'income-0', amount: '500' }),
  );
  await repo.saveTransaction(
    'transfer',
    expense({
      type: 'transfer',
      toAccountId: 'b',
      amount: '20',
      feeMode: 'separate',
      feeAmount: '2',
      feeAccountId: 'a',
    }),
  );
  await repo.saveTransaction(
    'exchange',
    expense({
      type: 'exchange',
      accountId: 'c',
      toAccountId: 'a',
      amount: '100',
      receivedAmount: '50',
      feeMode: 'included',
      feeAmount: '5',
      feeAccountId: 'a',
    }),
  );
  await repo.saveTransaction(
    'refund',
    expense({
      type: 'refund',
      accountId: 'c',
      amount: '34',
      refundOfTransactionId: 'expense',
      refundSourceAmount: '20',
      localDateTime: '2024-10-16T12:00',
    }),
  );
  await repo.saveBudget(
    { month: '2024-10', currency: 'MYR', total: '300', categories: { 'expense-0': '100' } },
    0,
  );
  await repo.saveRecurring('rule', recurring(), 0);
  await repo.resolveOccurrence(
    'rule',
    '2024-10-15',
    'confirm',
    expense({ amount: '40', categoryId: 'expense-8', localDateTime: '2024-10-18T12:00' }),
  );
  const current = (await repo.snapshot()).accounts.find((a) => a.id === 'b')!;
  await repo.reconcile('b', current.version, '225', '核对调整', 'reconcile');
}
