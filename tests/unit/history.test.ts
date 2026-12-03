import { beforeEach, describe, expect, it } from 'vitest';
import type {
  Account,
  LedgerEntry,
  LedgerTransaction,
  TransactionInput,
} from '../../src/domain/models';
import { normalizeTransaction, transactionEntries } from '../../src/domain/transactions';
import {
  buildHistoryRows,
  calendarDays,
  compactMinor,
  dailySummaries,
  datePreset,
  emptyFilters,
  moveMonth,
  queryHistory,
  summarizeRows,
  validateFilters,
  yearRange,
  yearlyHistory,
} from '../../src/domain/history';
import type { HistoryFilters, HistoryRow } from '../../src/domain/history';
import { monthlyCombinedSummary } from '../../src/domain/summary';
import { readStoredTransaction } from '../../src/domain/stored-transactions';
import { getDraft } from '../../src/features/entry/drafts';
import { defaultSettings } from '../../src/domain/models';

const accounts: Account[] = [
  ['a', 'Maybank', 'MYR', 'active'],
  ['b', '钱包', 'MYR', 'hidden'],
  ['c', '中国银行卡', 'CNY', 'archived'],
].map(([id, name, currency, status]) => ({
  id,
  name,
  currency: currency as Account['currency'],
  status: status as Account['status'],
  type: 'bank',
  sortOrder: 0,
  openingBalance: '0',
  openingBalanceDate: '2000-01-01',
  openingBalanceKnown: true,
  openingEntryId: `opening-${id}`,
  lastReconciledAt: null,
  version: 1,
  createdAt: '2000-01-01T00:00:00Z',
  updatedAt: '2000-01-01T00:00:00Z',
  deletedAt: null,
}));
let transactions: LedgerTransaction[];
let rows: HistoryRow[];
function make(id: string, patch: Partial<TransactionInput>) {
  const input: TransactionInput = {
    type: 'expense',
    accountId: 'a',
    toAccountId: 'b',
    amount: '15',
    receivedAmount: '',
    categoryId: 'expense-0',
    localDateTime: '2024-02-28T12:00',
    note: '午餐 Lunch',
    statisticsRate: '1.7',
    feeMode: 'none',
    feeAmount: '',
    feeAccountId: 'a',
    refundOfTransactionId: '',
    refundSourceAmount: '',
    ...patch,
  };
  // Archived accounts remain present in historical records; temporarily eligible for fixture creation.
  return normalizeTransaction(
    id,
    input,
    accounts.map((item) => ({ ...item, status: 'active' })),
    transactions ?? [],
  );
}
function query(
  patch: Partial<HistoryFilters> = {},
  keyword = '',
  sort: Parameters<typeof queryHistory>[3] = 'newest',
  rate: string | null = '1.7',
) {
  return queryHistory(rows, { ...emptyFilters('2024-02'), ...patch }, keyword, sort, 'MYR', rate);
}
beforeEach(() => {
  transactions = [];
  transactions.push(make('expense', {}));
  transactions.push(
    make('shopping', {
      accountId: 'c',
      amount: '170',
      categoryId: 'expense-1',
      note: '网购 Shopping',
    }),
  );
  transactions.push(
    make('income', {
      type: 'income',
      amount: '500',
      categoryId: 'income-0',
      note: '工资',
      localDateTime: '2024-02-29T09:00',
    }),
  );
  transactions.push(
    make('transfer', {
      type: 'transfer',
      amount: '100',
      note: '钱包充值',
      feeMode: 'separate',
      feeAmount: '2',
      localDateTime: '2024-02-29T10:00',
    }),
  );
  transactions.push(
    make('exchange', {
      type: 'exchange',
      accountId: 'c',
      toAccountId: 'a',
      amount: '1000',
      receivedAmount: '580',
      note: '换汇',
      feeMode: 'included',
      feeAmount: '5',
      feeAccountId: 'a',
      localDateTime: '2024-02-29T11:00',
    }),
  );
  transactions.push(
    make('refund', {
      type: 'refund',
      accountId: 'b',
      amount: '5',
      refundOfTransactionId: 'expense',
      refundSourceAmount: '5',
      note: '退款到账',
      localDateTime: '2024-02-29T12:00',
    }),
  );
  const entry: LedgerEntry = {
    ...transactionEntries(transactions[0])[0],
    id: 'adjustment',
    transactionId: null,
    accountId: 'c',
    currency: 'CNY',
    kind: 'balance_adjustment',
    amountMinor: '-2000',
    businessDate: '2024-02-29',
    note: '银行核对',
  };
  rows = buildHistoryRows(transactions, [entry], accounts);
});

