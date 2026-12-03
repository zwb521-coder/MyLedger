import { useRef, useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import type { Account, AccountInput, AccountType, Currency } from '../../domain/models';
import { accountTypes } from '../../domain/models';
import { accountBalance, localToday, newId, validateAccount } from '../../domain/accounts';
import { minorToInput, parseMoney, normalizeRate } from '../../domain/money';
import { Modal, Money, PrivacyButton } from '../../shared/finance-ui';

export function AccountForm({
  account: sourceAccount,
  onClose,
  onSaved,
}: {
  account?: Account;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const account = useRef(sourceAccount).current;
  const { snapshot, run } = useLedger();
  const [values, setValues] = useState<AccountInput>(() => ({
    name: account?.name ?? '',
    type: account?.type ?? 'bank',
    currency: account?.currency ?? snapshot.settings.defaultCurrency,
    openingAmount:
      account?.openingBalance === null || !account ? '' : minorToInput(account.openingBalance),
    openingDate: account?.openingBalanceDate ?? localToday(),
  }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const operationId = useRef(newId());
  const hasEntries = !!account && snapshot.entries.some((entry) => entry.accountId === account.id);
  const set = (key: keyof AccountInput, value: string) =>
    setValues((current) => ({ ...current, [key]: value }));
  return (
    <Modal title={account ? '编辑账户与初始余额' : '添加账户'} onClose={onClose} busy={saving}>
      <form
        className="finance-form"
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          if (submitting.current) return;
          setError('');
          try {
            validateAccount(values);
          } catch (failure) {
            setError((failure as Error).message);
            return;
          }
          submitting.current = true;
          setSaving(true);
          try {
            if (account) await run((repo) => repo.update(account.id, account.version, values));
            else await run((repo) => repo.create(operationId.current, values));
            onSaved(account?.id ?? operationId.current);
          } catch (failure) {
            setError((failure as Error).message);
          } finally {
            submitting.current = false;
            setSaving(false);
          }
        }}
      >
        <fieldset disabled={saving} className="plain-fieldset">
          <label className="field-label" htmlFor="account-name">
            账户名称
          </label>
          <input
            id="account-name"
            autoFocus
            autoComplete="off"
            maxLength={60}
            value={values.name}
            placeholder="例如：日常银行卡"
            onChange={(event) => set('name', event.target.value)}
          />
          <div className="form-grid">
            <div>
              <label className="field-label" htmlFor="account-type">
                账户类型
              </label>
              <select
                id="account-type"
                value={values.type}
                onChange={(event) => set('type', event.target.value as AccountType)}
              >
                {Object.entries(accountTypes).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="account-currency">
                账户币种
              </label>
              <select
                id="account-currency"
                value={values.currency}
                disabled={hasEntries}
                onChange={(event) => set('currency', event.target.value as Currency)}
              >
                <option value="MYR">MYR · 马币</option>
                <option value="CNY">CNY · 人民币</option>
              </select>
            </div>
          </div>
          {hasEntries && <p className="field-help">已有账本流水，币种已锁定。</p>}
          <div className="field-label-row">
            <label className="field-label" htmlFor="opening-amount">
              初始余额（{values.currency}）
            </label>
            <PrivacyButton />
          </div>
          <div className="signed-amount-field">
            <input
              id="opening-amount"
              inputMode="decimal"
              type={snapshot.settings.hideAmounts ? 'password' : 'text'}
              autoComplete="off"
              value={values.openingAmount}
              placeholder="可暂不填写；输入 0 表示确认零余额"
              onChange={(event) => set('openingAmount', event.target.value)}
              aria-describedby="opening-help"
            />
            <button
              type="button"
              className="button button-secondary"
              aria-label="切换初始余额正负"
              aria-pressed={values.openingAmount.startsWith('-')}
              onClick={() => {
                set(
                  'openingAmount',
                  values.openingAmount.startsWith('-')
                    ? values.openingAmount.slice(1)
                    : `-${values.openingAmount}`,
                );
                document.getElementById('opening-amount')?.focus();
              }}
            >
              ±
            </button>
          </div>
          <p id="opening-help" className="field-help">
            留空表示余额未知，不会计入已知资产。支持负数及两位小数。
          </p>
          <label className="field-label" htmlFor="opening-date">
            余额生效日期
          </label>
          <input
            id="opening-date"
            type="date"
            max={localToday()}
            value={values.openingDate}
            onChange={(event) => set('openingDate', event.target.value)}
          />
          <p className="field-help">
            作为当天期初余额；更早的流水不重复计入。修改基准会保留原记录，不会删除历史。
          </p>
        </fieldset>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={onClose}
            disabled={saving}
          >
            取消
          </button>
          <button className="button button-primary" type="submit" disabled={saving}>
            {saving ? '正在保存…' : '保存账户'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ReconcileForm({ account, onClose }: { account: Account; onClose: () => void }) {
  const { snapshot, run } = useLedger();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const operationId = useRef(newId());
  // Freeze the version/balance being reviewed; another tab cannot silently change the diff.
  const original = useRef({ account, balance: accountBalance(account, snapshot.entries) }).current;
  let difference: string | null = null;
  try {
    if (amount.trim() && original.balance.known)
      difference = (BigInt(parseMoney(amount)) - BigInt(original.balance.minor!)).toString();
  } catch {
    /* validation is shown on submit */
  }
  return (
    <Modal title="核对余额" onClose={onClose} busy={saving}>
      <form
        className="finance-form"
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          if (submitting.current) return;
          setError('');
          submitting.current = true;
          setSaving(true);
          try {
            await run(
              (repo) =>
                repo.reconcile(
                  original.account.id,
                  original.account.version,
                  amount,
                  note,
                  operationId.current,
                ),
              '余额核对已保存',
            );
            onClose();
          } catch (failure) {
            setError((failure as Error).message);
          } finally {
            submitting.current = false;
            setSaving(false);
          }
        }}
      >
        <p className="muted-text">
          {account.name} · {account.currency}
        </p>
        <div className="reconcile-summary">
          <span>账本计算余额</span>
          <strong>
            <Money minor={original.balance.minor} currency={account.currency} />
          </strong>
        </div>
        <fieldset className="plain-fieldset" disabled={saving || !original.balance.known}>
          <label className="field-label" htmlFor="actual-balance">
            银行或钱包实际余额
          </label>
          <div className="signed-amount-field">
            <input
              id="actual-balance"
              type={snapshot.settings.hideAmounts ? 'password' : 'text'}
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              autoFocus
            />
            <button
              type="button"
              className="button button-secondary"
              aria-label="切换实际余额正负"
              aria-pressed={amount.startsWith('-')}
              onClick={() => {
                setAmount(amount.startsWith('-') ? amount.slice(1) : `-${amount}`);
                document.getElementById('actual-balance')?.focus();
              }}
            >
              ±
            </button>
          </div>
          <div className="reconcile-summary">
            <span>将记录的调整差额</span>
            <strong data-testid="reconcile-difference">
              <Money minor={difference} currency={account.currency} />
            </strong>
          </div>
          <label className="field-label" htmlFor="adjustment-note">
            核对备注（可选）
          </label>
          <textarea
            id="adjustment-note"
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
          />
        </fieldset>
        <p className="field-help">
          确认后新增可追溯的余额调整流水，不计入收入或消费。差额为零时也保留核对记录。
        </p>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="button button-secondary"
            disabled={saving}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={saving || !original.balance.known}
          >
            {saving ? '正在保存…' : '确认核对并保存'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function RateForm({ onClose }: { onClose: () => void }) {
  const { snapshot, run } = useLedger();
  const [rate, setRate] = useState(snapshot.settings.assetRate ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  return (
    <Modal title="确认总资产估值汇率" onClose={onClose} busy={saving}>
      <form
        className="finance-form"
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          if (submitting.current) return;
          setError('');
          try {
            normalizeRate(rate);
          } catch (failure) {
            setError((failure as Error).message);
            return;
          }
          submitting.current = true;
          setSaving(true);
          try {
            await run((repo) => repo.settings({ assetRate: rate }), '估值汇率已确认');
            onClose();
          } catch (failure) {
            setError((failure as Error).message);
          } finally {
            submitting.current = false;
            setSaving(false);
          }
        }}
      >
        <label className="field-label" htmlFor="asset-rate">
          1 MYR = 多少 CNY？
        </label>
        <input
          id="asset-rate"
          inputMode="decimal"
          type="text"
          autoComplete="off"
          placeholder="请输入你确认的汇率"
          value={rate}
          onChange={(event) => setRate(event.target.value)}
          autoFocus
          disabled={saving}
        />
        <p className="field-help">
          仅用于总资产估值。不会修改原币余额、成交汇率或历史收支；不使用自动参考汇率。
        </p>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={onClose}
            disabled={saving}
          >
            取消
          </button>
          <button className="button button-primary" type="submit" disabled={saving}>
            {saving ? '正在保存…' : '确认汇率'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
