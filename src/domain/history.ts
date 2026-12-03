import type { Account, Currency, LedgerEntry, LedgerTransaction } from './models';
import { categoryName, expenseCategories, incomeCategories } from './categories';
import { combinedSummary } from './summary';
import { convertAssets, parseMoney, roundDivide } from './money';
import { isDateKey, isMinor } from './stored-transactions';
import { compareLedgerTime } from './transaction-assets';

export type HistoryType = LedgerTransaction['type'] | 'adjustment';
export const historyLabels: Record<HistoryType, string> = {
  income: '收入',
  expense: '支出',
  transfer: '内部转账',
  exchange: '换汇',
  refund: '退款',
  adjustment: '余额调整',
};
export interface HistoryRow {
  id: string;
  type: HistoryType;
  date: string;
  occurredAt: string;
  createdAt: string;
  transaction?: LedgerTransaction;
  adjustment?: LedgerEntry;
  accountIds: string[];
  categoryIds: string[];
  currencies: Currency[];
  amount: string;
  currency: Currency;
  components: { minor: string; currency: Currency }[];
  search: string;
}
export interface HistoryFilters {
  start: string;
  end: string;
  types: HistoryType[];
  accounts: string[];
  categories: string[];
  currency: '' | Currency;
  minimum: string;
  maximum: string;
  amountCurrency: Currency;
}
export type HistorySort = 'newest' | 'oldest' | 'largest' | 'smallest';
export function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}
export function monthRange(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('请选择有效月份。');
  const [year, unit] = month.split('-').map(Number);
  return {
    start: `${month}-01`,
    end: `${month}-${new Date(Date.UTC(year, unit, 0)).getUTCDate()}`,
  };
}
export function yearRange(year: string) {
  if (!/^\d{4}$/.test(year) || year < '1900' || year > '9999')
    throw new Error('请选择 1900 至 9999 年之间的年份。');
  return { start: `${year}-01-01`, end: `${year}-12-31` };
}
export function moveMonth(month: string, amount: number) {
  const [year, unit] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, unit - 1 + amount, 1));
  return date.toISOString().slice(0, 7);
}
export function emptyFilters(month = currentMonth(), currency: Currency = 'MYR'): HistoryFilters {
  return {
    ...monthRange(month),
    types: [],
    accounts: [],
    categories: [],
    currency: '',
    minimum: '',
    maximum: '',
    amountCurrency: currency,
  };
}
export function datePreset(preset: string, today: string) {
  if (preset === 'all') return { start: '1900-01-01', end: '9999-12-31' };
  if (preset === 'today') return { start: today, end: today };
  if (preset === 'week') {
    const date = new Date(`${today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - 6);
    return { start: date.toISOString().slice(0, 10), end: today };
  }
  return monthRange(preset === 'previous' ? moveMonth(today.slice(0, 7), -1) : today.slice(0, 7));
}
export function validateFilters(value: HistoryFilters) {
  if (!isDateKey(value.start) || !isDateKey(value.end) || value.start > value.end)
    throw new Error('开始日期不能晚于结束日期，请填写有效日期。');
  const low = value.minimum.trim() ? BigInt(parseMoney(value.minimum)) : null;
  const high = value.maximum.trim() ? BigInt(parseMoney(value.maximum)) : null;
  if ((low !== null && low < 0n) || (high !== null && high < 0n))
    throw new Error('金额范围须为非负数，按原币金额的绝对值筛选。');
  if (low !== null && high !== null && low > high) throw new Error('最低金额不能大于最高金额。');
  return { low, high };
}
export function historyCategoryName(id: string) {
  return id === 'expense-fee'
    ? '手续费'
    : [...expenseCategories, ...incomeCategories].some((item) => item.id === id)
      ? categoryName(id)
      : `历史分类（${id}）`;
}
export function buildHistoryRows(
  transactions: LedgerTransaction[],
  adjustments: LedgerEntry[],
  accounts: Account[],
) {
  const names = new Map(accounts.map((item) => [item.id, item.name]));
  const rows: HistoryRow[] = transactions
    .filter((item) => !item.deletedAt)
    .map((item) => {
      const accountIds = [
        ...new Set(
          [item.accountId, item.toAccountId, item.fee?.accountId].filter(
            (id): id is string => !!id,
          ),
        ),
      ];
      const categoryIds = [
        ...new Set(
          [item.categoryId, item.fee ? 'expense-fee' : null].filter((id): id is string => !!id),
        ),
      ];
      const components = [
        { minor: item.amountMinor, currency: item.currency },
        ...(item.toCurrency && item.receivedMinor
          ? [{ minor: item.receivedMinor, currency: item.toCurrency }]
          : []),
        ...(item.fee ? [{ minor: item.fee.amountMinor, currency: item.fee.currency }] : []),
      ];
      return {
        id: item.id,
        type: item.type,
        date: item.businessDate,
        occurredAt: item.occurredAt,
        createdAt: item.createdAt,
        transaction: item,
        accountIds,
        categoryIds,
        currencies: [...new Set(components.map((part) => part.currency))],
        amount: item.amountMinor,
        currency: item.currency,
        components,
        search: [
          item.note,
          historyLabels[item.type],
          ...categoryIds.map(historyCategoryName),
          ...accountIds.map((id) => names.get(id) ?? id),
        ]
          .join(' ')
          .normalize('NFKC')
          .toLocaleLowerCase(),
      };
    });
  for (const entry of adjustments) {
    if (
      entry.deletedAt ||
      entry.kind !== 'balance_adjustment' ||
      !isMinor(entry.amountMinor) ||
      !isDateKey(entry.businessDate)
    )
      continue;
    const amount = (
      BigInt(entry.amountMinor) < 0n ? -BigInt(entry.amountMinor) : BigInt(entry.amountMinor)
    ).toString();
    rows.push({
      id: entry.id,
      type: 'adjustment',
      date: entry.businessDate,
      occurredAt: entry.occurredAt,
      createdAt: entry.createdAt,
      adjustment: entry,
      accountIds: [entry.accountId],
      categoryIds: [],
      currencies: [entry.currency],
      amount,
      currency: entry.currency,
      components: [{ minor: amount, currency: entry.currency }],
      search: ['余额调整', entry.note ?? '', names.get(entry.accountId) ?? entry.accountId]
        .join(' ')
        .normalize('NFKC')
        .toLocaleLowerCase(),
    });
  }
  return rows;
}
export function sortAmount(
  row: HistoryRow,
  currency: Currency,
  rate: string | null,
): bigint | null {
  if (row.currency === currency) return BigInt(row.amount);
  if (!rate) return null;
  return BigInt(
    convertAssets(
      row.currency === 'MYR' ? row.amount : '0',
      row.currency === 'CNY' ? row.amount : '0',
      rate,
      currency,
    ),
  );
}
export function queryHistory(
  rows: HistoryRow[],
  filters: HistoryFilters,
  keyword: string,
  sort: HistorySort,
  currency: Currency,
  rate: string | null,
) {
  const { low, high } = validateFilters(filters);
  const words = keyword.trim().normalize('NFKC').toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const result = rows.filter(
    (row) =>
      row.date >= filters.start &&
      row.date <= filters.end &&
      (!filters.types.length || filters.types.includes(row.type)) &&
      (!filters.accounts.length || filters.accounts.some((id) => row.accountIds.includes(id))) &&
      (!filters.categories.length ||
        filters.categories.some((id) => row.categoryIds.includes(id))) &&
      (!filters.currency || row.currencies.includes(filters.currency)) &&
      words.every((word) => row.search.includes(word)) &&
      ((low === null && high === null) ||
        row.components.some(
          (part) =>
            part.currency === filters.amountCurrency &&
            (low === null || BigInt(part.minor) >= low) &&
            (high === null || BigInt(part.minor) <= high),
        )),
  );
  const amounts = new Map(result.map((row) => [row.id, sortAmount(row, currency, rate)]));
  const sortReady = [...amounts.values()].every((value) => value !== null);
  const effective = (sort === 'largest' || sort === 'smallest') && !sortReady ? 'newest' : sort;
  result.sort((a, b) => {
    const chronological = a.date.localeCompare(b.date) || compareLedgerTime(a, b);
    if (effective === 'newest') return -chronological;
    if (effective === 'oldest') return chronological;
    const delta = amounts.get(a.id)! - amounts.get(b.id)!;
    return delta === 0n
      ? -chronological
      : (delta > 0n ? 1 : -1) * (effective === 'largest' ? -1 : 1);
  });
  return { rows: result, sortReady, effectiveSort: effective };
}
export function summarizeRows(rows: HistoryRow[], currency: Currency, rate: string | null) {
  return combinedSummary(
    rows.flatMap((row) => (row.transaction ? [row.transaction] : [])),
    currency,
    rate,
  );
}
/** Sum the displayed monthly amounts so annual totals agree with monthly drill-downs. */
export function yearlyHistory(
  rows: HistoryRow[],
  year: string,
  currency: Currency,
  rate: string | null,
) {
  const range = yearRange(year);
  const groups = new Map<string, HistoryRow[]>();
  for (const row of rows) {
    if (row.date < range.start || row.date > range.end) continue;
    const month = row.date.slice(0, 7);
    const records = groups.get(month) ?? [];
    records.push(row);
    groups.set(month, records);
  }
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = `${year}-${String(index + 1).padStart(2, '0')}`;
    const records = groups.get(month) ?? [];
    return { month, count: records.length, ...summarizeRows(records, currency, rate) };
  });
  const sum = (field: 'income' | 'netExpense' | 'surplus') =>
    months.reduce((total, month) => total + BigInt(month[field]), 0n).toString();
  return {
    months,
    total: {
      income: sum('income'),
      netExpense: sum('netExpense'),
      surplus: sum('surplus'),
      missing: [...new Set(months.flatMap((month) => month.missing))],
    },
  };
}
/** Allocate monthly conversion rounding across days so calendar cells add to the same summary. */
export function dailySummaries(rows: HistoryRow[], currency: Currency, rate: string | null) {
  const grouped = new Map<string, HistoryRow[]>();
  for (const row of rows) {
    const group = grouped.get(row.date) ?? [];
    group.push(row);
    grouped.set(row.date, group);
  }
  const cumulative = {
    MYR: { income: 0n, consumption: 0n, refunds: 0n },
    CNY: { income: 0n, consumption: 0n, refunds: 0n },
  };
  const previous = { income: 0n, consumption: 0n, refunds: 0n };
  const result = new Map<string, ReturnType<typeof summarizeRows>>();
  for (const [date, records] of [...grouped].sort(([a], [b]) => a.localeCompare(b))) {
    const daily = summarizeRows(records, currency, rate);
    const values = { income: 0n, consumption: 0n, refunds: 0n };
    for (const field of ['income', 'consumption', 'refunds'] as const) {
      for (const unit of ['MYR', 'CNY'] as const)
        cumulative[unit][field] += daily.original[unit][field];
      const total = rate
        ? BigInt(
            convertAssets(
              cumulative.MYR[field].toString(),
              cumulative.CNY[field].toString(),
              rate,
              currency,
            ),
          )
        : cumulative[currency][field];
      values[field] = total - previous[field];
      previous[field] = total;
    }
    result.set(date, {
      ...daily,
      income: values.income.toString(),
      consumption: values.consumption.toString(),
      refunds: values.refunds.toString(),
      netExpense: (values.consumption - values.refunds).toString(),
      surplus: (values.income - values.consumption + values.refunds).toString(),
    });
  }
  return result;
}
export function calendarDays(month: string): (string | null)[] {
  const range = monthRange(month);
  const weekday = (new Date(`${range.start}T12:00:00Z`).getUTCDay() + 6) % 7;
  const days: (string | null)[] = Array.from({ length: weekday }, () => null);
  for (let day = 1; day <= Number(range.end.slice(-2)); day++)
    days.push(`${month}-${String(day).padStart(2, '0')}`);
  while (days.length % 7) days.push(null);
  return days;
}
export function dateLabel(date: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));
}
export function compactMinor(minor: string) {
  const value = BigInt(minor),
    absolute = value < 0n ? -value : value;
  const sign = value < 0n ? '−' : '';
  if (absolute >= 1000000000000n) return `${sign}${roundDivide(absolute, 10000000000n)}亿`;
  if (absolute >= 1000000n) {
    const tenths = roundDivide(absolute, 100000n);
    return `${sign}${tenths / 10n}.${tenths % 10n}万`;
  }
  return `${sign}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, '0')}`;
}
