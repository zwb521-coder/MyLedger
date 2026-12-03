import type { LedgerTransaction, MonthlyRate } from './models';
import { normalizeRate } from './money';

export function validRateMonth(month: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= '1900-01' && month <= '9999-12';
}
export function isMonthlyRate(value: unknown): value is MonthlyRate {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as MonthlyRate;
  try {
    return (
      typeof r.month === 'string' &&
      validRateMonth(r.month) &&
      r.id === r.month &&
      typeof r.rate === 'string' &&
      normalizeRate(r.rate) === r.rate &&
      ['initial', 'manual', 'carried', 'exchange'].includes(r.source) &&
      Number.isSafeInteger(r.version) &&
      r.version > 0 &&
      r.deletedAt === null &&
      typeof r.createdAt === 'string' &&
      Number.isFinite(Date.parse(r.createdAt)) &&
      typeof r.updatedAt === 'string' &&
      Number.isFinite(Date.parse(r.updatedAt))
    );
  } catch {
    return false;
  }
}
export function monthRate(rates: MonthlyRate[], month: string): string | null {
  const record = rates.find((r) => r.month === month && !r.deletedAt);
  return record ? normalizeRate(record.rate) : null;
}
/** A one-time, explicitly requested starting estimate; never reconstruct a past market rate. */
export function initialMonthlyRates(
  transactions: LedgerTransaction[],
  reference: string | null,
  now: string,
): MonthlyRate[] {
  if (!reference) return [];
  const rate = normalizeRate(reference);
  return [
    ...new Set(transactions.filter((t) => !t.deletedAt).map((t) => t.businessDate?.slice(0, 7))),
  ]
    .filter((month): month is string => typeof month === 'string' && validRateMonth(month))
    .sort()
    .map((month) => ({
      id: month,
      month,
      rate,
      source: 'initial',
      createdAt: now,
      updatedAt: now,
      version: 1,
      deletedAt: null,
    }));
}
