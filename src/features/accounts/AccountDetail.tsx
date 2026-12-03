import { ArrowLeft, WalletCards } from 'lucide-react';
import { useLedger } from '../../app/LedgerProvider';
import { accountBalance } from '../../domain/accounts';
import { accountTypes } from '../../domain/models';
import type { Account, AccountStatus } from '../../domain/models';
import { Card, EmptyState, SectionHeading } from '../../shared/ui';
import { DateTime, Money } from '../../shared/finance-ui';
import { statusLabels } from './AccountList';
import { transactionLabels } from '../../domain/categories';

export function AccountDetail({
  account,
  onEdit,
  onReconcile,
  onStatus,
}: {
  account: Account;
  onEdit: () => void;
  onReconcile: () => void;
  onStatus: (status: AccountStatus) => void;
}) {
  const { snapshot, busy } = useLedger();
  const balance = accountBalance(account, snapshot.entries);
  const history = snapshot.entries
    .filter((entry) => entry.accountId === account.id && !entry.deletedAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  return (
    <>
      <a className="text-link" href="#/accounts">
        <ArrowLeft size={17} />
        返回账户列表
      </a>
      <Card label="账户详情">
        <SectionHeading title={account.name}>
          <span className={`account-status status-${account.status}`}>
            {statusLabels[account.status]}
          </span>
        </SectionHeading>
        <div className="balance account-detail-balance">
          <span>当前账本余额 · {account.currency}</span>
          <strong>
            <Money minor={balance.minor} currency={account.currency} placeholder="余额待设置" />
          </strong>
          {!account.openingBalanceKnown && (
            <p>
              尚未建立可靠基准，不计入已知资产。已记录变动{' '}
              <Money minor={balance.recordedChange} currency={account.currency} />
              ，这不是完整余额。
            </p>
          )}
        </div>
        <dl className="account-detail-grid">
          <div>
            <dt>账户类型</dt>
            <dd>{accountTypes[account.type]}</dd>
          </div>
          <div>
            <dt>账户币种</dt>
            <dd>{account.currency}</dd>
          </div>
          <div>
            <dt>初始余额</dt>
            <dd>
              <Money
                minor={account.openingBalance}
                currency={account.currency}
                placeholder="余额待设置"
              />
            </dd>
          </div>
          <div>
            <dt>余额生效日期</dt>
            <dd>{account.openingBalanceDate ?? '待设置'}</dd>
          </div>
          <div className="full-width">
            <dt>最近核对</dt>
            <dd>
              <DateTime value={account.lastReconciledAt} />
            </dd>
          </div>
        </dl>
        <div className="account-detail-actions">
          <button
            className="button button-primary"
            disabled={busy || !balance.known}
            onClick={onReconcile}
          >
            核对余额
          </button>
          <button className="button button-secondary" disabled={busy} onClick={onEdit}>
            编辑账户
          </button>
          <button className="button button-secondary" disabled={busy} onClick={onEdit}>
            {account.openingBalanceKnown ? '修改初始余额' : '设置初始余额'}
          </button>
        </div>
        {!account.openingBalanceKnown && (
          <p className="field-help">请先设置初始余额，再核对差额。不会根据不完整余额生成调整。</p>
        )}
        <div className="account-status-actions">
          {account.status === 'archived' ? (
            <button
              className="button button-secondary"
              disabled={busy}
              onClick={() => onStatus('active')}
            >
              恢复归档账户
            </button>
          ) : (
            <>
              <button
                className="button button-secondary"
                disabled={busy}
                onClick={() => onStatus(account.status === 'hidden' ? 'active' : 'hidden')}
              >
                {account.status === 'hidden' ? '恢复隐藏账户' : '隐藏账户'}
              </button>
              <button
                className="button button-secondary"
                disabled={busy}
                onClick={() => onStatus('archived')}
              >
                归档账户
              </button>
            </>
          )}
        </div>
        <p className="card-footnote">
          隐藏与归档均保留全部流水，默认仍计入资产。初始余额与调整不属于收入或消费。
        </p>
      </Card>
      <Card label="账户真实流水">
        <SectionHeading title="余额记录">
          <span className="subtle-label">共 {history.length} 条真实记录</span>
        </SectionHeading>
        {history.length ? (
          <ol className="ledger-history">
            {history.map((entry) => (
              <li key={entry.id}>
                <div className="history-heading">
                  <h3>
                    {entry.kind === 'opening_balance'
                      ? entry.id === account.openingEntryId
                        ? '初始余额 · 当前基准'
                        : '初始余额 · 已被替代'
                      : entry.kind === 'balance_adjustment'
                        ? '余额调整'
                        : entry.entryRole === 'fee'
                          ? '手续费'
                          : transactionLabels[entry.kind]}
                  </h3>
                  <strong>
                    <Money minor={entry.amountMinor} currency={entry.currency} />
                  </strong>
                </div>
                <p className="field-help">
                  生效日 {entry.businessDate} · 记录于 <DateTime value={entry.createdAt} />
                </p>
                {entry.kind === 'balance_adjustment' && (
                  <p className="history-detail">
                    核对前 <Money minor={entry.previousBalanceMinor} currency={entry.currency} /> →
                    实际 <Money minor={entry.actualBalanceMinor} currency={entry.currency} />
                  </p>
                )}
                <p className="history-note">{entry.note}</p>
                {entry.transactionId && (
                  <a className="text-link" href={`#/bills/${entry.transactionId}`}>
                    查看关联交易
                  </a>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState
            icon={WalletCards}
            title="尚无余额记录"
            description="设置初始余额后会保留真实基准记录。不会插入示例账单。"
          />
        )}
      </Card>
    </>
  );
}
