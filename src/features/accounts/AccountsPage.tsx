import { useRef, useState } from 'react';
import { Plus, WalletCards } from 'lucide-react';
import { useLedger } from '../../app/LedgerProvider';
import { useSync } from '../../app/SyncProvider';
import { useAccountId } from '../../app/navigation';
import { accountBalance } from '../../domain/accounts';
import type { Account, AccountStatus } from '../../domain/models';
import { Card, EmptyState, SectionHeading } from '../../shared/ui';
import { Modal, PrivacyButton } from '../../shared/finance-ui';
import { AccountForm, RateForm, ReconcileForm } from './AccountForms';
import { AssetOverview } from './AssetOverview';
import { AccountDetail } from './AccountDetail';
import { AccountList } from './AccountList';

export function AccountsPage() {
  const sync = useSync();
  const { snapshot, run, busy, reload } = useLedger();
  const accountId = useAccountId();
  const selected = snapshot.accounts.find((account) => account.id === accountId);
  const [form, setForm] = useState<'create' | 'edit' | 'reconcile' | 'rate' | null>(null);
  const [filter, setFilter] = useState<'active' | 'hidden' | 'all'>('active');
  const [archiveTarget, setArchiveTarget] = useState<Account | null>(null);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const close = () => setForm(null);
  async function act(operation: Parameters<typeof run>[0], success: string) {
    if (lock.current) return;
    lock.current = true;
    setError('');
    try {
      await run(operation, success);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      lock.current = false;
    }
  }
  function changeStatus(account: Account, status: AccountStatus) {
    const balance = accountBalance(account, snapshot.entries);
    if (status === 'archived' && (!balance.known || BigInt(balance.minor!) !== 0n)) {
      setArchiveTarget(account);
      return;
    }
    void act((repo) => repo.setStatus(account.id, account.version, status), '账户状态已保存');
  }
  const visible = snapshot.accounts
    .filter(
      (account) => account.status !== 'archived' && (filter === 'all' || account.status === filter),
    )
    .sort((a, b) =>
      a.status === b.status ? a.sortOrder - b.sortOrder : a.status === 'active' ? -1 : 1,
    );
  const archived = snapshot.accounts.filter((account) => account.status === 'archived');
  const list = (accounts: Account[]) => (
    <AccountList
      accounts={accounts}
      onMove={(account, direction) =>
        void act((repo) => repo.move(account.id, account.version, direction), '账户顺序已保存')
      }
    />
  );
  return (
    <div className="page-stack">
      <div className="page-intro account-intro">
        <p>
          {selected ? (
            '余额有依据，修改有记录。'
          ) : (
            <>
              <span>不同账户，同一份清晰。</span>
              <span className="account-intro-detail">
                {sync.meta?.ledgerId ? `本地优先 · ${sync.label}` : '数据仅保存在当前浏览器。'}
              </span>
            </>
          )}
        </p>
        <div className="account-toolbar">
          <PrivacyButton />
          {!accountId && (
            <button
              className="button button-primary"
              onClick={() => setForm('create')}
              disabled={busy}
            >
              <Plus size={17} />
              添加账户
            </button>
          )}
        </div>
      </div>
      {error && (
        <div role="alert" className="form-error">
          {error}
          <button
            className="text-link"
            onClick={() => {
              setError('');
              void reload();
            }}
          >
            重新读取
          </button>
        </div>
      )}
      {accountId ? (
        selected ? (
          <AccountDetail
            account={selected}
            onEdit={() => setForm('edit')}
            onReconcile={() => setForm('reconcile')}
            onStatus={(status) => changeStatus(selected, status)}
          />
        ) : (
          <Card>
            <EmptyState
              icon={WalletCards}
              title="找不到这个账户"
              description="请返回账户列表重新选择。不会自动删除或重建本地数据。"
            >
              <a className="button button-secondary" href="#/accounts">
                返回账户列表
              </a>
            </EmptyState>
          </Card>
        )
      ) : (
        <>
          <AssetOverview
            onRate={() => setForm('rate')}
            onChangeCurrency={(currency) =>
              void act((repo) => repo.settings({ defaultCurrency: currency }), '显示币种已保存')
            }
          />
          <Card>
            <SectionHeading title="账户列表">
              <span className="subtle-label">共 {snapshot.accounts.length} 个账户</span>
            </SectionHeading>
            <div className="account-filters" role="group" aria-label="账户状态筛选">
              {(
                [
                  ['active', '正常'],
                  ['hidden', '隐藏'],
                  ['all', '正常与隐藏'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  className="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            {visible.length ? (
              list(visible)
            ) : (
              <EmptyState
                icon={WalletCards}
                title={snapshot.accounts.length ? '此筛选下没有账户' : '为每一份资金，安一个家'}
                description={
                  snapshot.accounts.length
                    ? '可切换筛选查看其他账户，或展开归档列表。'
                    : '添加第一个账户。初始余额可以暂不填写，不会被当作零。'
                }
              >
                {!snapshot.accounts.length && (
                  <button className="button button-primary" onClick={() => setForm('create')}>
                    创建第一个账户
                  </button>
                )}
              </EmptyState>
            )}
          </Card>
          <Card>
            <details className="archived-accounts">
              <summary>归档账户 · {archived.length}</summary>
              <p className="field-help">保留历史记录和资产，可在详情中恢复。</p>
              {archived.length ? list(archived) : <p className="muted-text">暂无归档账户。</p>}
            </details>
          </Card>
          <p className="gentle-note">账户保存在当前浏览器；当前阶段尚无云同步和备份恢复。</p>
        </>
      )}
      {form === 'create' && (
        <AccountForm
          onClose={close}
          onSaved={(id) => {
            close();
            window.location.hash = `/accounts/${id}`;
          }}
        />
      )}
      {form === 'edit' && selected && (
        <AccountForm account={selected} onClose={close} onSaved={close} />
      )}
      {form === 'reconcile' && selected && <ReconcileForm account={selected} onClose={close} />}
      {form === 'rate' && <RateForm onClose={close} />}
      {archiveTarget && (
        <Modal title="确认归档账户" onClose={() => setArchiveTarget(null)} busy={busy}>
          <p className="muted-text">
            {accountBalance(archiveTarget, snapshot.entries).known
              ? '此账户仍有余额，是否继续归档？'
              : '此账户余额尚未设置，是否继续归档？'}
          </p>
          <p className="field-help">归档会保留全部记录，且仍计入资产；以后可以恢复。</p>
          <div className="dialog-actions">
            <button
              className="button button-secondary"
              disabled={busy}
              onClick={() => setArchiveTarget(null)}
            >
              取消
            </button>
            <button
              className="button button-primary"
              disabled={busy}
              onClick={async () => {
                const target = archiveTarget;
                setArchiveTarget(null);
                await act(
                  (repo) => repo.setStatus(target.id, target.version, 'archived', true),
                  '账户已归档',
                );
              }}
            >
              继续归档
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
