import {
  ArrowDown,
  ArrowUp,
  Banknote,
  ChevronRight,
  CreditCard,
  Wallet,
  WalletCards,
} from 'lucide-react';
import { useLedger } from '../../app/LedgerProvider';
import { accountBalance } from '../../domain/accounts';
import { accountTypes } from '../../domain/models';
import type { Account, AccountStatus } from '../../domain/models';
import { Money } from '../../shared/finance-ui';

export const statusLabels: Record<AccountStatus, string> = {
  active: '正常',
  hidden: '隐藏',
  archived: '已归档',
};
const icons = { bank: CreditCard, wallet: Wallet, cash: Banknote, other: WalletCards };
export function AccountList({
  accounts,
  onMove,
}: {
  accounts: Account[];
  onMove: (account: Account, direction: -1 | 1) => void;
}) {
  const { snapshot, busy } = useLedger();
  return (
    <ul className="account-list">
      {accounts.map((account) => {
        const Icon = icons[account.type];
        const balance = accountBalance(account, snapshot.entries);
        const siblings = snapshot.accounts.filter((item) => item.status === account.status);
        const index = siblings.findIndex((item) => item.id === account.id);
        return (
          <li key={account.id} className="account-list-item" data-testid="account-row">
            <a className="account-row" href={`#/accounts/${account.id}`}>
              <span className="account-type-icon">
                <Icon size={23} strokeWidth={1.7} />
              </span>
              <div className="account-row-name">
                <h3>{account.name}</h3>
                <p>
                  {accountTypes[account.type]} · {account.currency}
                  <span className={`account-status status-${account.status}`}>
                    {statusLabels[account.status]}
                  </span>
                </p>
              </div>
              <div className="account-row-balance">
                <Money minor={balance.minor} currency={account.currency} placeholder="余额待设置" />
              </div>
              <ChevronRight size={17} className="muted-icon" aria-hidden="true" />
            </a>
            <div className="account-sort-actions">
              <button
                className="icon-button"
                disabled={busy || index === 0}
                aria-label={`上移 ${account.name}`}
                onClick={() => onMove(account, -1)}
              >
                <ArrowUp size={15} />
              </button>
              <button
                className="icon-button"
                disabled={busy || index === siblings.length - 1}
                aria-label={`下移 ${account.name}`}
                onClick={() => onMove(account, 1)}
              >
                <ArrowDown size={15} />
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
