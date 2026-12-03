import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newId, accountBalance } from '../../src/domain/accounts';
import type { TransactionInput, TransactionType } from '../../src/domain/models';
import { monthlySummary, monthlyCombinedSummary } from '../../src/domain/summary';
import { exchangeRateLabel, exchangeAssetRate, refundUsed } from '../../src/domain/transactions';
import { openLedgerDatabase } from '../../src/infrastructure/storage/database';
import type { Database } from '../../src/infrastructure/storage/database';
import { LedgerRepository } from '../../src/infrastructure/storage/repository';

let db: Database;
let repo: LedgerRepository;
let databaseName: string;
function input(type: TransactionType, patch: Partial<TransactionInput> = {}): TransactionInput {
  return {
    type,
    accountId: 'a',
    toAccountId: 'b',
    amount: '100',
    receivedAmount: '',
    categoryId: type === 'income' ? 'income-0' : 'expense-0',
    localDateTime: '2000-02-10T12:30',
    note: '真实操作测试',
    statisticsRate: '1.7',
    feeMode: 'none',
    feeAmount: '',
    feeAccountId: 'a',
    refundOfTransactionId: '',
    refundSourceAmount: '',
    ...patch,
  };
}
beforeEach(async () => {
  databaseName = `qingji-transactions-${newId()}`;
  db = await openLedgerDatabase(databaseName);
  repo = new LedgerRepository(db);
  for (const [id, currency, amount] of [
    ['a', 'MYR', '1000'],
    ['b', 'MYR', '200'],
    ['c', 'CNY', '5000'],
    ['unknown', 'MYR', ''],
  ] as const)
    await repo.create(id, {
      name: id,
      type: 'bank',
      currency,
      openingAmount: amount,
      openingDate: '1999-01-01',
    });
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});
async function balance(id: string) {
  const state = await repo.snapshot();
  return accountBalance(
    state.accounts.find((account) => account.id === id)!,
    state.entries,
  );
}
async function summary(month = '2000-02', currency: 'MYR' | 'CNY' = 'MYR') {
  return monthlySummary((await repo.snapshot()).transactions, month, currency);
}
async function refund(id: string, amount: string, patch: Partial<TransactionInput> = {}) {
  return repo.saveTransaction(
    id,
    input('refund', {
      accountId: 'b',
      amount,
      refundSourceAmount: amount,
      refundOfTransactionId: 'purchase',
      ...patch,
    }),
  );
}

