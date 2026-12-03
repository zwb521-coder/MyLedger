import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronRight,
  Repeat2,
  Undo2,
} from 'lucide-react';
import { useLedger } from '../../app/LedgerProvider';
import type { LedgerTransaction } from '../../domain/models';
import { transactionLabels } from '../../domain/categories';
import { Money } from '../../shared/finance-ui';
import { useMemo } from 'react';
import { transactionAssetBalances } from '../../domain/transaction-assets';
import { PostTransactionAssets } from './PostTransactionAssets';
import type { TransactionAssets } from '../../domain/transaction-assets';
import { historyCategoryName } from '../../domain/history';
import { convertAssets, roundDivide } from '../../domain/money';
import { exchangeRateLabel } from '../../domain/transactions';

const icons = {
  income: ArrowDownLeft,
  expense: ArrowUpRight,
  transfer: ArrowLeftRight,
  exchange: Repeat2,
  refund: Undo2,
};
export function TransactionList({
  transactions,
  assetBalances,
  calendar = false,
}: {
  transactions: LedgerTransaction[];
  assetBalances?: Map<string, TransactionAssets>;
  calendar?: boolean;
}) {
  const { snapshot } = useLedger();
  const assets = useMemo(
    () =>
      assetBalances ??
      (snapshot.invalidTransactionCount
        ? new Map<string, TransactionAssets>()
        : transactionAssetBalances(
            snapshot.accounts,
            snapshot.entries,
            snapshot.transactions,
            snapshot.settings.assetRate,
          )),
    [
      snapshot.accounts,
      snapshot.entries,
      snapshot.transactions,
      snapshot.settings.assetRate,
      snapshot.invalidTransactionCount,
      assetBalances,
    ],
  );
  return (
    <ul className="transaction-list">
      {transactions.map((transaction) => {
        const Icon = icons[transaction.type];
        const account = snapshot.accounts.find((item) => item.id === transaction.accountId);
        const to = snapshot.accounts.find((item) => item.id === transaction.toAccountId);
        const unit = snapshot.settings.defaultCurrency;
        const basis = transaction.statisticsRate ?? snapshot.settings.assetRate;
        let estimate: string | null = null;
        const negative = ['expense', 'transfer', 'exchange'].includes(transaction.type);
        if (transaction.currency !== unit) {
          if (transaction.exchangeRate) {
            const rate = transaction.exchangeRate;
            estimate = (
              unit === 'MYR'
                ? roundDivide(
                    BigInt(transaction.amountMinor) * BigInt(rate.myrMinor),
                    BigInt(rate.cnyMinor),
                  )
                : roundDivide(
                    BigInt(transaction.amountMinor) * BigInt(rate.cnyMinor),
                    BigInt(rate.myrMinor),
                  )
            ).toString();
          } else if (basis)
            estimate = convertAssets(
              transaction.currency === 'MYR' ? transaction.amountMinor : '0',
              transaction.currency === 'CNY' ? transaction.amountMinor : '0',
              basis,
              unit,
            );
        }
        return (
          <li key={transaction.id}>
            <a href={`#/bills/${transaction.id}${calendar ? '?from=calendar' : ''}`}>
              <span className={`transaction-icon transaction-${transaction.type}`}>
                <Icon size={20} />
              </span>
              <div className="transaction-list-text">
                <h3>
                  {transaction.note ||
                    (transaction.type === 'income' ||
                    transaction.type === 'expense' ||
                    transaction.type === 'refund'
                      ? transaction.categoryId
                        ? historyCategoryName(transaction.categoryId)
                        : '未分类'
                      : transaction.type === 'transfer'
                        ? '内部转账'
                        : transactionLabels[transaction.type])}
                </h3>
                {transaction.note && (
                  <p>
                    {transaction.categoryId
                      ? historyCategoryName(transaction.categoryId)
                      : transaction.type === 'transfer'
                        ? '内部转账'
                        : transactionLabels[transaction.type]}
                  </p>
                )}
                <p>
                  {transaction.type === 'transfer'
                    ? '内部转账'
                    : transactionLabels[transaction.type]}{' '}
                  · {account?.name ?? '保留账户'} · {transaction.businessDate}
                  {transaction.localDateTime ? ` ${transaction.localDateTime.slice(11, 16)}` : ''}
                  {to ? ` → ${to.name}` : ''}
                </p>
                {transaction.type === 'refund' && (
                  <p>
                    退款 · 抵扣
                    {transaction.categoryId
                      ? historyCategoryName(transaction.categoryId)
                      : '原分类'}
                    净支出
                  </p>
                )}
                {transaction.exchangeRate && <p>{exchangeRateLabel(transaction)}</p>}
                {transaction.fee && (
                  <p>
                    {transaction.fee.mode === 'included' ? '已含' : '另扣'}手续费{' '}
                    <Money
                      minor={transaction.fee.amountMinor}
                      currency={transaction.fee.currency}
                    />
                  </p>
                )}
              </div>
              <div className="transaction-list-amount">
                <Money
                  minor={
                    transaction.type === 'expense' ||
                    transaction.type === 'transfer' ||
                    transaction.type === 'exchange'
                      ? (-BigInt(transaction.amountMinor)).toString()
                      : transaction.amountMinor
                  }
                  currency={transaction.currency}
                  signed={transaction.type === 'income' || transaction.type === 'refund'}
                />
                {transaction.toCurrency && (
                  <small>
                    →{' '}
                    <Money
                      minor={transaction.receivedMinor}
                      currency={transaction.toCurrency}
                      signed
                    />
                  </small>
                )}
                {transaction.currency !== unit && (
                  <small>
                    {estimate !== null ? (
                      <>
                        约{' '}
                        <Money
                          minor={(negative ? -BigInt(estimate) : BigInt(estimate)).toString()}
                          currency={unit}
                        />{' '}
                        ·{' '}
                        {transaction.exchangeRate
                          ? '按本笔成交'
                          : transaction.statisticsRate
                            ? '按本笔历史依据'
                            : '按当前已确认参考汇率估算'}
                      </>
                    ) : (
                      '缺少折算依据'
                    )}
                  </small>
                )}
              </div>
              <ChevronRight size={16} aria-hidden="true" />
              {assets.has(transaction.id) && (
                <PostTransactionAssets
                  assets={assets.get(transaction.id)!}
                  hasRate={!!snapshot.settings.assetRate}
                />
              )}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
