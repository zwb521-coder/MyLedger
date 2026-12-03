import type { LedgerTransaction } from './models';
import { normalizeRate } from './money';

export const isMinor = (value: unknown): value is string =>
  typeof value === 'string' && /^-?\d{1,30}$/.test(value);
export const isDateKey = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
export function readStoredTransaction(raw: LedgerTransaction): LedgerTransaction | null {
  try {
    if (
      !raw ||
      !['income', 'expense', 'transfer', 'exchange', 'refund'].includes(raw.type) ||
      typeof raw.id !== 'string' ||
      !raw.id ||
      typeof raw.accountId !== 'string' ||
      !raw.accountId ||
      !['MYR', 'CNY'].includes(raw.currency) ||
      !isMinor(raw.amountMinor) ||
      BigInt(raw.amountMinor) <= 0n ||
      !isDateKey(raw.businessDate) ||
      typeof raw.occurredAt !== 'string' ||
      !Number.isFinite(Date.parse(raw.occurredAt)) ||
      !Number.isInteger(raw.version) ||
      raw.version < 1
    )
      return null;
    const moving = raw.type === 'exchange' || raw.type === 'transfer';
    if (
      moving &&
      (raw.toAccountId === raw.accountId ||
        (raw.type === 'transfer'
          ? raw.currency !== raw.toCurrency
          : raw.currency === raw.toCurrency))
    )
      return null;
    if (
      moving &&
      (!raw.toAccountId ||
        !['MYR', 'CNY'].includes(raw.toCurrency!) ||
        !isMinor(raw.receivedMinor) ||
        BigInt(raw.receivedMinor) <= 0n)
    )
      return null;
    if (
      raw.type === 'refund' &&
      (!raw.refundOfTransactionId ||
        !isMinor(raw.refundSourceMinor) ||
        BigInt(raw.refundSourceMinor) <= 0n ||
        !['MYR', 'CNY'].includes(raw.refundSourceCurrency!))
    )
      return null;
    if (
      raw.fee &&
      (!isMinor(raw.fee.amountMinor) ||
        BigInt(raw.fee.amountMinor) <= 0n ||
        !['MYR', 'CNY'].includes(raw.fee.currency) ||
        !raw.fee.accountId ||
        !['included', 'separate'].includes(raw.fee.mode))
    )
      return null;
    let statisticsRate: string | null = null;
    try {
      statisticsRate = raw.statisticsRate ? normalizeRate(raw.statisticsRate) : null;
    } catch {
      /* unavailable historical basis remains unavailable */
    }
    const exchangeRate =
      raw.type === 'exchange'
        ? raw.currency === 'MYR'
          ? { myrMinor: raw.amountMinor, cnyMinor: raw.receivedMinor! }
          : { myrMinor: raw.receivedMinor!, cnyMinor: raw.amountMinor }
        : null;
    return {
      ...raw,
      note: typeof raw.note === 'string' ? raw.note : '',
      categoryId: typeof raw.categoryId === 'string' ? raw.categoryId : null,
      localDateTime: typeof raw.localDateTime === 'string' ? raw.localDateTime : '',
      timeZone: typeof raw.timeZone === 'string' ? raw.timeZone : '时区未记录',
      createdAt:
        typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt))
          ? raw.createdAt
          : raw.occurredAt,
      updatedAt:
        typeof raw.updatedAt === 'string' && Number.isFinite(Date.parse(raw.updatedAt))
          ? raw.updatedAt
          : raw.occurredAt,
      deletedAt: raw.deletedAt ?? null,
      statisticsRate,
      exchangeRate,
      fee: raw.fee ?? null,
    };
  } catch {
    return null;
  }
}
export function readStoredTransactions(values: LedgerTransaction[]) {
  const transactions: LedgerTransaction[] = [];
  let invalid = 0;
  for (const value of values) {
    const transaction = readStoredTransaction(value);
    if (transaction) transactions.push(transaction);
    else if (!value?.deletedAt) invalid++;
  }
  return { transactions, invalid };
}
