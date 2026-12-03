import { describe, expect, it } from 'vitest';
import {
  aggregateAnalytics,
  analyticsIndex,
  analyticsSeries,
  compareMonths,
  monthlyReport,
  statisticsRange,
} from '../../src/domain/analytics';
import { budgetUsage, validateBudget } from '../../src/domain/budgets';
import type { LedgerTransaction, MonthlyBudget } from '../../src/domain/models';
import { monthlyCombinedSummary } from '../../src/domain/summary';

function transaction(id: string, patch: Partial<LedgerTransaction> = {}): LedgerTransaction {
  return {
    id,
    groupId: id,
    type: 'expense',
    accountId: 'a',
    currency: 'MYR',
    amountMinor: '10000',
    toAccountId: null,
    toCurrency: null,
    receivedMinor: null,
    categoryId: 'expense-0',
    note: '',
    businessDate: '2024-10-05',
    localDateTime: '2024-10-05T12:00',
    occurredAt: '2024-10-05T04:00:00Z',
    timeZone: 'Asia/Shanghai',
    utcOffsetMinutes: 480,
    statisticsRate: '1.7',
    exchangeRate: null,
    fee: null,
    refundOfTransactionId: null,
    refundSourceMinor: null,
    refundSourceCurrency: null,
    createdAt: '2024-10-05T04:00:00Z',
    updatedAt: '2024-10-05T04:00:00Z',
    version: 1,
    deletedAt: null,
    ...patch,
  };
}
function fixture() {
  return [
    transaction('original', { businessDate: '2024-09-01' }),
    transaction('food'),
    transaction('shopping', {
      accountId: 'c',
      currency: 'CNY',
      amountMinor: '17000',
      categoryId: 'expense-1',
    }),
    transaction('income', { type: 'income', amountMinor: '50000', categoryId: 'income-0' }),
    transaction('transfer', {
      type: 'transfer',
      categoryId: null,
      amountMinor: '100000',
      toAccountId: 'b',
      toCurrency: 'MYR',
      receivedMinor: '100000',
      fee: { id: 'fee-t', mode: 'separate', currency: 'MYR', accountId: 'a', amountMinor: '200' },
    }),
    transaction('exchange', {
      type: 'exchange',
      categoryId: null,
      currency: 'CNY',
      amountMinor: '100000',
      accountId: 'c',
      toAccountId: 'a',
      toCurrency: 'MYR',
      receivedMinor: '58000',
      exchangeRate: { myrMinor: '58000', cnyMinor: '100000' },
      fee: { id: 'fee-x', mode: 'included', accountId: 'a', currency: 'MYR', amountMinor: '500' },
    }),
    transaction('refund', {
      type: 'refund',
      amountMinor: '4000',
      refundOfTransactionId: 'original',
      refundSourceMinor: '4000',
      refundSourceCurrency: 'MYR',
      businessDate: '2024-10-10',
    }),
  ];
}
const range = { start: '2024-10-01', end: '2024-10-31' };
function summary(
  data = fixture(),
  rate: string | null = '1.7',
  basis: 'reference' | 'historical' = 'reference',
) {
  return aggregateAnalytics(analyticsIndex(data, 'MYR', rate, basis), range.start, range.end);
}
const budget: MonthlyBudget = {
  id: 'budget:2024-10',
  month: '2024-10',
  currency: 'MYR',
  totalBudget: '20000',
  categoryBudgets: { 'expense-0': '6000', 'expense-1': '10000' },
  createdAt: '',
  updatedAt: '',
  version: 1,
  deletedAt: null,
};

