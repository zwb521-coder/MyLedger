import type {
  AppSettings,
  Currency,
  LedgerTransaction,
  MonthlyBudget,
  StatisticsBasis,
  MonthlyRate,
} from './models';
import { transactionContributions } from './summary';
import { convertAssets, normalizeRate, roundDivide } from './money';
import { monthRange, moveMonth, yearRange, historyCategoryName } from './history';
import { compareLedgerTime } from './transaction-assets';
import { budgetUsage } from './budgets';
import { monthRate } from './monthly-rates';

type Field = 'income' | 'consumption' | 'refunds';
export interface AnalyticsSlice {
  id: string;
  date: string;
  category: string;
  field: Field;
  original: bigint;
  source: Currency;
  value: bigint | null;
  basis: 'native' | 'historical' | 'reference' | 'monthly' | 'missing';
}
export interface CategoryTotal {
  id: string;
  consumption: string;
  refunds: string;
  netExpense: string;
  share: number;
}
export interface AnalyticsSummary {
  income: string;
  consumption: string;
  refunds: string;
  netExpense: string;
  surplus: string;
  categories: CategoryTotal[];
  missing: string[];
  estimated: string[];
  count: number;
  days: number;
  original: Record<Currency, Record<Field, bigint>>;
}
export interface AnalyticsIndex {
  transactions: LedgerTransaction[];
  slices: AnalyticsSlice[];
  currency: Currency;
  basis: StatisticsBasis | 'monthly';
  monthlyRates?: MonthlyRate[];
  rate: string | null;
  invalidReference: boolean;
  queries: Map<string, AnalyticsSummary>;
  byDate: Map<string, AnalyticsSlice[]>;
  recordsByDate: Map<string, LedgerTransaction[]>;
}
function safeRate(value: string | null | undefined) {
  if (!value) return null;
  try {
    return normalizeRate(value);
  } catch {
    return null;
  }
}
const cache = new WeakMap<LedgerTransaction[], Map<string, AnalyticsIndex>>();
/** Allocate conversion cents once per month (reference) or per historical operation/refund chain. */
export function analyticsIndex(
  transactions: LedgerTransaction[],
  currency: Currency,
  rate: string | null,
  basis: StatisticsBasis = 'reference',
  monthlyRates?: MonthlyRate[],
): AnalyticsIndex {
  const key = `${currency}/${rate}/${basis}/${monthlyRates === undefined ? 'legacy' : JSON.stringify(monthlyRates.map((r) => [r.month, r.rate, r.version]).sort())}`;
  const found = cache.get(transactions)?.get(key);
  if (found) return found;
  const reference = safeRate(rate);
  const active = transactions
    .filter((item) => !item.deletedAt)
    .sort((a, b) => a.businessDate.localeCompare(b.businessDate) || compareLedgerTime(a, b));
  const slices: AnalyticsSlice[] = [];
  const cumulative = new Map<string, { original: bigint; converted: bigint }>();
  for (const transaction of active) {
    transactionContributions(transaction).forEach((part, partIndex) => {
      const original = BigInt(part.minor);
      const monthly =
        monthlyRates === undefined
          ? null
          : monthRate(monthlyRates, transaction.businessDate.slice(0, 7));
      const historical =
        monthlyRates === undefined && basis === 'historical'
          ? safeRate(transaction.statisticsRate)
          : null;
      const chosen = monthlyRates === undefined ? (historical ?? reference) : monthly;
      const kind =
        part.source === currency
          ? 'native'
          : monthly
            ? 'monthly'
            : monthlyRates !== undefined
              ? 'missing'
              : historical
                ? 'historical'
                : reference
                  ? 'reference'
                  : 'missing';
      let value: bigint | null = part.source === currency ? original : null;
      if (part.source !== currency && chosen) {
        const group =
          monthlyRates !== undefined || basis === 'reference'
            ? `${transaction.businessDate.slice(0, 7)}/${part.field}/${part.source}`
            : part.field === 'refunds'
              ? `refund/${transaction.refundOfTransactionId}/${part.source}/${chosen}`
              : `${transaction.id}/${partIndex}`;
        const before = cumulative.get(group) ?? { original: 0n, converted: 0n };
        const next = before.original + original;
        const converted = BigInt(
          convertAssets(
            part.source === 'MYR' ? next.toString() : '0',
            part.source === 'CNY' ? next.toString() : '0',
            chosen,
            currency,
          ),
        );
        value = converted - before.converted;
        cumulative.set(group, { original: next, converted });
      }
      slices.push({
        id: transaction.id,
        date: transaction.businessDate,
        field: part.field,
        category: part.category ?? 'uncategorized',
        original,
        source: part.source,
        value,
        basis: kind,
      });
    });
  }
  const byDate = new Map<string, AnalyticsSlice[]>(),
    recordsByDate = new Map<string, LedgerTransaction[]>();
  for (const slice of slices) {
    const group = byDate.get(slice.date) ?? [];
    group.push(slice);
    byDate.set(slice.date, group);
  }
  for (const transaction of active) {
    const group = recordsByDate.get(transaction.businessDate) ?? [];
    group.push(transaction);
    recordsByDate.set(transaction.businessDate, group);
  }
  const result: AnalyticsIndex = {
    transactions: active,
    slices,
    currency,
    rate: reference,
    basis: monthlyRates === undefined ? basis : 'monthly',
    monthlyRates,
    invalidReference: monthlyRates === undefined && !!rate && !reference,
    queries: new Map(),
    byDate,
    recordsByDate,
  };
  const map = cache.get(transactions) ?? new Map();
  map.set(key, result);
  if (map.size > 8) map.delete(map.keys().next().value!);
  cache.set(transactions, map);
  return result;
}
export function aggregateAnalytics(
  index: AnalyticsIndex,
  start: string,
  end: string,
  ids?: Set<string>,
): AnalyticsSummary {
  const key = `${start}/${end}`;
  const cached = !ids && index.queries.get(key);
  if (cached) return cached;
  const values = { income: 0n, consumption: 0n, refunds: 0n };
  const original = { MYR: { ...values }, CNY: { ...values } };
  const missing = new Set<string>(),
    estimated = new Set<string>();
  const categories = new Map<string, { consumption: bigint; refunds: bigint }>();
  for (const part of start === end ? (index.byDate.get(start) ?? []) : index.slices) {
    if (part.date < start || part.date > end || (ids && !ids.has(part.id))) continue;
    original[part.source][part.field] += part.original;
    if (part.value === null) missing.add(part.id);
    if (part.basis === 'reference') estimated.add(part.id);
    if (part.field !== 'income') {
      const category = categories.get(part.category) ?? { consumption: 0n, refunds: 0n };
      category[part.field] += part.value ?? 0n;
      categories.set(part.category, category);
    }
    values[part.field] += part.value ?? 0n;
  }
  let cumulative = 0n,
    previous = 0n;
  const ranked = [...categories]
    .sort((a, b) => {
      const delta = b[1].consumption - b[1].refunds - (a[1].consumption - a[1].refunds);
      return delta > 0n ? 1 : delta < 0n ? -1 : a[0].localeCompare(b[0]);
    })
    .map(([id, item]) => {
      cumulative += item.consumption;
      const share =
        values.consumption > 0n ? roundDivide(cumulative * 10000n, values.consumption) : 0n;
      const result = {
        id,
        consumption: item.consumption.toString(),
        refunds: item.refunds.toString(),
        netExpense: (item.consumption - item.refunds).toString(),
        share: Number(share - previous),
      };
      previous = share;
      return result;
    });
  const records = (
    start === end ? (index.recordsByDate.get(start) ?? []) : index.transactions
  ).filter(
    (item) => item.businessDate >= start && item.businessDate <= end && (!ids || ids.has(item.id)),
  );
  const result = {
    income: values.income.toString(),
    consumption: values.consumption.toString(),
    refunds: values.refunds.toString(),
    netExpense: (values.consumption - values.refunds).toString(),
    surplus: (values.income - values.consumption + values.refunds).toString(),
    original,
    missing: [...missing],
    estimated: [...estimated],
    categories: ranked,
    count: records.length,
    days: new Set(records.map((item) => item.businessDate)).size,
  };
  if (!ids) {
    index.queries.set(key, result);
    if (index.queries.size > 100) index.queries.delete(index.queries.keys().next().value!);
  }
  return result;
}
export function statisticsIndex(
  transactions: LedgerTransaction[],
  currency: Currency,
  settings: AppSettings,
  monthlyRates?: MonthlyRate[],
) {
  return analyticsIndex(
    transactions,
    currency,
    settings.assetRate,
    settings.statisticsBasis ?? 'reference',
    monthlyRates,
  );
}
export function categoryLabel(id: string) {
  return id === 'uncategorized' ? '未分类' : historyCategoryName(id);
}
export type StatisticsPeriod = 'week' | 'month' | 'year';
export function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
export function statisticsRange(period: StatisticsPeriod, date: string) {
  if (period === 'year') return yearRange(date.slice(0, 4));
  if (period === 'month') return monthRange(date.slice(0, 7));
  const weekday = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
  const start = shiftDate(date, -weekday);
  const end = shiftDate(start, 6);
  return {
    start: start < '1900-01-01' ? '1900-01-01' : start,
    end: end.startsWith('+') || end > '9999-12-31' ? '9999-12-31' : end,
  };
}
export function analyticsSeries(
  index: AnalyticsIndex,
  start: string,
  end: string,
  monthly: boolean,
  ids?: Set<string>,
) {
  const result: { key: string; start: string; end: string; summary: AnalyticsSummary }[] = [];
  for (let date = monthly ? `${start.slice(0, 7)}-01` : start; date <= end;) {
    const range = monthly ? monthRange(date.slice(0, 7)) : { start: date, end: date };
    const first = range.start < start ? start : range.start,
      last = range.end > end ? end : range.end;
    result.push({
      key: monthly ? date.slice(0, 7) : date,
      start: first,
      end: last,
      summary: aggregateAnalytics(index, first, last, ids),
    });
    if (date === '9999-12-31' || (monthly && date.startsWith('9999-12'))) break;
    date = monthly ? `${moveMonth(date.slice(0, 7), 1)}-01` : shiftDate(date, 1);
  }
  return result;
}
export function compareMonths(
  current: string,
  previous: string,
  available: boolean,
  complete: boolean,
) {
  if (!available || !complete)
    return { direction: 'unknown', delta: null, percent: null, note: '暂无可比数据' };
  const now = BigInt(current),
    before = BigInt(previous),
    delta = now - before;
  const percent =
    before > 0n && now >= 0n ? ((delta < 0n ? -delta : delta) * 1000n) / before : null;
  return {
    direction: delta > 0n ? 'increase' : delta < 0n ? 'decrease' : 'same',
    delta: delta.toString(),
    percent: percent === null ? null : `${percent / 10n}.${percent % 10n}%`,
    note:
      before === 0n
        ? '上月为0，仅比较金额'
        : before < 0n || now < 0n
          ? '含退款净额，仅比较金额'
          : '',
  };
}
export function monthlyReport(
  index: AnalyticsIndex,
  month: string,
  budget?: MonthlyBudget,
  budgetIndex = index,
  invalid = 0,
) {
  const currentRange = monthRange(month),
    previousRange = monthRange(moveMonth(month, -1));
  const current = aggregateAnalytics(index, currentRange.start, currentRange.end),
    previous = aggregateAnalytics(index, previousRange.start, previousRange.end);
  const complete = !invalid && !current.missing.length && !previous.missing.length;
  const incomeChange = compareMonths(current.income, previous.income, !!previous.count, complete);
  const expenseChange = compareMonths(
    current.netExpense,
    previous.netExpense,
    !!previous.count,
    complete,
  );
  const used = aggregateAnalytics(budgetIndex, currentRange.start, currentRange.end);
  const usage =
    budget?.totalBudget !== null && budget?.totalBudget !== undefined
      ? budgetUsage(budget.totalBudget, used.netExpense, !invalid && !used.missing.length)
      : null;
  const largest = current.categories.find((item) => BigInt(item.netExpense) > 0n);
  const sentences: string[] = [];
  if (!current.count) sentences.push('本月尚未记录交易，不能据此认定没有消费。');
  else if (invalid || current.missing.length)
    sentences.push('部分交易无法完整统计，暂不判断消费趋势。');
  else {
    sentences.push(
      expenseChange.direction === 'decrease'
        ? '本月已记录净支出较上月减少。'
        : expenseChange.direction === 'increase'
          ? '本月已记录净支出较上月增加。'
          : expenseChange.direction === 'same'
            ? '本月已记录净支出与上月持平。'
            : '上月暂无可比数据。',
    );
    if (largest) sentences.push(`${categoryLabel(largest.id)}是本月净支出最高的类别。`);
    if (usage)
      sentences.push(
        usage.status === '不完整'
          ? '预算使用统计尚不完整。'
          : usage.status === '已超支'
            ? '本月已超出总预算。'
            : usage.status === '已达上限'
              ? '本月总预算已用完。'
              : '按已记录交易，本月未超出总预算。',
      );
  }
  return {
    month,
    current,
    previous,
    incomeChange,
    expenseChange,
    budget: budget ?? null,
    budgetSummary: used,
    usage,
    invalidCount: invalid,
    summary: sentences.join(''),
  };
}
export type MonthlyReport = ReturnType<typeof monthlyReport>;
export function historyLink(start: string, end: string, category?: string) {
  const query = new URLSearchParams({ start, end });
  if (category) query.set('category', category);
  return `#/bills?${query}`;
}