describe('历史查询与组合筛选', () => {
  it('按真实日期分组、默认新到旧，收入支出和调整保留原币', () => {
    const result = query().rows;
    expect(result[0].id).toBe('refund');
    expect(new Set(result.map((row) => row.date))).toEqual(new Set(['2024-02-28', '2024-02-29']));
    expect(result.find((row) => row.id === 'shopping')).toMatchObject({
      amount: '17000',
      currency: 'CNY',
    });
    expect(result.find((row) => row.id === 'adjustment')).toMatchObject({
      amount: '2000',
      type: 'adjustment',
    });
  });
  it.each([
    ['午餐', ['expense']],
    ['lUnCh', ['expense']],
    ['餐饮', ['expense', 'refund']],
    ['中国银行卡', ['shopping', 'exchange', 'adjustment']],
    ['内部转账', ['transfer']],
    ['钱包', ['transfer', 'refund']],
  ])('搜索 %s', (keyword, expected) => {
    expect(
      query({}, keyword)
        .rows.map((row) => row.id)
        .sort(),
    ).toEqual([...expected].sort());
  });
  it('无搜索结果返回空集合', () => expect(query({}, '从未存在的备注').rows).toHaveLength(0));
  it('类型多选采用 OR', () =>
    expect(
      query({ types: ['expense', 'refund'] })
        .rows.map((row) => row.id)
        .sort(),
    ).toEqual(['expense', 'refund', 'shopping']));
  it('多个账户可匹配转账和换汇任意一端，归档账户可查询', () => {
    expect(
      query({ accounts: ['a', 'b'] })
        .rows.map((row) => row.id)
        .sort(),
    ).toEqual(['exchange', 'expense', 'income', 'refund', 'transfer']);
    expect(query({ accounts: ['c'] }).rows).toHaveLength(3);
  });
  it('分类多选包含关联手续费', () =>
    expect(
      query({ categories: ['expense-0', 'expense-fee'] })
        .rows.map((row) => row.id)
        .sort(),
    ).toEqual(['exchange', 'expense', 'refund', 'transfer']));
  it('组合筛选采用 AND，日期边界包含起止当天', () => {
    expect(
      query({
        accounts: ['a'],
        types: ['expense'],
        categories: ['expense-0', 'expense-1'],
        start: '2024-02-28',
        end: '2024-02-28',
      }).rows.map((row) => row.id),
    ).toEqual(['expense']);
  });
  it('金额区间只比较指定原币，换汇到账和费用均可匹配', () => {
    expect(
      query({ minimum: '500', maximum: '600', amountCurrency: 'MYR' })
        .rows.map((row) => row.id)
        .sort(),
    ).toEqual(['exchange', 'income']);
    expect(query({ minimum: '999', maximum: '1001', amountCurrency: 'MYR' }).rows).toHaveLength(0);
    expect(
      query({ minimum: '1.99', maximum: '2.01', amountCurrency: 'MYR' }).rows.map((row) => row.id),
    ).toEqual(['transfer']);
  });
  it('换汇通过任意一方币种匹配', () => {
    expect(
      query({ currency: 'CNY' })
        .rows.map((row) => row.id)
        .sort(),
    ).toEqual(['adjustment', 'exchange', 'shopping']);
    expect(query({ currency: 'MYR' }).rows.some((row) => row.id === 'exchange')).toBe(true);
  });
  it.each([
    { minimum: '5', maximum: '1' },
    { minimum: '-1' },
    { maximum: 'NaN' },
    { minimum: '1.234' },
    { start: '2024-03-01', end: '2024-02-29' },
    { start: '2024-02-30' },
  ])('拒绝非法筛选 %j', (patch) =>
    expect(() => validateFilters({ ...emptyFilters('2024-02'), ...patch })).toThrow(),
  );
  it('日期升序与降序互逆，次级排序稳定', () =>
    expect(query({}, '', 'oldest').rows.map((row) => row.id)).toEqual(
      query()
        .rows.map((row) => row.id)
        .reverse(),
    ));
  it('金额排序按统一汇率，不直接比较原币数字', () => {
    expect(query({}, '', 'largest').rows[0].id).toBe('exchange');
    expect(query({}, '', 'smallest').rows[0].id).toBe('refund');
    expect(query({}, '', 'largest', null)).toMatchObject({
      sortReady: false,
      effectiveSort: 'newest',
    });
  });
  it('无汇率但同本币排序可用', () =>
    expect(
      query({ currency: 'MYR', types: ['income', 'expense', 'refund'] }, '', 'largest', null)
        .sortReady,
    ).toBe(true));
  it('清除条件恢复全部有效结果，逻辑删除不再匹配', () => {
    transactions[0].deletedAt = '2024-03-01T00:00:00Z';
    rows = buildHistoryRows(transactions, [], accounts);
    expect(query({ types: ['expense'] }).rows.map((row) => row.id)).toEqual(['shopping']);
    expect(query().rows).toHaveLength(5);
  });
});

