import type { Account, LedgerTransaction } from './models';
import { categoryName, transactionLabels } from './categories';
import { minorToInput } from './money';
import { exchangeRateLabel } from './transactions';

export function csvCell(value: string): string {
  const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
export function transactionsCsv(
  transactions: LedgerTransaction[],
  accounts: Account[],
  ids?: Set<string>,
) {
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  const header = [
    '交易ID',
    '日期',
    '当地时间',
    '交易类型',
    '分类',
    '备注',
    '主账户ID',
    '主账户/转出账户',
    '转入账户ID',
    '转入账户',
    '原始金额',
    '原始币种',
    '实际到账金额',
    '到账币种',
    '手续费',
    '手续费币种',
    '手续费账户',
    '手续费方式',
    '成交汇率',
    '历史统计汇率',
    '退款关联交易ID',
    '退款抵扣原币金额',
    '退款抵扣币种',
  ];
  const rows = transactions
    .filter((t) => !t.deletedAt && (!ids || ids.has(t.id)))
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id))
    .map((t) => [
      t.id,
      t.businessDate,
      t.localDateTime,
      transactionLabels[t.type],
      t.categoryId ? categoryName(t.categoryId) : '',
      t.note,
      t.accountId,
      names.get(t.accountId) ?? t.accountId,
      t.toAccountId ?? '',
      t.toAccountId ? (names.get(t.toAccountId) ?? t.toAccountId) : '',
      minorToInput(t.amountMinor),
      t.currency,
      t.receivedMinor ? minorToInput(t.receivedMinor) : '',
      t.toCurrency ?? '',
      t.fee ? minorToInput(t.fee.amountMinor) : '',
      t.fee?.currency ?? '',
      t.fee ? (names.get(t.fee.accountId) ?? t.fee.accountId) : '',
      t.fee?.mode === 'included' ? '已含到账' : t.fee?.mode === 'separate' ? '另行扣除' : '',
      exchangeRateLabel(t),
      t.statisticsRate ? `1 MYR = ${t.statisticsRate} CNY` : '',
      t.refundOfTransactionId ?? '',
      t.refundSourceMinor ? minorToInput(t.refundSourceMinor) : '',
      t.refundSourceCurrency ?? '',
    ]);
  return (
    '\uFEFF' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
  );
}
