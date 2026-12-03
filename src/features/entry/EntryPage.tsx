import { useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Repeat2, WalletCards } from 'lucide-react';
import { Card, EmptyState } from '../../shared/ui';
import { useLedger } from '../../app/LedgerProvider';
import { useCalendarOrigin, useLocationHash } from '../../app/navigation';
import type { TransactionType } from '../../domain/models';
import { TransactionForm } from './TransactionForm';

export function EntryPage() {
  const { snapshot } = useLedger();
  const hash = useLocationHash();
  const calendar = useCalendarOrigin();
  const match = /^#\/entry\/(edit|refund)\/([^/]+)$/.exec(hash.split('?')[0]);
  const requestedDate = new URLSearchParams(hash.split('?')[1] ?? '').get('date') ?? undefined;
  const item = match
    ? snapshot.transactions.find(
        (transaction) => transaction.id === match[2] && !transaction.deletedAt,
      )
    : undefined;
  const [type, setType] = useState<TransactionType>('expense');
  if (match && (!item || (match[1] === 'refund' && item.type !== 'expense')))
    return (
      <Card>
        <EmptyState
          icon={WalletCards}
          title="交易不可用"
          description="请选择仍存在的交易；退款须从原消费详情发起。"
        >
          <a
            className="button button-secondary"
            href={calendar ? '#/statistics?tab=calendar' : '#/bills'}
          >
            {calendar ? '返回日历' : '返回账单'}
          </a>
        </EmptyState>
      </Card>
    );
  if (!item && !snapshot.accounts.some((account) => account.status !== 'archived'))
    return (
      <Card>
        <EmptyState
          icon={WalletCards}
          title="先添加一个可用账户"
          description="可以不填初始余额；交易会真实记录，余额基准仍保持未知。"
        >
          <a className="button button-primary" href="#/accounts">
            前往账户管理
          </a>
        </EmptyState>
      </Card>
    );
  return (
    <div className="page-stack entry-page">
      {!match && (
        <div className="type-preview" role="group" aria-label="记账类型">
          {[
            { label: '支出', value: 'expense', icon: ArrowUpRight },
            { label: '收入', value: 'income', icon: ArrowDownLeft },
            { label: '转账', value: 'transfer', icon: ArrowLeftRight },
            { label: '换汇', value: 'exchange', icon: Repeat2 },
          ].map(({ label, value, icon: Icon }) => (
            <button
              type="button"
              key={value}
              aria-pressed={type === value}
              className={type === value ? 'selected' : ''}
              onClick={() => setType(value as TransactionType)}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </div>
      )}
      <TransactionForm
        key={match ? `${match[1]}-${item!.id}` : type}
        type={match ? (match[1] === 'refund' ? 'refund' : item!.type) : type}
        original={match?.[1] === 'edit' ? item : undefined}
        purchase={match?.[1] === 'refund' ? item : undefined}
        requestedDate={!match ? requestedDate : undefined}
      />
    </div>
  );
}
