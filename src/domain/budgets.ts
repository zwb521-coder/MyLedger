import type { BudgetInput, MonthlyBudget } from './models';
import { currencies } from './models';
import { monthRange, yearRange } from './history';
import { parseMoney } from './money';

export function validateBudget(input: BudgetInput) {
  monthRange(input.month);
  yearRange(input.month.slice(0, 4));
  if (!currencies.includes(input.currency)) throw new Error('预算币种无效。');
  const amount = (value: string) => {
    const result = parseMoney(value);
    if (BigInt(result) < 0n) throw new Error('预算金额不能为负数。');
    return result;
  };
  const categoryBudgets: Record<string, string> = {};
  for (const [id, value] of Object.entries(input.categories)) {
    if (
      !id ||
      id.length > 120 ||
      id.startsWith('income-') ||
      ['__proto__', 'constructor', 'prototype'].includes(id)
    )
      throw new Error('消费分类无效。');
    if (value.trim()) categoryBudgets[id] = amount(value);
  }
  return {
    month: input.month,
    currency: input.currency,
    totalBudget: input.total.trim() ? amount(input.total) : null,
    categoryBudgets,
  };
}
export function budgetUsage(budget: string, used: string, complete = true) {
  const limit = BigInt(budget),
    value = BigInt(used);
  const remaining = limit - value;
  const tenths = limit === 0n ? null : (value * 1000n) / limit;
  const percent =
    tenths === null
      ? value === 0n
        ? '0%'
        : '不适用（预算为0）'
      : `${tenths < 0n ? '−' : ''}${(tenths < 0n ? -tenths : tenths) / 10n}.${(tenths < 0n ? -tenths : tenths) % 10n}%`;
  const status = !complete
    ? '不完整'
    : value < 0n
      ? '退款净额'
      : value > limit
        ? '已超支'
        : value === limit && limit > 0n
          ? '已达上限'
          : limit > 0n && value * 100n >= limit * 80n
            ? '接近上限'
            : '正常';
  return {
    used,
    remaining: remaining.toString(),
    percent,
    status,
    width:
      tenths === null
        ? value > 0n
          ? 100
          : 0
        : Number(tenths < 0n ? 0n : tenths > 1000n ? 1000n : tenths) / 10,
  };
}
export function previousBudget(budgets: MonthlyBudget[], month: string) {
  return budgets.find((item) => item.month === month && !item.deletedAt);
}