describe('日历与统一聚合', () => {
  it('本金和调整不计消费，手续费和退款正确，月日及首页合计一致', () => {
    const daily = dailySummaries(rows, 'MYR', '1.7');
    expect(daily.get('2024-02-28')?.netExpense).toBe('11500');
    expect(daily.get('2024-02-29')?.netExpense).toBe('200');
    expect(summarizeRows(rows, 'MYR', '1.7')).toMatchObject({
      income: '50000',
      netExpense: '11700',
      surplus: '38300',
    });
    expect(monthlyCombinedSummary(transactions, '2024-02', 'MYR', '1.7').netExpense).toBe('11700');
  });
  it('分配日换算尾差，全部日期净支出相加等于范围汇总', () => {
    const tiny = [
      make('a', { accountId: 'c', amount: '0.01', localDateTime: '2024-02-01T12:00' }),
      make('b', { accountId: 'c', amount: '0.01', localDateTime: '2024-02-02T12:00' }),
    ];
    const data = buildHistoryRows(tiny, [], accounts),
      daily = dailySummaries(data, 'MYR', '1.7');
    expect([...daily.values()].map((item) => item.netExpense)).toEqual(['1', '0']);
    expect(
      [...daily.values()].reduce((sum, item) => sum + BigInt(item.netExpense), 0n).toString(),
    ).toBe(summarizeRows(data, 'MYR', '1.7').netExpense);
  });
  it('退款日允许负净支出且不变成收入', () => {
    const summary = dailySummaries(
      rows.filter((row) => row.type === 'refund'),
      'MYR',
      '1.7',
    ).get('2024-02-29');
    expect(summary).toMatchObject({ income: '0', netExpense: '-500' });
  });
  it.each([
    ['2024-02', 29],
    ['2023-02', 28],
    ['2026-04', 30],
    ['2026-12', 31],
  ])('%s 月历天数正确', (month, days) => {
    const cells = calendarDays(month);
    expect(cells.filter(Boolean)).toHaveLength(days);
    expect(cells.length % 7).toBe(0);
  });
  it('跨年、跨月及最近七天边界正确', () => {
    expect(moveMonth('2026-01', -1)).toBe('2025-12');
    expect(moveMonth('2026-12', 1)).toBe('2027-01');
    expect(datePreset('week', '2024-03-02')).toEqual({ start: '2024-02-25', end: '2024-03-02' });
    expect(datePreset('previous', '2024-03-02')).toEqual({
      start: '2024-02-01',
      end: '2024-02-29',
    });
  });
  it('按 businessDate 分组，不从 UTC 时间猜测当地日期', () => {
    const changed = {
      ...transactions[0],
      businessDate: '2024-02-29',
      occurredAt: '2024-02-28T23:30:00Z',
    };
    expect(buildHistoryRows([changed], [], accounts)[0].date).toBe('2024-02-29');
  });
  it('快捷补记复用原有草稿并按日期隔离，不覆盖今天草稿', () => {
    const settings = defaultSettings();
    const draft = getDraft(
      'history-test-2024-02-29',
      'expense',
      accounts,
      settings,
      undefined,
      undefined,
      '2024-02-29',
    );
    expect(draft.values.localDateTime.startsWith('2024-02-29T')).toBe(true);
    expect(getDraft('history-test-other', 'expense', accounts, settings).id).not.toBe(draft.id);
  });
  it('紧凑金额处理负数、大额，不经浮点金额累加', () => {
    expect(compactMinor('-500')).toBe('−5.00');
    expect(compactMinor('99999999999999').length).toBeLessThan(14);
  });
  it('切换币种或查询不会修改原交易', () => {
    const before = structuredClone(transactions);
    summarizeRows(rows, 'CNY', '1.7');
    query({}, '购物');
    expect(transactions).toEqual(before);
  });
});