describe('统一财务统计', () => {
  it('普通收入、消费、退款、净支出与结余准确；转移本金不计入，费用一次', () => {
    const result = summary();
    expect(result).toMatchObject({
      income: '50000',
      consumption: '20700',
      refunds: '4000',
      netExpense: '16700',
      surplus: '33300',
      missing: [],
      count: 6,
      days: 2,
    });
    expect(result.categories.find((item) => item.id === 'expense-fee')).toMatchObject({
      consumption: '700',
      netExpense: '700',
    });
    expect(result.categories.find((item) => item.id === 'expense-0')).toMatchObject({
      consumption: '10000',
      refunds: '4000',
      netExpense: '6000',
    });
    expect(result.categories.reduce((sum, item) => sum + BigInt(item.netExpense), 0n)).toBe(16700n);
    expect(result.categories.reduce((sum, item) => sum + item.share, 0)).toBe(10000);
  });
  it('默认参考口径与既有月度合并一致，切币不改变原记录或成交比值', () => {
    const data = fixture(),
      before = structuredClone(data);
    const result = summary(data);
    expect(result.netExpense).toBe(
      monthlyCombinedSummary(data, '2024-10', 'MYR', '1.7').netExpense,
    );
    expect(
      aggregateAnalytics(analyticsIndex(data, 'CNY', '1.7'), range.start, range.end),
    ).toMatchObject({
      income: '85000',
      consumption: '35190',
      refunds: '6800',
      netExpense: '28390',
      surplus: '56610',
    });
    expect(data).toEqual(before);
  });
  it('历史依据优先和参考估算显式分离，修改参考汇率不会伪改历史', () => {
    const data = fixture();
    expect(summary(data, '2').netExpense).toBe('15200');
    expect(summary(data, '2', 'historical').netExpense).toBe('16700');
    expect(summary(data, '2', 'historical').estimated).toEqual([]);
    const edited = data.map((item) =>
      item.id === 'shopping' ? { ...item, statisticsRate: null, version: item.version + 1 } : item,
    );
    expect(summary(edited, '2', 'historical')).toMatchObject({
      netExpense: '15200',
      estimated: ['shopping'],
    });
  });
  it.each([null, '0', '-1', 'invalid'])('参考汇率 %s 不伪造异币总额', (rate) => {
    const result = summary(fixture(), rate);
    expect(result).toMatchObject({
      consumption: '10700',
      netExpense: '6700',
      missing: ['shopping'],
    });
    expect(result.original.CNY.consumption).toBe(17000n);
  });
  it('历史依据缺失且参考无效时保持不完整；可靠历史依据仍可用', () => {
    expect(summary(fixture(), '0', 'historical').missing).toEqual([]);
    const data = fixture();
    data[2].statisticsRate = null;
    expect(summary(data, null, 'historical').missing).toEqual(['shopping']);
  });
  it('退款超过本期消费时保留负净额，环形图不产生负扇区或假占比', () => {
    const data = [
      transaction('refund-only', {
        type: 'refund',
        amountMinor: '15000',
        refundOfTransactionId: 'earlier',
        refundSourceMinor: '15000',
        refundSourceCurrency: 'MYR',
        categoryId: 'legacy-archived',
      }),
    ];
    const result = summary(data);
    expect(result).toMatchObject({
      consumption: '0',
      refunds: '15000',
      netExpense: '-15000',
      surplus: '15000',
    });
    expect(result.categories[0]).toMatchObject({
      id: 'legacy-archived',
      share: 0,
      netExpense: '-15000',
    });
  });
  it('跨月历史部分退款分配尾差，三次退款恰好抵回原消费换算额', () => {
    const original = transaction('tiny', {
      currency: 'CNY',
      amountMinor: '3',
      statisticsRate: '2',
      businessDate: '2024-09-01',
    });
    const refunds = ['2024-10-01', '2024-11-01', '2024-12-01'].map((date, index) =>
      transaction(`r-${index}`, {
        type: 'refund',
        refundSourceCurrency: 'CNY',
        refundSourceMinor: '1',
        refundOfTransactionId: 'tiny',
        statisticsRate: '2',
        businessDate: date,
      }),
    );
    const index = analyticsIndex([original, ...refunds], 'MYR', null, 'historical');
    expect(
      refunds.map(
        (item) => aggregateAnalytics(index, item.businessDate, item.businessDate).refunds,
      ),
    ).toEqual(['1', '0', '1']);
    expect(aggregateAnalytics(index, '2024-01-01', '2024-12-31').netExpense).toBe('0');
  });
  it('日/月趋势、分类和范围合计一致，跨年日期及年初年末均包含', () => {
    const data = [
      ...fixture(),
      transaction('last', { businessDate: '2024-12-31' }),
      transaction('next', { businessDate: '2025-01-01' }),
    ];
    const index = analyticsIndex(data, 'MYR', '1.7');
    const month = analyticsSeries(index, range.start, range.end, false);
    expect(month).toHaveLength(31);
    expect(month.reduce((sum, bucket) => sum + BigInt(bucket.summary.netExpense), 0n)).toBe(16700n);
    const annual = analyticsSeries(index, '2024-01-01', '2024-12-31', true);
    expect(annual).toHaveLength(12);
    expect(annual.reduce((sum, bucket) => sum + BigInt(bucket.summary.netExpense), 0n)).toBe(
      BigInt(aggregateAnalytics(index, '2024-01-01', '2024-12-31').netExpense),
    );
    expect(statisticsRange('week', '2025-01-01')).toEqual({
      start: '2024-12-30',
      end: '2025-01-05',
    });
    expect(statisticsRange('month', '2024-02-29')).toEqual({
      start: '2024-02-01',
      end: '2024-02-29',
    });
    expect(statisticsRange('year', '2024-02-29')).toEqual({
      start: '2024-01-01',
      end: '2024-12-31',
    });
    expect(statisticsRange('week', '9999-12-31').end).toBe('9999-12-31');
  });
  it('编辑、删除及不同缓存键重新计算，不复用旧数字', () => {
    const data = fixture(),
      first = analyticsIndex(data, 'MYR', '1.7');
    expect(analyticsIndex(data, 'MYR', '1.7')).toBe(first);
    const before = aggregateAnalytics(first, range.start, range.end);
    expect(aggregateAnalytics(first, range.start, range.end)).toBe(before);
    const edited = data.map((item) =>
      item.id === 'food' ? { ...item, amountMinor: '20000' } : item,
    );
    expect(summary(edited).netExpense).toBe('26700');
    expect(
      summary(
        edited.map((item) => (item.id === 'food' ? { ...item, deletedAt: '2024-10-11' } : item)),
      ).netExpense,
    ).toBe('6700');
    expect(
      aggregateAnalytics(analyticsIndex(data, 'MYR', '2'), range.start, range.end).netExpense,
    ).toBe('15200');
  });
  it('两万条记录缓存可复用，按原币合计分配到分，日桶不重复扫描全库', () => {
    const data = Array.from({ length: 20000 }, (_, id) =>
      transaction(`perf-${id}`, {
        currency: 'CNY',
        amountMinor: '1',
        businessDate: `2024-10-${String((id % 31) + 1).padStart(2, '0')}`,
      }),
    );
    const index = analyticsIndex(data, 'MYR', '2');
    expect(summary(data, '2').netExpense).toBe('10000');
    expect(
      analyticsSeries(index, range.start, range.end, false).reduce(
        (total, day) => total + BigInt(day.summary.netExpense),
        0n,
      ),
    ).toBe(10000n);
  });
});

