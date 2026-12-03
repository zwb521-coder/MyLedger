import { useLedger } from '../../app/LedgerProvider';
import { accountBalance, localToday } from '../../domain/accounts';
import type { LedgerTransaction } from '../../domain/models';
import { transactionEntries } from '../../domain/transactions';
import { Money } from '../../shared/finance-ui';

export function TransactionEffects({
  transaction,
  editing = false,
  remove = false,
}: {
  transaction: LedgerTransaction;
  editing?: boolean;
  remove?: boolean;
}) {
  const { snapshot } = useLedger();
  const next = remove ? [] : transactionEntries(transaction);
  const previous =
    editing || remove
      ? snapshot.entries.filter(
          (entry) => entry.transactionId === transaction.id && !entry.deletedAt,
        )
      : [];
  const ids = [...new Set([...next, ...previous].map((entry) => entry.accountId))];
  return (
    <section className="transaction-effects" aria-label="账户余额变化预览">
      <h3>{editing ? '本次修改的净余额变化' : '账户余额变化'}</h3>
      <ul>
        {ids.map((id) => {
          const account = snapshot.accounts.find((item) => item.id === id)!;
          const applicable = (date: string) =>
            date <= localToday() &&
            (!account.openingBalanceDate || date >= account.openingBalanceDate);
          const delta =
            next
              .filter((entry) => entry.accountId === id && applicable(entry.businessDate))
              .reduce((sum, entry) => sum + BigInt(entry.amountMinor), 0n) -
            previous
              .filter((entry) => entry.accountId === id && applicable(entry.businessDate))
              .reduce((sum, entry) => sum + BigInt(entry.amountMinor), 0n);
          const balance = accountBalance(account, snapshot.entries);
          return (
            <li key={id}>
              <div>
                <strong>{account.name}</strong>
                <span>
                  <Money minor={delta.toString()} currency={account.currency} />{' '}
                  {delta > 0n ? '增加' : delta < 0n ? '减少' : '不变'}
                </span>
              </div>
              {balance.known ? (
                <p>
                  保存后余额{' '}
                  <Money
                    minor={(BigInt(balance.minor!) + delta).toString()}
                    currency={account.currency}
                  />
                </p>
              ) : (
                <p>基准未知，仅记录真实变动，不会变为已知余额。</p>
              )}
              {balance.known && BigInt(balance.minor!) + delta < 0n && (
                <p className="balance-warning">余额可能不足，仍可记录真实交易。</p>
              )}
              {!applicable(transaction.businessDate) && (
                <p>早于该账户余额基准，不重复计入余额，仍按实际日期统计。</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
