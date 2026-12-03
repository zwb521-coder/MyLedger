import { useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import { Modal } from '../../shared/finance-ui';
import { localToday } from '../../domain/accounts';
import {
  datePreset,
  emptyFilters,
  historyCategoryName,
  historyLabels,
  validateFilters,
} from '../../domain/history';
import type { HistoryFilters as Filters, HistoryType } from '../../domain/history';
import { expenseCategories, incomeCategories } from '../../domain/categories';

export function HistoryFilters({
  applied,
  onApply,
  onClose,
}: {
  applied: Filters;
  onApply: (value: Filters) => void;
  onClose: () => void;
}) {
  const { snapshot } = useLedger();
  const [value, setValue] = useState(applied);
  const [error, setError] = useState('');
  const set = <K extends keyof Filters>(key: K, next: Filters[K]) =>
    setValue((current) => ({ ...current, [key]: next }));
  const toggle = (key: 'types' | 'accounts' | 'categories', id: string) =>
    setValue((current) => ({
      ...current,
      [key]: current[key].includes(id as never)
        ? current[key].filter((item) => item !== id)
        : [...current[key], id],
    }));
  const categories = [
    ...new Set(
      [...expenseCategories, ...incomeCategories]
        .map((item) => item.id)
        .concat(
          'expense-fee',
          snapshot.transactions.flatMap((item) => (item.categoryId ? [item.categoryId] : [])),
        ),
    ),
  ];
  return (
    <Modal title="筛选账单" onClose={onClose} className="history-filter-dialog">
      <form
        className="finance-form history-filter-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          try {
            validateFilters(value);
            onApply(value);
          } catch (failure) {
            setError((failure as Error).message);
          }
        }}
      >
        <p className="field-help">
          不同条件同时满足；同一项内多选匹配任意一个。金额范围按指定原币的绝对金额，换汇两端及关联手续费均可匹配。
        </p>
        <fieldset>
          <legend>日期范围</legend>
          <div className="history-presets">
            {[
              ['today', '今天'],
              ['week', '最近7天'],
              ['month', '本月'],
              ['previous', '上个月'],
              ['all', '全部日期'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                className="button button-secondary"
                onClick={() =>
                  setValue((current) => ({ ...current, ...datePreset(id, localToday()) }))
                }
              >
                {label}
              </button>
            ))}
          </div>
          <label className="field-label" htmlFor="filter-start">
            开始日期
          </label>
          <input
            id="filter-start"
            type="date"
            value={value.start}
            onChange={(event) => set('start', event.target.value)}
          />
          <label className="field-label" htmlFor="filter-end">
            结束日期
          </label>
          <input
            id="filter-end"
            type="date"
            value={value.end}
            onChange={(event) => set('end', event.target.value)}
          />
        </fieldset>
        <fieldset>
          <legend>交易类型</legend>
          <div className="filter-checks">
            {(Object.keys(historyLabels) as HistoryType[]).map((type) => (
              <label className="checkbox-row" key={type}>
                <input
                  type="checkbox"
                  checked={value.types.includes(type)}
                  onChange={() => toggle('types', type)}
                />
                {historyLabels[type]}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>账户（包含归档历史）</legend>
          <div className="filter-checks">
            {snapshot.accounts.map((account) => (
              <label className="checkbox-row" key={account.id}>
                <input
                  type="checkbox"
                  checked={value.accounts.includes(account.id)}
                  onChange={() => toggle('accounts', account.id)}
                />
                {account.name} · {account.currency}
                {account.status === 'archived'
                  ? '（归档）'
                  : account.status === 'hidden'
                    ? '（隐藏）'
                    : ''}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>分类</legend>
          <div className="filter-checks">
            {categories.map((id) => (
              <label className="checkbox-row" key={id}>
                <input
                  type="checkbox"
                  checked={value.categories.includes(id)}
                  onChange={() => toggle('categories', id)}
                />
                {historyCategoryName(id)}
                {id.startsWith('income-')
                  ? '（收入）'
                  : id.startsWith('expense-') && id !== 'expense-fee'
                    ? '（支出）'
                    : ''}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="field-label" htmlFor="filter-currency">
          涉及币种
        </label>
        <select
          id="filter-currency"
          value={value.currency}
          onChange={(event) => set('currency', event.target.value as Filters['currency'])}
        >
          <option value="">全部</option>
          <option>MYR</option>
          <option>CNY</option>
        </select>
        <fieldset>
          <legend>原币金额范围</legend>
          <label className="field-label" htmlFor="amount-currency">
            金额筛选币种
          </label>
          <select
            id="amount-currency"
            value={value.amountCurrency}
            onChange={(event) =>
              set('amountCurrency', event.target.value as Filters['amountCurrency'])
            }
          >
            <option>MYR</option>
            <option>CNY</option>
          </select>
          <label className="field-label" htmlFor="minimum">
            最低金额
          </label>
          <input
            id="minimum"
            inputMode="decimal"
            autoComplete="off"
            type={snapshot.settings.hideAmounts ? 'password' : 'text'}
            value={value.minimum}
            onChange={(event) => set('minimum', event.target.value)}
          />
          <label className="field-label" htmlFor="maximum">
            最高金额
          </label>
          <input
            id="maximum"
            inputMode="decimal"
            autoComplete="off"
            type={snapshot.settings.hideAmounts ? 'password' : 'text'}
            value={value.maximum}
            onChange={(event) => set('maximum', event.target.value)}
          />
        </fieldset>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              setValue({ ...emptyFilters(), ...datePreset('all', localToday()) });
              setError('');
            }}
          >
            清除面板条件
          </button>
          <button type="button" className="button button-secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="button button-primary">
            应用筛选
          </button>
        </div>
      </form>
    </Modal>
  );
}