describe('首页按当前资产估值合并双币收支', () => {
  it('双币收入支出先按原币合计，再统一折算并保持结余等式', async () => {
    for (const [id, type, accountId, amount] of [
      ['im', 'income', 'a', '100'],
      ['ic', 'income', 'c', '170'],
      ['em', 'expense', 'a', '10'],
      ['ec', 'expense', 'c', '17'],
    ] as const)
      await repo.saveTransaction(id, input(type, { accountId, amount, statisticsRate: '' }));
    const state = await repo.snapshot();
    expect(monthlyCombinedSummary(state.transactions, '2000-02', 'MYR', '1.7')).toMatchObject({
      income: '20000',
      netExpense: '2000',
      surplus: '18000',
      missing: [],
    });
    expect(monthlyCombinedSummary(state.transactions, '2000-02', 'CNY', '1.7')).toMatchObject({
      income: '34000',
      netExpense: '3400',
      surplus: '30600',
      missing: [],
    });
    expect(monthlyCombinedSummary(state.transactions, '2000-02', 'MYR', '2')).toMatchObject({
      income: '18500',
      netExpense: '1850',
      surplus: '16650',
    });
    expect(await repo.snapshot()).toEqual(state);
  });
  it('当前估值与每笔历史依据独立，不重写已有交易', async () => {
    await repo.saveTransaction(
      'foreign',
      input('expense', { accountId: 'c', amount: '170', statisticsRate: '2' }),
    );
    const state = await repo.snapshot();
    expect(monthlySummary(state.transactions, '2000-02', 'MYR').netExpense).toBe('8500');
    expect(monthlyCombinedSummary(state.transactions, '2000-02', 'MYR', '1.7').netExpense).toBe(
      '10000',
    );
    expect(await repo.snapshot()).toEqual(state);
  });
  it('尚未确认资产汇率时只显示本币部分，历史汇率不能代替本次选择的口径', async () => {
    await repo.saveTransaction('native', input('expense', { amount: '10' }));
    await repo.saveTransaction(
      'foreign',
      input('expense', { accountId: 'c', amount: '17', statisticsRate: '1.7' }),
    );
    const state = await repo.snapshot();
    expect(monthlyCombinedSummary(state.transactions, '2000-02', 'MYR', null)).toMatchObject({
      netExpense: '1000',
      missing: ['foreign'],
    });
    expect(monthlyCombinedSummary(state.transactions, '2000-02', 'CNY', null)).toMatchObject({
      netExpense: '1700',
      missing: ['native'],
    });
    expect(monthlyCombinedSummary([], '2000-02', 'MYR', null)).toMatchObject({
      netExpense: '0',
      missing: [],
    });
  });
  it('小额先合并再折算，避免逐笔舍入导致合计偏差', async () => {
    await repo.saveTransaction('a1', input('expense', { accountId: 'c', amount: '0.01' }));
    await repo.saveTransaction('a2', input('expense', { accountId: 'c', amount: '0.01' }));
    const state = await repo.snapshot();
    expect(monthlyCombinedSummary(state.transactions, '2000-02', 'MYR', '1.7').netExpense).toBe(
      '1',
    );
    expect(monthlySummary(state.transactions, '2000-02', 'MYR').netExpense).toBe('2');
  });
  it.each(['separate', 'included'] as const)(
    '转移本金排除，%s 手续费与异币费用只合并一次',
    async (feeMode) => {
      await repo.saveTransaction(
        'transfer',
        input('transfer', { feeMode: 'separate', feeAccountId: 'c', feeAmount: '2' }),
      );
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
      expect(
        monthlyCombinedSummary((await repo.snapshot()).transactions, '2000-02', 'MYR', '1.7'),
      ).toMatchObject({ income: '0', consumption: '618', netExpense: '618', surplus: '-618' });
    },
  );
  it('跨月异币退款按到账月份抵扣原币消费分配，仍不计普通收入', async () => {
    await repo.saveTransaction('purchase', input('expense', { localDateTime: '2000-01-10T12:30' }));
    await refund('refund', '180', { accountId: 'c', refundSourceAmount: '100' });
    const state = await repo.snapshot();
    expect(monthlyCombinedSummary(state.transactions, '2000-01', 'CNY', '1.7')).toMatchObject({
      netExpense: '17000',
      refunds: '0',
    });
    expect(monthlyCombinedSummary(state.transactions, '2000-02', 'CNY', '1.7')).toMatchObject({
      netExpense: '-17000',
      refunds: '17000',
      income: '0',
      surplus: '17000',
    });
  });
  it('编辑与软删除及时反映在合并收支中', async () => {
    await repo.saveTransaction('expense', input('expense', { accountId: 'c', amount: '170' }));
    await repo.saveTransaction('expense', input('expense', { accountId: 'c', amount: '340' }), 1);
    expect(
      monthlyCombinedSummary((await repo.snapshot()).transactions, '2000-02', 'MYR', '1.7')
        .netExpense,
    ).toBe('20000');
    await repo.deleteTransaction('expense', 2);
    expect(
      monthlyCombinedSummary((await repo.snapshot()).transactions, '2000-02', 'MYR', '1.7')
        .netExpense,
    ).toBe('0');
  });
});

