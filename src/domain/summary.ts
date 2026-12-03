import type { Currency, LedgerTransaction } from './models';
import { convertAssets } from './money';

type SummaryField = 'income' | 'consumption' | 'refunds';
interface Contribution {
  field: SummaryField;
  minor: string;
  source: Currency;
  category: string | null;
}
export function transactionContributions(transaction: LedgerTransaction): Contribution[] {
  const parts: Contribution[] = [];
  if (transaction.type === 'income' || transaction.type === 'expense')
    parts.push({
      field: transaction.type === 'income' ? 'income' : 'consumption',
      minor: transaction.amountMinor,
      source: transaction.currency,
      category: transaction.categoryId,
    });
  if (transaction.type === 'refund')
    parts.push({
      field: 'refunds',
      minor: transaction.refundSourceMinor!,
      source: transaction.refundSourceCurrency!,
      category: transaction.categoryId,
    });
  if (transaction.fee)
    parts.push({
      field: 'consumption',
      minor: transaction.fee.amountMinor,
      source: transaction.fee.currency,
      category: 'expense-fee',
    });
  return parts;
}
function emptyOriginal() {
  return {
    MYR: { income: 0n, consumption: 0n, refunds: 0n },
    CNY: { income: 0n, consumption: 0n, refunds: 0n },
  };
}

/** Homepage totals use the same current confirmed valuation as total assets.
 * Aggregate original currencies before conversion; historical per-trade bases remain untouched.
 */
export function monthlyCombinedSummary(
  transactions: LedgerTransaction[],
  month: string,
  currency: Currency,
  assetRate: string | null,
) {
  return combinedSummary(
    transactions.filter((item) => item.businessDate.slice(0, 7) === month),
    currency,
    assetRate,
  );
}
export function combinedSummary(
  transactions: LedgerTransaction[],
  currency: Currency,
  assetRate: string | null,
) {
  const original = emptyOriginal();
  const missing = new Set<string>();
  for (const transaction of transactions.filter((item) => !item.deletedAt)) {
    for (const part of transactionContributions(transaction)) {
      original[part.source][part.field] += BigInt(part.minor);
      if (!assetRate && part.source !== currency) missing.add(transaction.id);
    }
  }
  const convert = (field: SummaryField) =>
    assetRate
      ? BigInt(
          convertAssets(
            original.MYR[field].toString(),
            original.CNY[field].toString(),
            assetRate,
            currency,
          ),
        )
      : original[currency][field];
  const income = convert('income'),
    consumption = convert('consumption'),
    refunds = convert('refunds');
  return {
    income: income.toString(),
    consumption: consumption.toString(),
    refunds: refunds.toString(),
    netExpense: (consumption - refunds).toString(),
    surplus: (income - consumption + refunds).toString(),
    original,
    missing: [...missing],
  };
}

export function monthlySummary(
  transactions: LedgerTransaction[],
  month: string,
  currency: Currency,
) {
  let income = 0n,
    consumption = 0n,
    refunds = 0n;
  const missing = new Set<string>();
  const original = emptyOriginal();
  const categoryNet: Record<string, bigint> = {};
  // Allocate converted refund cents by cumulative original-currency amounts.
  // Multiple partial refunds must reverse exactly the original rounded expense.
  const refundConverted = new Map<string, bigint>();
  const allocated = new Map<string, bigint>();
  for (const refund of transactions
    .filter((item) => !item.deletedAt && item.type === 'refund')
    .sort(
      (a, b) =>
        a.occurredAt.localeCompare(b.occurredAt) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    )) {
    const previous = allocated.get(refund.refundOfTransactionId!) ?? 0n;
    const next = previous + BigInt(refund.refundSourceMinor!);
    allocated.set(refund.refundOfTransactionId!, next);
    if (refund.refundSourceCurrency !== currency && refund.statisticsRate) {
      const convert = (value: bigint) =>
        BigInt(
          convertAssets(
            refund.refundSourceCurrency === 'MYR' ? value.toString() : '0',
            refund.refundSourceCurrency === 'CNY' ? value.toString() : '0',
            refund.statisticsRate!,
            currency,
          ),
        );
      refundConverted.set(refund.id, convert(next) - convert(previous));
    }
  }
  function contribute(
    transaction: LedgerTransaction,
    field: 'income' | 'consumption' | 'refunds',
    minor: string,
    source: Currency,
    category: string | null,
  ) {
    original[source][field] += BigInt(minor);
    let converted: bigint;
    if (source === currency) converted = BigInt(minor);
    else if (!transaction.statisticsRate) {
      missing.add(transaction.id);
      return;
    } else if (field === 'refunds' && refundConverted.has(transaction.id))
      converted = refundConverted.get(transaction.id)!;
    else
      converted = BigInt(
        convertAssets(
          source === 'MYR' ? minor : '0',
          source === 'CNY' ? minor : '0',
          transaction.statisticsRate,
          currency,
        ),
      );
    if (field === 'income') income += converted;
    else if (field === 'consumption') consumption += converted;
    else refunds += converted;
    if (category && field !== 'income')
      categoryNet[category] =
        (categoryNet[category] ?? 0n) + (field === 'refunds' ? -converted : converted);
  }
  for (const transaction of transactions.filter(
    (item) => !item.deletedAt && item.businessDate.slice(0, 7) === month,
  )) {
    for (const part of transactionContributions(transaction))
      contribute(transaction, part.field, part.minor, part.source, part.category);
  }
  return {
    income: income.toString(),
    consumption: consumption.toString(),
    refunds: refunds.toString(),
    netExpense: (consumption - refunds).toString(),
    surplus: (income - consumption + refunds).toString(),
    missing: [...missing],
    original,
    categoryNet,
  };
}