describe('预算与报告边界', () => {
  it('总预算与分类预算独立，不叠加或跨月结转', () => {
    const values = validateBudget({
      month: '2024-10',
      currency: 'MYR',
      total: '200',
      categories: { 'expense-0': '60', 'expense-1': '40', 'legacy-archived': '0' },
    });
    expect(values).toMatchObject({
      totalBudget: '20000',
      categoryBudgets: { 'expense-0': '6000', 'expense-1': '4000', 'legacy-archived': '0' },
    });
    expect(budgetUsage(values.totalBudget!, summary().netExpense)).toMatchObject({
      remaining: '3300',
      status: '接近上限',
      percent: '83.5%',
    });
  });
  it.each([
    ['10000', '7900', '正常', 79],
    ['10000', '8000', '接近上限', 80],
    ['10000', '10000', '已达上限', 100],
    ['10000', '12000', '已超支', 100],
    ['10000', '-5000', '退款净额', 0],
    ['0', '0', '正常', 0],
    ['0', '1', '已超支', 100],
    ['0', '-1', '退款净额', 0],
  ])('预算%s、使用%s显示状态%s且进度有效', (limit, used, status, width) => {
    const result = budgetUsage(limit as string, used as string);
    expect(result).toMatchObject({
      status,
      width,
      remaining: (BigInt(limit) - BigInt(used)).toString(),
    });
  });
  it('缺少汇率不对预算控制做确定结论，非法预算及月份被拒绝', () => {
    expect(budgetUsage('100', '200', false).status).toBe('不完整');
    for (const total of ['-1', 'NaN', '1.001'])
      expect(() =>
        validateBudget({ month: '2024-10', currency: 'MYR', total, categories: {} }),
      ).toThrow();
    expect(() =>
      validateBudget({ month: '2024-13', currency: 'CNY', total: '0', categories: {} }),
    ).toThrow();
    expect(
      validateBudget({ month: '2024-10', currency: 'CNY', total: '', categories: {} }).totalBudget,
    ).toBeNull();
  });
  it('月报收支、分类、预算、环比和本地总结由真实数字产生', () => {
    const index = analyticsIndex(fixture(), 'MYR', '1.7');
    const report = monthlyReport(index, '2024-10', budget);
    expect(report.current).toMatchObject({ income: '50000', netExpense: '16700', days: 2 });
    expect(report.expenseChange).toMatchObject({
      direction: 'increase',
      delta: '6700',
      percent: '67.0%',
    });
    expect(report.summary).toContain('增加');
    expect(report.summary).toContain('购物');
    expect(report.usage).toMatchObject({ remaining: '3300', status: '接近上限' });
    expect(monthlyReport(index, '2024-10').summary).not.toContain('总预算');
  });
  it('无交易不是已知零消费，零基数/负净额/缺失数据不发生除零或错误百分比', () => {
    expect(compareMonths('100', '0', true, true)).toMatchObject({
      percent: null,
      note: '上月为0，仅比较金额',
    });
    expect(compareMonths('-100', '100', true, true).percent).toBeNull();
    expect(compareMonths('100', '-100', true, true).percent).toBeNull();
    expect(compareMonths('100', '0', false, true).delta).toBeNull();
    expect(compareMonths('100', '100', true, false).delta).toBeNull();
    const empty = monthlyReport(analyticsIndex([], 'MYR', null), '2024-10');
    expect(empty.summary).toContain('不能据此认定没有消费');
    expect(empty.expenseChange.note).toBe('暂无可比数据');
  });
  it('旧字段异常或汇率缺失时不生成消费改善或预算正常的虚假结论', () => {
    const index = analyticsIndex(fixture(), 'MYR', null);
    expect(monthlyReport(index, '2024-10', budget).summary).toContain('无法完整统计');
    expect(monthlyReport(index, '2024-10', budget).summary).not.toContain('未超出');
    expect(
      monthlyReport(analyticsIndex(fixture(), 'MYR', '1.7'), '2024-10', budget, undefined, 1)
        .expenseChange.delta,
    ).toBeNull();
  });
});