describe('收入支出与可靠余额', () => {
  it('换汇保存可同步六位总资产汇率，保留原始成交和历史统计依据', async () => {
    const values = input('exchange', {
      accountId: 'c',
      toAccountId: 'a',
      amount: '1000',
      receivedAmount: '580',
      statisticsRate: '1.6',
    });
    await repo.saveTransaction('exchange', values, undefined, true);
    const first = await repo.snapshot();
    expect(first.settings.assetRate).toBe('1.724138');
    expect(first.settings.rateConfirmedAt).toBe(first.transactions[0].updatedAt);
    expect(first.transactions[0].exchangeRate).toEqual({ cnyMinor: '100000', myrMinor: '58000' });
    expect(first.transactions[0].statisticsRate).toBe('1.6');
    await repo.saveTransaction(
      'reverse',
      input('exchange', { toAccountId: 'c', amount: '100', receivedAmount: '170' }),
      undefined,
      true,
    );
    expect((await repo.snapshot()).settings.assetRate).toBe('1.7');
    await repo.saveTransaction('exchange', values, undefined, true);
    expect((await repo.snapshot()).settings.assetRate).toBe('1.7'); // retry cannot overwrite newer estimate
    await repo.deleteTransaction('reverse', 1);
    expect((await repo.snapshot()).settings.assetRate).toBe('1.7');
    await repo.saveTransaction('exchange', { ...values, receivedAmount: '500' }, 1, true);
    expect((await repo.snapshot()).settings.assetRate).toBe('2');
  });
  it('取消换汇汇率同步时保留原总资产估值', async () => {
    await repo.settings({ assetRate: '1.8' });
    await repo.saveTransaction(
      'exchange',
      input('exchange', { toAccountId: 'c', receivedAmount: '170' }),
    );
    expect((await repo.snapshot()).settings.assetRate).toBe('1.8');
  });
  it('总资产汇率写入失败时换汇与两端流水一起回滚', async () => {
    const before = await repo.snapshot();
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (this.name === 'appSettings') throw new DOMException('Injected', 'QuotaExceededError');
      return put.apply(this, args);
    });
    await expect(
      repo.saveTransaction(
        'exchange',
        input('exchange', { toAccountId: 'c', receivedAmount: '170' }),
        undefined,
        true,
      ),
    ).rejects.toThrow();
    expect(await repo.snapshot()).toEqual(before);
  });
  it('极小或极大成交比值不能伪造有效估值，仍可取消同步保存精确成交', async () => {
    const values = input('exchange', {
      toAccountId: 'c',
      amount: '999999999999.99',
      receivedAmount: '0.01',
    });
    const before = await repo.snapshot();
    await expect(repo.saveTransaction('tiny', values, undefined, true)).rejects.toThrow('超出');
    expect(await repo.snapshot()).toEqual(before);
    await repo.saveTransaction('tiny', values);
    const tiny = (await repo.snapshot()).transactions[0];
    expect(() => exchangeAssetRate(tiny)).toThrow('超出');
    await expect(
      repo.saveTransaction(
        'huge',
        { ...values, amount: '0.01', receivedAmount: '999999999999.99' },
        undefined,
        true,
      ),
    ).rejects.toThrow('超出');
  });
  it('跨币种分次退款按累计分配舍入尾差，全额抵扣恰好等于原消费', async () => {
    await repo.saveTransaction('purchase', input('expense', { accountId: 'c', amount: '0.02' }));
    await refund('refund1', '0.01', { accountId: 'c', localDateTime: '2000-03-01T12:30' });
    await refund('refund2', '0.01', { accountId: 'c', localDateTime: '2000-04-01T12:30' });
    expect((await summary('2000-02')).netExpense).toBe('1');
    expect((await summary('2000-03')).refunds).toBe('1');
    expect((await summary('2000-04')).refunds).toBe('0');
    expect((await summary('2000-03', 'CNY')).refunds).toBe('1');
    expect((await summary('2000-04', 'CNY')).refunds).toBe('1');
    await repo.deleteTransaction('refund1', 1);
    expect((await summary('2000-04')).refunds).toBe('1');
  });
  it.each([
    ['a', 'MYR', '110000'],
    ['c', 'CNY', '510000'],
  ] as const)('%s 的 %s 收入精确增加余额', async (id, _currency, expected) => {
    await repo.saveTransaction('income', input('income', { accountId: id }));
    expect((await balance(id)).minor).toBe(expected);
  });
  it('支出、修改、删除后余额与统计一致，历史分录保留墓碑', async () => {
    await repo.saveTransaction('expense', input('expense', { amount: '15' }));
    expect((await balance('a')).minor).toBe('98500');
    await repo.saveTransaction('expense', input('expense', { amount: '18' }), 1);
    expect((await balance('a')).minor).toBe('98200');
    expect((await summary()).netExpense).toBe('1800');
    let state = await repo.snapshot();
    expect(
      state.entries.filter((entry) => entry.transactionId === 'expense' && entry.deletedAt),
    ).toHaveLength(1);
    await repo.deleteTransaction('expense', 2);
    expect((await balance('a')).minor).toBe('100000');
    expect((await summary()).netExpense).toBe('0');
    state = await repo.snapshot();
    expect(state.transactions[0].deletedAt).toBeTruthy();
    expect(
      state.entries.filter((entry) => entry.transactionId === 'expense' && !entry.deletedAt),
    ).toHaveLength(0);
  });
  it('未知初始余额仍能记账，不伪造完整余额', async () => {
    await repo.saveTransaction('income', input('income', { accountId: 'unknown' }));
    const result = await balance('unknown');
    expect(result).toMatchObject({ known: false, minor: null, recordedChange: '10000' });
    expect((await summary()).income).toBe('10000');
  });
  it.each(['0', '-1', 'NaN', 'Infinity', '1.234', '1e3'])('拒绝非法交易金额 %s', async (amount) => {
    await expect(repo.saveTransaction('bad', input('expense', { amount }))).rejects.toThrow();
    expect((await repo.snapshot()).transactions).toHaveLength(0);
    expect((await balance('a')).minor).toBe('100000');
  });
  it('重复创建幂等，不同输入不能借相同 ID 覆盖原交易', async () => {
    await Promise.all([
      repo.saveTransaction('same', input('expense')),
      repo.saveTransaction('same', input('expense')),
    ]);
    expect((await balance('a')).minor).toBe('90000');
    expect((await repo.snapshot()).transactions).toHaveLength(1);
    await expect(repo.saveTransaction('same', input('expense', { amount: '200' }))).rejects.toThrow(
      '内容不同',
    );
  });
  it('余额不足允许真实消费并出现负余额', async () => {
    await repo.saveTransaction('large', input('expense', { amount: '1200' }));
    expect((await balance('a')).minor).toBe('-20000');
  });
  it('初始余额与第二阶段调整不计入收支，并继续有效', async () => {
    await repo.reconcile('a', 1, '980', '原有调整', 'old-adjustment');
    await repo.saveTransaction('expense', input('expense', { amount: '15' }));
    expect((await balance('a')).minor).toBe('96500');
    expect((await summary()).netExpense).toBe('1500');
    expect((await summary()).income).toBe('0');
    expect(
      (await repo.snapshot()).entries.some((entry) => entry.operationId === 'old-adjustment'),
    ).toBe(true);
  });
  it('早于余额基准的交易只影响当期统计，不重复改变余额；仍可编辑账户名称', async () => {
    await repo.update('a', 1, {
      name: 'a',
      type: 'bank',
      currency: 'MYR',
      openingAmount: '1000',
      openingDate: '2000-03-01',
    });
    await repo.saveTransaction('past', input('expense'));
    expect((await balance('a')).minor).toBe('100000');
    expect((await summary()).netExpense).toBe('10000');
    const state = await repo.snapshot();
    await repo.update('a', state.accounts.find((account) => account.id === 'a')!.version, {
      name: '改名',
      type: 'bank',
      currency: 'MYR',
      openingAmount: '1000',
      openingDate: '2000-03-01',
    });
  });
  it('不同类型的最近账户互不覆盖，并跳过退款更新默认值', async () => {
    await repo.saveTransaction('i', input('income', { accountId: 'b' }));
    await repo.saveTransaction('e', input('expense', { accountId: 'a' }));
    await repo.saveTransaction('t', input('transfer', { accountId: 'b', toAccountId: 'a' }));
    await repo.saveTransaction(
      'x',
      input('exchange', { accountId: 'c', toAccountId: 'a', receivedAmount: '58' }),
    );
    const settings = (await repo.snapshot()).settings;
    expect(settings.lastIncomeAccountId).toBe('b');
    expect(settings.lastExpenseAccountId).toBe('a');
    expect(settings.lastTransferFromId).toBe('b');
    expect(settings.lastExchangeAccounts).toEqual({ from: 'c', to: 'a' });
  });
});
describe('内部资金转移、原子性及手续费', () => {
  it('MYR 转账双方原币余额正确，不计收入或消费；删除双方恢复', async () => {
    await repo.saveTransaction('t', input('transfer'));
    expect((await balance('a')).minor).toBe('90000');
    expect((await balance('b')).minor).toBe('30000');
    expect(await summary()).toMatchObject({ income: '0', netExpense: '0' });
    await repo.deleteTransaction('t', 1);
    expect((await balance('a')).minor).toBe('100000');
    expect((await balance('b')).minor).toBe('20000');
  });
  it('禁止同账户、跨币种转账及同币种换汇', async () => {
    await expect(
      repo.saveTransaction('a', input('transfer', { toAccountId: 'a' })),
    ).rejects.toThrow('不能相同');
    await expect(
      repo.saveTransaction('b', input('transfer', { toAccountId: 'c' })),
    ).rejects.toThrow('换汇模式');
    await expect(
      repo.saveTransaction('c', input('exchange', { receivedAmount: '100' })),
    ).rejects.toThrow('转账模式');
  });
  it('CNY→MYR 只按实际金额记账，成交汇率为 1.7241', async () => {
    await repo.saveTransaction(
      'x',
      input('exchange', {
        accountId: 'c',
        toAccountId: 'a',
        amount: '1000',
        receivedAmount: '580',
      }),
    );
    expect((await balance('c')).minor).toBe('400000');
    expect((await balance('a')).minor).toBe('158000');
    expect(exchangeRateLabel((await repo.snapshot()).transactions[0])).toBe('1 MYR = 1.7241 CNY');
    expect(await summary()).toMatchObject({ income: '0', netExpense: '0' });
  });
  it('MYR→CNY 反向换汇和修改两端金额正确', async () => {
    await repo.saveTransaction(
      'x',
      input('exchange', { toAccountId: 'c', amount: '100', receivedAmount: '170' }),
    );
    expect((await balance('a')).minor).toBe('90000');
    expect((await balance('c')).minor).toBe('517000');
    await repo.saveTransaction(
      'x',
      input('exchange', { toAccountId: 'c', amount: '200', receivedAmount: '350' }),
      1,
    );
    expect((await balance('a')).minor).toBe('80000');
    expect((await balance('c')).minor).toBe('535000');
    await repo.deleteTransaction('x', 2);
    expect((await balance('a')).minor).toBe('100000');
    expect((await balance('c')).minor).toBe('500000');
  });
  it('另扣手续费只扣一次，支持第三账户及币种', async () => {
    await repo.saveTransaction(
      't',
      input('transfer', { feeMode: 'separate', feeAccountId: 'c', feeAmount: '5' }),
    );
    expect((await balance('c')).minor).toBe('499500');
    expect((await summary()).netExpense).toBe('294');
    const state = await repo.snapshot();
    expect(state.entries.filter((entry) => entry.transactionId === 't')).toHaveLength(3);
    await repo.deleteTransaction('t', 1);
    expect((await balance('c')).minor).toBe('500000');
    expect((await summary()).netExpense).toBe('0');
  });
  it('换汇到账580另扣RM5，净入账575且费用仅RM5', async () => {
    await repo.saveTransaction(
      'x',
      input('exchange', {
        accountId: 'c',
        toAccountId: 'a',
        amount: '1000',
        receivedAmount: '580',
        feeMode: 'separate',
        feeAccountId: 'a',
        feeAmount: '5',
      }),
    );
    expect((await balance('a')).minor).toBe('157500');
    expect((await summary()).netExpense).toBe('500');
  });
  it('手续费已含到账580时不再扣5，但费用仍可单独统计', async () => {
    await repo.saveTransaction(
      'x',
      input('exchange', {
        accountId: 'c',
        toAccountId: 'a',
        amount: '1000',
        receivedAmount: '580',
        feeMode: 'included',
        feeAccountId: 'a',
        feeAmount: '5',
      }),
    );
    expect((await balance('a')).minor).toBe('158000');
    const state = await repo.snapshot();
    expect(state.entries.filter((entry) => entry.transactionId === 'x')).toHaveLength(2);
    expect((await summary()).categoryNet['expense-fee']).toBe(500n);
  });
  it('同币种已含手续费，100转出、95到账、5费用；不接受不一致金额', async () => {
    const values = input('transfer', {
      receivedAmount: '95',
      feeMode: 'included',
      feeAccountId: 'b',
      feeAmount: '5',
    });
    await repo.saveTransaction('t', values);
    expect((await balance('b')).minor).toBe('29500');
    expect((await summary()).netExpense).toBe('500');
    await expect(repo.saveTransaction('bad', { ...values, receivedAmount: '100' })).rejects.toThrow(
      '须等于',
    );
  });
  it('改手续费后只更新差额，删除无孤立费用', async () => {
    const values = input('transfer', { feeMode: 'separate', feeAccountId: 'a', feeAmount: '5' });
    await repo.saveTransaction('t', values);
    await repo.saveTransaction('t', { ...values, feeAmount: '7' }, 1);
    expect((await balance('a')).minor).toBe('89300');
    expect((await summary()).netExpense).toBe('700');
    await repo.deleteTransaction('t', 2);
    expect((await balance('a')).minor).toBe('100000');
    expect(
      (await repo.snapshot()).entries.filter(
        (entry) => entry.transactionId === 't' && !entry.deletedAt,
      ),
    ).toHaveLength(0);
  });
  it.each(['transfer', 'exchange'] as const)('%s 入账流水失败时整组回滚', async (type) => {
    const before = await repo.snapshot();
    const original = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['add']>
    ) {
      if (this.name === 'ledgerEntries' && (args[0] as { entryRole?: string }).entryRole === 'in')
        throw new DOMException('Injected', 'QuotaExceededError');
      return original.apply(this, args);
    });
    await expect(
      repo.saveTransaction(
        'fail',
        input(
          type,
          type === 'exchange' ? { accountId: 'c', toAccountId: 'a', receivedAmount: '58' } : {},
        ),
      ),
    ).rejects.toThrow();
    const after = await repo.snapshot();
    expect(after).toEqual(before);
  });
  it('编辑失败保留原交易及双方原余额', async () => {
    await repo.saveTransaction('t', input('transfer'));
    const before = await repo.snapshot();
    const original = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['add']>
    ) {
      if (this.name === 'ledgerEntries') throw new DOMException('Injected', 'QuotaExceededError');
      return original.apply(this, args);
    });
    await expect(
      repo.saveTransaction('t', input('transfer', { amount: '200' }), 1),
    ).rejects.toThrow();
    expect(await repo.snapshot()).toEqual(before);
  });
  it('总资产估值变更不能改写成交记录及原币流水', async () => {
    await repo.saveTransaction(
      'x',
      input('exchange', {
        accountId: 'c',
        toAccountId: 'a',
        amount: '1000',
        receivedAmount: '580',
      }),
    );
    const before = await repo.snapshot();
    await repo.settings({ assetRate: '2' });
    const after = await repo.snapshot();
    expect(after.transactions).toEqual(before.transactions);
    expect(after.entries).toEqual(before.entries);
    expect(after.accounts).toEqual(before.accounts);
  });
});
describe('退款及历史统计', () => {
  beforeEach(async () => {
    await repo.saveTransaction('purchase', input('expense'));
  });
  it('全额退款进不同账户，抵扣原分类净支出，不增加普通收入', async () => {
    await refund('r', '100');
    expect((await balance('b')).minor).toBe('30000');
    expect(await summary()).toMatchObject({
      income: '0',
      consumption: '10000',
      refunds: '10000',
      netExpense: '0',
    });
    const transaction = (await repo.snapshot()).transactions.find((item) => item.id === 'r')!;
    expect(transaction.refundOfTransactionId).toBe('purchase');
    expect(transaction.categoryId).toBe('expense-0');
  });
  it('多次部分退款与上限，修改退款不重复占额度', async () => {
    await refund('r1', '30');
    await refund('r2', '20');
    expect(refundUsed('purchase', (await repo.snapshot()).transactions)).toBe(5000n);
    await expect(refund('r3', '51')).rejects.toThrow('不能超过');
    await repo.saveTransaction(
      'r1',
      input('refund', {
        accountId: 'b',
        amount: '40',
        refundSourceAmount: '40',
        refundOfTransactionId: 'purchase',
      }),
      1,
    );
    expect((await summary()).netExpense).toBe('4000');
  });
  it('并发退款不能一起突破原消费金额', async () => {
    const results = await Promise.allSettled([refund('r1', '80'), refund('r2', '80')]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(refundUsed('purchase', (await repo.snapshot()).transactions)).toBe(8000n);
  });
  it('跨月退款抵扣到账月，允许当月净支出为负', async () => {
    await repo.saveTransaction(
      'purchase',
      input('expense', { localDateTime: '2000-01-15T12:00' }),
      1,
    );
    await refund('r', '100');
    expect((await summary('2000-01')).netExpense).toBe('10000');
    expect(await summary()).toMatchObject({ income: '0', netExpense: '-10000', surplus: '10000' });
    expect((await summary()).categoryNet['expense-0']).toBe(-10000n);
  });
  it('跨币种退款保存实际到账及原币抵扣，使用原消费统计依据', async () => {
    await refund('r', '180', { accountId: 'c', refundSourceAmount: '100' });
    expect((await balance('c')).minor).toBe('518000');
    expect((await summary('2000-02', 'CNY')).netExpense).toBe('0');
    const refundTransaction = (await repo.snapshot()).transactions.find((item) => item.id === 'r')!;
    expect(refundTransaction).toMatchObject({
      amountMinor: '18000',
      currency: 'CNY',
      refundSourceMinor: '10000',
      refundSourceCurrency: 'MYR',
      statisticsRate: '1.7',
    });
  });
  it('有退款的原消费不能删除或不安全地改变金额、账户、分类、日期', async () => {
    await refund('r', '20');
    await expect(repo.deleteTransaction('purchase', 1)).rejects.toThrow('已有退款');
    for (const patch of [
      { amount: '90' },
      { accountId: 'b' },
      { categoryId: 'expense-1' },
      { localDateTime: '2000-02-01T12:00' },
    ])
      await expect(repo.saveTransaction('purchase', input('expense', patch), 1)).rejects.toThrow(
        '已有退款',
      );
  });
  it('原消费可改备注及统计依据，关联退款同时更新依据而不改原币流水', async () => {
    await refund('r', '20');
    const before = (await repo.snapshot()).entries;
    await repo.saveTransaction(
      'purchase',
      input('expense', { note: '修正备注', statisticsRate: '2' }),
      1,
    );
    const after = await repo.snapshot();
    expect(after.transactions.find((item) => item.id === 'r')?.statisticsRate).toBe('2');
    expect(after.entries.filter((entry) => entry.transactionId === 'r')).toEqual(
      before.filter((entry) => entry.transactionId === 'r'),
    );
    expect((await summary('2000-02', 'CNY')).netExpense).toBe('16000');
  });
  it('删除退款恢复到账账户余额和可退额度，之后可删原消费', async () => {
    await refund('r', '100');
    await repo.deleteTransaction('r', 1);
    expect((await balance('b')).minor).toBe('20000');
    expect((await summary()).netExpense).toBe('10000');
    await repo.deleteTransaction('purchase', 1);
    expect((await balance('a')).minor).toBe('100000');
    await expect(refund('late', '1')).rejects.toThrow('原消费');
  });
  it('退款日期早于消费、同币种金额不一致、未关联消费时拒绝', async () => {
    await expect(refund('r', '10', { localDateTime: '2000-01-01T12:00' })).rejects.toThrow(
      '不能早于',
    );
    await expect(refund('r', '10', { refundSourceAmount: '11' })).rejects.toThrow('必须相同');
    await expect(refund('r', '10', { refundOfTransactionId: 'missing' })).rejects.toThrow('关联');
  });
  it('退款写入失败不占用退款额度或增加余额', async () => {
    const before = await repo.snapshot();
    const original = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['add']>
    ) {
      if (this.name === 'ledgerEntries') throw new DOMException('Injected', 'QuotaExceededError');
      return original.apply(this, args);
    });
    await expect(refund('r', '30')).rejects.toThrow();
    expect(await repo.snapshot()).toEqual(before);
  });
  it('缺少历史汇率时标记未完成，不能自动套用资产汇率', async () => {
    await repo.saveTransaction('foreign', input('expense', { accountId: 'c', statisticsRate: '' }));
    await repo.settings({ assetRate: '2' });
    expect((await summary()).missing).toEqual(['foreign']);
    expect((await summary('2000-02', 'CNY')).missing).toHaveLength(0);
    expect(
      (await repo.snapshot()).transactions.find((item) => item.id === 'foreign')?.statisticsRate,
    ).toBeNull();
  });
  it('关闭连接重开后交易、调整及版本仍完整存在，删除不能被重试恢复', async () => {
    await refund('r', '20');
    db.close();
    db = await openLedgerDatabase(databaseName);
    repo = new LedgerRepository(db);
    expect((await summary()).netExpense).toBe('8000');
    await repo.deleteTransaction('r', 1);
    await repo.deleteTransaction('r', 1);
    await expect(refund('r', '20')).rejects.toThrow('已经删除');
  });
});
