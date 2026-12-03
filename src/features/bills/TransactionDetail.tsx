import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useLedger } from '../../app/LedgerProvider';
import type { LedgerTransaction } from '../../domain/models';
import { categoryName, transactionLabels } from '../../domain/categories';
import { exchangeRateLabel, exchangeAssetRate, refundUsed } from '../../domain/transactions';
import { displayRate } from '../../domain/money';
import { Card, SectionHeading } from '../../shared/ui';
import { DateTime, Modal, Money, PrivacyButton } from '../../shared/finance-ui';
import { TransactionEffects } from '../entry/TransactionEffects';
import { useCalendarOrigin } from '../../app/navigation';

export function TransactionDetail({ transaction }: { transaction: LedgerTransaction }) {
  const calendar = useCalendarOrigin();
  const suffix = calendar ? '?from=calendar' : '';
  const { snapshot, run } = useLedger();
  const recurring = snapshot.recurringOccurrences?.find(
    (o) => o.linkedTransactionId === transaction.id,
  );
  const [target, setTarget] = useState<LedgerTransaction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [applyingRate, setApplyingRate] = useState(false);
  let assetRate: string | null = null;
  if (transaction.exchangeRate) {
    try {
      assetRate = exchangeAssetRate(transaction);
    } catch {
      /* extreme ratio cannot fit asset estimate precision */
    }
  }
  const account = snapshot.accounts.find((item) => item.id === transaction.accountId);
  const to = snapshot.accounts.find((item) => item.id === transaction.toAccountId);
  const children = snapshot.transactions.filter(
    (item) => item.refundOfTransactionId === transaction.id && !item.deletedAt,
  );
  const original = snapshot.transactions.find(
    (item) => item.id === transaction.refundOfTransactionId,
  );
  const left = BigInt(transaction.amountMinor) - refundUsed(transaction.id, snapshot.transactions);
  return (
    <div className="page-stack">
      <div className="transaction-detail-toolbar">
        <a className="text-link" href={calendar ? '#/statistics?tab=calendar' : '#/bills'}>
          <ArrowLeft size={16} />
          {calendar ? '返回日历' : '返回账单'}
        </a>
        <PrivacyButton />
      </div>
      <Card label="交易详情">
        <SectionHeading title={transactionLabels[transaction.type]} />
        {recurring && (
          <p className="field-help">
            来自周期账单「{recurring.name}」，计划 {recurring.scheduledDate}
            。编辑会更新实际付款信息；删除会将本期重新置为待确认。
            <a className="text-link" href="#/settings/recurring">
              查看周期账单
            </a>
          </p>
        )}
        <div className="balance">
          <span>原始金额 · {transaction.currency}</span>
          <strong>
            <Money minor={transaction.amountMinor} currency={transaction.currency} />
          </strong>
        </div>
        <dl className="account-detail-grid">
          <div>
            <dt>账户</dt>
            <dd>
              {account?.name ?? '保留账户'} · {transaction.currency}
            </dd>
          </div>
          {to && (
            <div>
              <dt>转入账户</dt>
              <dd>
                {to.name} · {to.currency}
              </dd>
            </div>
          )}
          {transaction.receivedMinor && (
            <div>
              <dt>实际到账</dt>
              <dd>
                <Money minor={transaction.receivedMinor} currency={transaction.toCurrency!} />
              </dd>
            </div>
          )}
          <div>
            <dt>分类</dt>
            <dd>{categoryName(transaction.categoryId)}</dd>
          </div>
          <div className="full-width">
            <dt>实际日期和时间</dt>
            <dd>
              {transaction.localDateTime
                ? transaction.localDateTime.replace('T', ' ')
                : `${transaction.businessDate}（当地时间未记录）`}{' '}
              · {transaction.timeZone}
              <small className="field-help">UTC 记录：{transaction.occurredAt}</small>
            </dd>
          </div>
          <div className="full-width">
            <dt>备注</dt>
            <dd className="transaction-note">{transaction.note || '无备注'}</dd>
          </div>
        </dl>
        <div className="fee-detail">
          <h3>本笔账户实际变动</h3>
          {snapshot.entries
            .filter((entry) => entry.transactionId === transaction.id && !entry.deletedAt)
            .map((entry) => (
              <p key={entry.id}>
                {snapshot.accounts.find((item) => item.id === entry.accountId)?.name ?? '保留账户'}{' '}
                · <Money minor={entry.amountMinor} currency={entry.currency} signed />
                {entry.entryRole === 'fee' ? ' · 手续费' : ''}
              </p>
            ))}
        </div>
        {transaction.exchangeRate && (
          <div className="detail-rate">
            <p>实际成交：{exchangeRateLabel(transaction)}</p>
            <p className="field-help">按原始双方实际金额保存比值，显示舍入不会修改到账金额。</p>
            {assetRate ? (
              <>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={applyingRate || snapshot.settings.assetRate === assetRate}
                  onClick={async () => {
                    if (applyingRate) return;
                    setApplyingRate(true);
                    setError('');
                    try {
                      await run(
                        (repo) => repo.settings({ assetRate: assetRate! }),
                        '已同步总资产估值汇率',
                      );
                    } catch (failure) {
                      setError((failure as Error).message);
                    } finally {
                      setApplyingRate(false);
                    }
                  }}
                >
                  {applyingRate
                    ? '正在同步…'
                    : snapshot.settings.assetRate === assetRate
                      ? '已用于总资产估值'
                      : '用于总资产估值'}
                </button>
                <p className="field-help">
                  估值汇率：1 MYR = {displayRate(assetRate)} CNY；仅更新资产估值，不修改历史收支。
                </p>
              </>
            ) : (
              <p className="field-help">本笔汇率超出总资产估值支持范围，保留精确成交记录。</p>
            )}
          </div>
        )}
        {transaction.fee && (
          <div className="fee-detail">
            <h3>关联手续费</h3>
            <p>
              <Money minor={transaction.fee.amountMinor} currency={transaction.fee.currency} /> ·{' '}
              {snapshot.accounts.find((item) => item.id === transaction.fee!.accountId)?.name}
            </p>
            <p className="field-help">
              {transaction.fee.mode === 'included'
                ? '已含在实际到账金额中，不再扣除；作为真实费用统计。'
                : '已从指定账户另外扣除；计入手续费支出。'}
            </p>
          </div>
        )}
        {transaction.type === 'refund' && original && (
          <div className="refund-detail">
            <a className="text-link" href={`#/bills/${original.id}${suffix}`}>
              查看原消费
            </a>
            <p>
              抵扣 {categoryName(transaction.categoryId)}{' '}
              <Money
                minor={transaction.refundSourceMinor}
                currency={transaction.refundSourceCurrency!}
              />
              ；实际到账 <Money minor={transaction.amountMinor} currency={transaction.currency} />
            </p>
            <p className="field-help">
              以上两种原币金额作为退款实际对应关系保存，统计沿用原消费确认的历史依据，计入到账月份。
            </p>
          </div>
        )}
        {transaction.type === 'expense' && (
          <div className="refund-detail">
            <p>
              累计退款{' '}
              <Money
                minor={refundUsed(transaction.id, snapshot.transactions).toString()}
                currency={transaction.currency}
              />{' '}
              · 仍可退 <Money minor={left.toString()} currency={transaction.currency} />
            </p>
            {children.map((child) => (
              <a key={child.id} className="text-link" href={`#/bills/${child.id}${suffix}`}>
                关联退款 · {child.businessDate}
              </a>
            ))}
          </div>
        )}
        <p className="field-help">
          历史统计依据：
          {transaction.statisticsRate
            ? `1 MYR = ${displayRate(transaction.statisticsRate)} CNY`
            : '未确认，其他币种合计会标示未完成折算。'}
        </p>
        <p className="field-help">
          保存于 <DateTime value={transaction.createdAt} /> · 版本 {transaction.version}
        </p>
        <div className="transaction-detail-actions">
          <a className="button button-primary" href={`#/entry/edit/${transaction.id}${suffix}`}>
            编辑交易
          </a>
          {transaction.type === 'expense' && left > 0n && (
            <a
              className="button button-secondary"
              href={`#/entry/refund/${transaction.id}${suffix}`}
            >
              退款
            </a>
          )}
          <button
            className="button button-secondary"
            disabled={children.length > 0}
            onClick={() => setTarget(transaction)}
          >
            删除交易
          </button>
        </div>
        {children.length > 0 && (
          <p className="field-help">已有退款，不能直接删除原消费。请先处理关联退款。</p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </Card>
      {target && (
        <Modal title="确认删除交易" busy={busy} onClose={() => setTarget(null)}>
          <p className="field-help">
            删除会同时撤销本笔全部账户流水和关联手续费的效果，并保留删除标记。请确认相关账户变化。
          </p>
          {recurring && (
            <p className="form-error">
              这是周期付款；删除后本期重新待确认，再次确认将创建新支出。原删除交易不会复活。
            </p>
          )}
          <TransactionEffects transaction={target} remove />
          <div className="dialog-actions">
            <button
              className="button button-secondary"
              disabled={busy}
              onClick={() => setTarget(null)}
            >
              取消
            </button>
            <button
              className="button button-primary"
              disabled={busy}
              onClick={async () => {
                if (busy) return;
                setBusy(true);
                setError('');
                try {
                  await run(
                    (repo) => repo.deleteTransaction(target.id, target.version),
                    '交易已删除',
                  );
                  setTarget(null);
                  window.location.hash = calendar ? '/statistics?tab=calendar' : '/bills';
                } catch (failure) {
                  setError((failure as Error).message);
                  setTarget(null);
                } finally {
                  setBusy(false);
                }
              }}
            >
              确认删除
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
