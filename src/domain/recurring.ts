import type { Account, RecurringInput, RecurringRule, RecurringOccurrence } from './models';
import { expenseCategories } from './categories';
import { isDateKey } from './stored-transactions';
import { positiveMoney } from './transactions';

export function recurringDate(value: string) {
  if (!isDateKey(value) || value < '1900-01-01' || value > '9999-12-31')
    throw new Error('请选择 1900–9999 年之间的有效日期。');
  return value;
}
function dateKey(date: Date): string | null {
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() > 9999) return null;
  return date.toISOString().slice(0, 10);
}
/** Compute from the original anchor, never from a clamped February occurrence. */
export function scheduledAt(
  rule: Pick<RecurringRule, 'startDate' | 'frequency' | 'interval' | 'endDate'>,
  n: number,
): string | null {
  const [year, month, day] = rule.startDate.split('-').map(Number);
  let result: string | null;
  if (rule.frequency === 'weekly')
    result = dateKey(new Date(Date.UTC(year, month - 1, day + n * 7 * rule.interval)));
  else {
    const offset = n * rule.interval * (rule.frequency === 'yearly' ? 12 : 1);
    const target = new Date(Date.UTC(year, month - 1 + offset, 1));
    if (target.getUTCFullYear() > 9999) return null;
    const last = new Date(
      Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
    ).getUTCDate();
    target.setUTCDate(Math.min(day, last));
    result = dateKey(target);
  }
  return result && (!rule.endDate || result <= rule.endDate) ? result : null;
}
export function nextScheduled(
  rule: Pick<RecurringRule, 'startDate' | 'frequency' | 'interval' | 'endDate'>,
  from: string,
): string | null {
  if (from > '9999-12-31') return null;
  const [y, m] = from.split('-').map(Number),
    [sy, sm] = rule.startDate.split('-').map(Number);
  let n =
    rule.frequency === 'weekly'
      ? Math.max(
          0,
          Math.floor(
            (Date.parse(`${from}T00:00:00Z`) - Date.parse(`${rule.startDate}T00:00:00Z`)) /
              (86400000 * 7 * rule.interval),
          ),
        )
      : Math.max(
          0,
          Math.floor(
            ((y - sy) * 12 + m - sm) / (rule.interval * (rule.frequency === 'yearly' ? 12 : 1)),
          ),
        );
  let date = scheduledAt(rule, n);
  while (date && date < from) date = scheduledAt(rule, ++n);
  return date;
}
export function dayAfter(date: string): string {
  return dateKey(new Date(Date.parse(`${date}T00:00:00Z`) + 86400000)) ?? '9999-12-32';
}
export function normalizeRule(input: RecurringInput, accounts: Account[]) {
  const name = input.name.trim();
  if (!name || name.length > 60) throw new Error('周期账单名称须为 1–60 个字符。');
  const account = accounts.find(
    (a) => a.id === input.accountId && !a.deletedAt && a.status !== 'archived',
  );
  if (!account || account.currency !== input.currency)
    throw new Error('请选择与币种一致的有效未归档账户。');
  if (!expenseCategories.some((c) => c.id === input.categoryId))
    throw new Error('请选择支出分类。');
  if (
    !['weekly', 'monthly', 'yearly'].includes(input.frequency) ||
    !Number.isInteger(input.interval) ||
    input.interval < 1 ||
    input.interval > 120
  )
    throw new Error('周期须为每周、每月或每年，间隔为 1–120。');
  recurringDate(input.startDate);
  const endDate = input.endDate ? recurringDate(input.endDate) : null;
  if (endDate && endDate < input.startDate) throw new Error('结束日期不能早于开始日期。');
  if (input.note.length > 500) throw new Error('备注不能超过 500 字。');
  return {
    name,
    transactionType: 'expense' as const,
    expectedAmount: positiveMoney(input.amount),
    currency: input.currency,
    categoryId: input.categoryId,
    accountId: input.accountId,
    frequency: input.frequency,
    interval: input.interval,
    startDate: input.startDate,
    endDate,
    note: input.note.trim(),
  };
}
export function occurrenceId(ruleId: string, date: string) {
  return `occ:${ruleId}:${date}`;
}
export function makeOccurrence(
  rule: RecurringRule,
  date: string,
  now = new Date().toISOString(),
): RecurringOccurrence {
  return {
    id: occurrenceId(rule.id, date),
    ruleId: rule.id,
    scheduledDate: date,
    name: rule.name,
    expectedAmount: rule.expectedAmount,
    currency: rule.currency,
    categoryId: rule.categoryId,
    accountId: rule.accountId,
    note: rule.note,
    status: 'pending',
    actualPaymentDate: null,
    actualAmount: null,
    actualCurrency: null,
    actualAccountId: null,
    linkedTransactionId: null,
    paymentAttempt: 0,
    previousTransactionIds: [],
    resolutionNote: '',
    createdAt: now,
    updatedAt: now,
    version: 1,
    deletedAt: null,
  };
}
