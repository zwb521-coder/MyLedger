import { useEffect, useRef, useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import type { LedgerTransaction, TransactionInput, TransactionType } from '../../domain/models';
import {
  normalizeTransaction,
  exchangeRateLabel,
  exchangeAssetRate,
  refundUsed,
} from '../../domain/transactions';
import { categoryName, transactionLabels } from '../../domain/categories';
import { Card } from '../../shared/ui';
import { Modal, Money, PrivacyButton } from '../../shared/finance-ui';
import { getDraft, updateDraft, clearDraft } from './drafts';
import { AccountSelect, CategoryPicker, FeeFields, StatisticsRateField } from './EntryFields';
import { TransactionEffects } from './TransactionEffects';
import { useCalendarOrigin } from '../../app/navigation';

function useKeyboardInset() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const inset =
        viewport.scale === 1
          ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
          : 0;
      document.documentElement.style.setProperty(
        '--keyboard-inset',
        `${inset > 120 ? inset : 0}px`,
      );
      document.documentElement.dataset.keyboard = inset > 120 ? 'true' : 'false';
    };
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    update();
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      delete document.documentElement.dataset.keyboard;
      document.documentElement.style.removeProperty('--keyboard-inset');
    };
  }, []);
}
export function TransactionForm({
  type,
  original: sourceOriginal,
  purchase,
  requestedDate,
}: {
  type: TransactionType;
  original?: LedgerTransaction;
  purchase?: LedgerTransaction;
  requestedDate?: string;
}) {
  const { snapshot, run } = useLedger();
  const calendar = useCalendarOrigin();
  const suffix = calendar ? '?from=calendar' : '';
  const original = useRef(sourceOriginal).current;
  const key = original
    ? `edit-${original.id}`
    : purchase
      ? `refund-${purchase.id}`
      : requestedDate
        ? `new-${type}-${requestedDate}`
        : `new-${type}`;
  const [draft] = useState(() =>
    getDraft(key, type, snapshot.accounts, snapshot.settings, original, purchase, requestedDate),
  );
  const [values, setValues] = useState(draft.values);
  const [syncAssetRate, setSyncAssetRate] = useState(
    draft.syncAssetRate ?? (type === 'exchange' && !original),
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const locked = useRef(false);
  const amount = useRef<HTMLInputElement>(null);
  useKeyboardInset();
  useEffect(() => {
    updateDraft(key, { ...draft, values, syncAssetRate });
  }, [key, draft, values, syncAssetRate]);
  useEffect(() => {
    amount.current?.focus({ preventScroll: true });
  }, []);
  const set = (field: keyof TransactionInput, value: string) =>
    setValues((current) => {
      const next = { ...current, [field]: value };
      if ((type === 'transfer' || type === 'exchange') && field === 'accountId') {
        const from = snapshot.accounts.find((item) => item.id === value);
        const to = snapshot.accounts.find((item) => item.id === current.toAccountId);
        if (
          !from ||
          !to ||
          from.id === to.id ||
          (type === 'transfer' ? from.currency !== to.currency : from.currency === to.currency)
        ) {
          next.toAccountId = '';
          next.receivedAmount = '';
          if (current.feeMode === 'included') next.feeAmount = '';
        }
      }
      if (field === 'toAccountId' && current.toAccountId !== value) {
        next.receivedAmount = '';
        const before = snapshot.accounts.find((item) => item.id === current.toAccountId);
        const after = snapshot.accounts.find((item) => item.id === value);
        if (current.feeMode === 'included' && before?.currency !== after?.currency)
          next.feeAmount = '';
      }
      if (current.feeMode === 'included') next.feeAccountId = next.toAccountId;
      return next;
    });
  const account = snapshot.accounts.find((item) => item.id === values.accountId);
  const toAccountIds = snapshot.accounts
    .filter(
      (item) =>
        !!account &&
        item.id !== account.id &&
        !item.deletedAt &&
        (type === 'transfer'
          ? item.currency === account.currency
          : item.currency !== account.currency) &&
        (item.status !== 'archived' ||
          (original &&
            [original.accountId, original.toAccountId, original.fee?.accountId].includes(item.id))),
    )
    .map((item) => item.id);
  const toAccountId =
    (type === 'transfer' || type === 'exchange') && !toAccountIds.includes(values.toAccountId)
      ? ''
      : values.toAccountId;
  const target = snapshot.accounts.find((item) => item.id === toAccountId);
  const relatedPurchase =
    purchase ??
    snapshot.transactions.find(
      (item) => item.id === values.refundOfTransactionId && !item.deletedAt,
    );
  const effective = {
    ...values,
    toAccountId,
    ...(values.type === 'refund' && account?.currency === relatedPurchase?.currency
      ? { amount: values.refundSourceAmount }
      : {}),
    ...(values.feeMode === 'included' ? { feeAccountId: toAccountId } : {}),
  };
  const hasRefunds =
    !!original &&
    snapshot.transactions.some(
      (item) => !item.deletedAt && item.refundOfTransactionId === original.id,
    );
  const allowedArchived = original
    ? [original.accountId, original.toAccountId ?? '', original.fee?.accountId ?? '']
    : [];
  const moving = type === 'transfer' || type === 'exchange';
  let preview: LedgerTransaction | null = null;
  try {
    preview = normalizeTransaction(
      draft.id,
      effective,
      snapshot.accounts,
      snapshot.transactions,
      original,
    );
  } catch {
    /* incomplete form; show errors only after submit */
  }
  async function save() {
    if (locked.current) return;
    locked.current = true;
    setSaving(true);
    setError('');
    try {
      const id = await run(
        (repo) =>
          repo.saveTransaction(
            draft.id,
            effective,
            draft.expectedVersion,
            type === 'exchange' && syncAssetRate,
          ),
        '交易已保存到本机',
      );
      clearDraft(key);
      window.location.hash = `/bills/${id}${suffix}`;
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      locked.current = false;
      setSaving(false);
      setConfirm(false);
    }
  }
  return (
    <>
      <div className="entry-form-heading">
        <p>
          {original
            ? `编辑${transactionLabels[type]}`
            : purchase
              ? '关联原消费退款'
              : '填写金额、分类和账户后即可直接保存。'}
        </p>
        <PrivacyButton />
      </div>
      <Card>
        <form
          className="finance-form transaction-form"
          data-pwa-draft={key}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            setError('');
            try {
              const transaction = normalizeTransaction(
                draft.id,
                effective,
                snapshot.accounts,
                snapshot.transactions,
                original,
              );
              if (type === 'exchange' && syncAssetRate) exchangeAssetRate(transaction);
              if (original && moving) setConfirm(true);
              else void save();
            } catch (failure) {
              setError((failure as Error).message);
            }
          }}
        >
          {hasRefunds && (
            <p className="field-help">
              原消费已有退款，财务字段已锁定。仍可修改备注或确认历史统计汇率；后者会同步更新关联退款的统计依据。
            </p>
          )}
          <fieldset className="plain-fieldset" disabled={saving}>
            {type === 'refund' ? (
              <>
                <p className="refund-context">
                  原消费：{categoryName(relatedPurchase?.categoryId)} ·{' '}
                  <Money
                    minor={relatedPurchase?.amountMinor ?? null}
                    currency={relatedPurchase?.currency ?? 'MYR'}
                  />
                  ；剩余可退{' '}
                  <Money
                    minor={
                      relatedPurchase
                        ? (
                            BigInt(relatedPurchase.amountMinor) -
                            refundUsed(relatedPurchase.id, snapshot.transactions, original?.id)
                          ).toString()
                        : null
                    }
                    currency={relatedPurchase?.currency ?? 'MYR'}
                  />
                </p>
                <label className="field-label" htmlFor="refund-allocated">
                  本次退款抵扣原消费金额（{relatedPurchase?.currency}）
                </label>
                <input
                  ref={amount}
                  id="refund-allocated"
                  type={snapshot.settings.hideAmounts ? 'password' : 'text'}
                  inputMode="decimal"
                  autoComplete="off"
                  value={values.refundSourceAmount}
                  onChange={(event) => set('refundSourceAmount', event.target.value)}
                />
                <AccountSelect
                  id="transaction-account"
                  label="退款到账账户"
                  value={values.accountId}
                  onChange={(value) => set('accountId', value)}
                  allowedArchived={allowedArchived}
                />
                {account?.currency !== relatedPurchase?.currency && (
                  <>
                    <label className="field-label" htmlFor="transaction-amount">
                      实际到账金额（{account?.currency ?? '请选账户'}）
                    </label>
                    <input
                      id="transaction-amount"
                      type={snapshot.settings.hideAmounts ? 'password' : 'text'}
                      inputMode="decimal"
                      autoComplete="off"
                      value={values.amount}
                      onChange={(event) => set('amount', event.target.value)}
                    />
                    <p className="field-help">
                      保存两种原币的真实金额比；统计按原消费的分配金额及其历史依据抵扣，不改原消费。
                    </p>
                  </>
                )}
              </>
            ) : (
              <>
                <div className="entry-section-title">
                  <span>1</span>
                  <h2>{moving ? '转出金额' : '输入金额'}</h2>
                </div>
                <label className="field-label" htmlFor="transaction-amount">
                  {moving ? '转出金额' : '金额'}（{account?.currency ?? '请选账户'}）
                </label>
                <input
                  ref={amount}
                  id="transaction-amount"
                  className="transaction-amount"
                  type={snapshot.settings.hideAmounts ? 'password' : 'text'}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.00"
                  value={values.amount}
                  disabled={hasRefunds}
                  onChange={(event) => set('amount', event.target.value)}
                />
                {!moving && (
                  <>
                    <div className="entry-section-title">
                      <span>2</span>
                      <h2>选择分类</h2>
                    </div>
                    <CategoryPicker values={values} set={set} disabled={hasRefunds} />
                  </>
                )}
                <div className="entry-section-title">
                  <span>{moving ? '2' : '3'}</span>
                  <h2>{moving ? '确认账户和实际到账' : '确认并保存'}</h2>
                </div>
                <AccountSelect
                  id="transaction-account"
                  label={moving ? '转出账户' : type === 'income' ? '收款账户' : '付款账户'}
                  value={values.accountId}
                  allowedArchived={allowedArchived}
                  disabled={hasRefunds}
                  onChange={(value) => set('accountId', value)}
                />
                {moving && (
                  <>
                    <AccountSelect
                      id="transaction-to-account"
                      label="转入账户"
                      value={toAccountId}
                      accountIds={toAccountIds}
                      allowedArchived={allowedArchived}
                      onChange={(value) => set('toAccountId', value)}
                    />
                    <p className="field-help">
                      {type === 'transfer'
                        ? '转账仅支持同币种不同账户；跨币种请使用换汇。'
                        : '换汇仅显示不同币种的转入账户。'}
                      {toAccountIds.length === 0 ? ' 当前没有匹配账户，请先添加或恢复账户。' : ''}
                    </p>
                    {(type === 'exchange' || values.feeMode === 'included') && (
                      <>
                        <label className="field-label" htmlFor="received-amount">
                          实际到账金额（{target?.currency ?? '请选转入账户'}）
                        </label>
                        <input
                          id="received-amount"
                          type={snapshot.settings.hideAmounts ? 'password' : 'text'}
                          inputMode="decimal"
                          autoComplete="off"
                          value={values.receivedAmount}
                          onChange={(event) => set('receivedAmount', event.target.value)}
                        />
                      </>
                    )}
                    <FeeFields values={effective} set={set} allowedArchived={allowedArchived} />
                    {preview?.exchangeRate && (
                      <p className="exchange-rate-live">实际成交：{exchangeRateLabel(preview)}</p>
                    )}
                    {type === 'exchange' && (
                      <div className="exchange-asset-sync">
                        <label className="checkbox-row">
                          <input
                            type="checkbox"
                            checked={syncAssetRate}
                            onChange={(event) => setSyncAssetRate(event.target.checked)}
                          />
                          <span>保存时同步为总资产估值汇率</span>
                        </label>
                        <p className="field-help">
                          本月最新换汇会自动更新本月汇率；补录历史或更早的换汇不覆盖。上方勾选仅控制总资产估值。
                        </p>
                        <p className="field-help">
                          交易保存成功后更新账户页的估值汇率，保留最多六位小数；原币金额、成交记录和历史统计依据不变。
                        </p>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
            <details className="entry-more" open={original || requestedDate ? true : undefined}>
              <summary>日期、时间和备注</summary>
              <label className="field-label" htmlFor="transaction-date">
                {type === 'refund' ? '实际到账时间' : '交易日期和时间'}
              </label>
              <input
                id="transaction-date"
                type="datetime-local"
                value={values.localDateTime}
                disabled={hasRefunds}
                onChange={(event) => set('localDateTime', event.target.value)}
              />
              <label className="field-label" htmlFor="transaction-note">
                备注（可选）
              </label>
              <textarea
                id="transaction-note"
                rows={2}
                maxLength={500}
                value={values.note}
                onChange={(event) => set('note', event.target.value)}
              />
              <p className="field-help">日期按本笔记录的当地业务日期归月，保留时区与 UTC 时间。</p>
            </details>
            <StatisticsRateField values={values} set={set} />
          </fieldset>
          {preview ? (
            <TransactionEffects transaction={preview} editing={!!original} />
          ) : (
            <p className="field-help">填写有效金额、分类及账户后，将显示真实余额变化预览。</p>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="entry-savebar">
            <button type="submit" className="button button-primary" disabled={saving}>
              {saving ? '正在保存…' : original ? '保存修改' : '保存交易'}
            </button>
            {original && (
              <a
                className="button button-secondary"
                href={`#/bills/${original.id}${suffix}`}
                onClick={() => clearDraft(key)}
              >
                取消编辑
              </a>
            )}
          </div>
        </form>
      </Card>
      {confirm && preview && (
        <Modal title="确认修改资金转移" busy={saving} onClose={() => setConfirm(false)}>
          <p className="field-help">
            这将同时更新所有相关账户及手续费。旧版本流水将标记替代，不能只修改一端。
          </p>
          <TransactionEffects transaction={preview} editing />
          <div className="dialog-actions">
            <button
              className="button button-secondary"
              disabled={saving}
              onClick={() => setConfirm(false)}
            >
              取消
            </button>
            <button className="button button-primary" disabled={saving} onClick={() => void save()}>
              确认修改
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