describe('全年历史汇总', () => {
  it('全年查询含1月1日及12月31日，排除邻年，旧交易保持不变', () => {
    const before = structuredClone(rows);
    const data = [
      ...rows,
      { ...rows[0], id: 'start', date: '2024-01-01' },
      { ...rows[0], id: 'end', date: '2024-12-31' },
      { ...rows[0], id: 'outside', date: '2025-01-01' },
    ];
    const result = yearlyHistory(data, '2024', 'MYR', '1.7');
    expect(result.months).toHaveLength(12);
    expect(result.months[0].count).toBe(1);
    expect(result.months[11].count).toBe(1);
    expect(result.months.reduce((sum, month) => sum + month.count, 0)).toBe(rows.length + 2);
    expect(result.months[2]).toMatchObject({ count: 0, income: '0', netExpense: '0' });
    expect(rows).toEqual(before);
    expect(yearRange('2024')).toEqual({ start: '2024-01-01', end: '2024-12-31' });
    expect(() => yearRange('1899')).toThrow();
    expect(() => yearRange('10000')).toThrow();
  });
  it('复用月度口径排除转移本金和调整，费用一次，退款按到账月抵扣', () => {
    const refund = rows.find((row) => row.type === 'refund')!;
    const moved = rows.map((row) => (row.id === refund.id ? { ...row, date: '2024-03-01' } : row));
    const result = yearlyHistory(moved, '2024', 'MYR', '1.7');
    expect(result.months[1]).toMatchObject({
      income: '50000',
      netExpense: '12200',
      surplus: '37800',
    });
    expect(result.months[2]).toMatchObject({ netExpense: '-500', surplus: '500' });
    expect(result.total).toMatchObject({
      income: '50000',
      netExpense: '11700',
      surplus: '38300',
      missing: [],
    });
  });
  it('逐月折算后相加，切换显示币种或缺汇率保持可追溯的部分汇总', () => {
    const tiny = make('tiny', { accountId: 'c', amount: '0.01' });
    const data = buildHistoryRows(
      [tiny, { ...tiny, id: 'next-month', businessDate: '2024-03-01' }],
      [],
      accounts,
    );
    const result = yearlyHistory(data, '2024', 'MYR', '2');
    expect(result.months[1].netExpense).toBe('1');
    expect(result.months[2].netExpense).toBe('1');
    expect(result.total.netExpense).toBe('2');
    expect(yearlyHistory(data, '2024', 'CNY', '2').total.netExpense).toBe('2');
    expect(yearlyHistory(data, '2024', 'MYR', null).total).toMatchObject({
      netExpense: '0',
      missing: ['tiny', 'next-month'],
    });
  });
});

describe('旧字段与异常记录隔离', () => {
  it('缺少可选备注、历史汇率和当地时间可只读展示', () => {
    const raw = { ...transactions[0] };
    delete (raw as Partial<LedgerTransaction>).note;
    delete (raw as Partial<LedgerTransaction>).statisticsRate;
    delete (raw as Partial<LedgerTransaction>).localDateTime;
    expect(readStoredTransaction(raw)).toMatchObject({
      note: '',
      statisticsRate: null,
      localDateTime: '',
    });
  });
  it.each(['bad-amount', 'incomplete-exchange', 'invalid-date'])(
    '异常记录 %s 不使整个历史页崩溃',
    (kind) => {
      const raw = { ...transactions[0] };
      if (kind === 'bad-amount') raw.amountMinor = 'NaN';
      if (kind === 'incomplete-exchange') {
        raw.type = 'exchange';
        raw.toCurrency = null;
      }
      if (kind === 'invalid-date') raw.businessDate = '2024-02-30';
      expect(readStoredTransaction(raw)).toBeNull();
    },
  );
  it('未知历史分类仍能筛选且保留原 ID', () => {
    const raw = { ...transactions[0], categoryId: 'legacy-archived' };
    const data = buildHistoryRows([raw], [], accounts);
    expect(
      queryHistory(
        data,
        { ...emptyFilters('2024-02'), categories: ['legacy-archived'] },
        '',
        'newest',
        'MYR',
        null,
      ).rows,
    ).toHaveLength(1);
  });
});
