import { useMemo, useRef, useState } from 'react';
import { Tag, Utensils, ShoppingBag, Car, House, ReceiptText } from 'lucide-react';
import { useLedger } from '../../app/LedgerProvider';
import { Card, SectionHeading } from '../../shared/ui';
import { Modal, Money } from '../../shared/finance-ui';
import { currentMonth, monthRange, moveMonth } from '../../domain/history';
import { categoryLabel, aggregateAnalytics } from '../../domain/analytics';
import { expenseCategories } from '../../domain/categories';
import { budgetUsage } from '../../domain/budgets';
import { minorToInput } from '../../domain/money';
import type { BudgetInput, Currency, MonthlyBudget } from '../../domain/models';
import { useAnalytics } from './useAnalytics';

const categoryIcons = [Utensils, ShoppingBag, Car, House];
export function BudgetUsage({
  title,
  limit,
  used,
  currency,
  complete = true,
  category,
}: {
  title: string;
  limit: string;
  used: string;
  currency: Currency;
  complete?: boolean;
  category?: string;
}) {
  const { snapshot } = useLedger();
  const hidden = snapshot.settings.hideAmounts;
  const value = budgetUsage(limit, used, complete);
  const Icon =
    category === 'expense-fee'
      ? ReceiptText
      : category
        ? (categoryIcons[Number(category.split('-')[1])] ?? Tag)
        : Tag;
  return (
    <div
      className={`budget-usage ${value.status === '已超支' ? 'over' : value.status === '接近上限' || value.status === '已达上限' ? 'near' : ''}`}
      data-testid={category ? `budget-${category}` : 'budget-total'}
    >
      <div className="budget-usage-heading">
        <h3>
          <Icon size={16} />
          {title}
        </h3>
        <span>{hidden ? '金额已隐藏' : value.status}</span>
      </div>
      <strong>
        <Money minor={limit} currency={currency} />
      </strong>
      <div className="budget-usage-values">
        <span>
          已用 <Money minor={used} currency={currency} />
        </span>
        <span>
          剩余 <Money minor={value.remaining} currency={currency} />
        </span>
      </div>
      <div
        className="budget-track"
        role="img"
        aria-label={hidden ? '预算使用情况已隐藏' : `预算使用 ${value.percent}，${value.status}`}
      >
        <i style={{ width: hidden ? '0%' : `${value.width}%` }} />
      </div>
      <p className="field-help">
        {hidden ? '••••' : value.percent}
        {!hidden && value.status === '已超支' && (
          <>
            {' '}
            · 已超支 <Money minor={(-BigInt(value.remaining)).toString()} currency={currency} />
          </>
        )}
        {!complete && ' · 仅已折算部分，不能判断完整预算表现'}
      </p>
    </div>
  );
}
function BudgetEditor({
  month,
  existing: sourceBudget,
  onClose,
}: {
  month: string;
  existing?: MonthlyBudget;
  onClose: () => void;
}) {
  const { snapshot, run } = useLedger();
  const existing = useRef(sourceBudget).current;
  const [values, setValues] = useState<BudgetInput>(() => ({
    month,
    currency: existing?.currency ?? snapshot.settings.defaultCurrency,
    total:
      existing?.totalBudget === null || existing?.totalBudget === undefined
        ? ''
        : minorToInput(existing.totalBudget),
    categories: Object.fromEntries(
      Object.entries(existing?.categoryBudgets ?? {}).map(([id, minor]) => [
        id,
        minorToInput(minor),
      ]),
    ),
  }));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [copied, setCopied] = useState(false);
  const locked = useRef(false);
  const categories = useMemo(
    () => [
      ...new Set([
        ...expenseCategories.map((item) => item.id),
        'expense-fee',
        ...snapshot.transactions
          .filter((item) => item.type === 'expense' || item.type === 'refund')
          .map((item) => item.categoryId ?? 'uncategorized'),
        ...Object.keys(existing?.categoryBudgets ?? {}),
      ]),
    ],
    [snapshot.transactions, existing],
  );
  const previous = snapshot.budgets?.find(
    (item) => item.month === moveMonth(month, -1) && !item.deletedAt,
  );
  return (
    <Modal title="设置月度预算" busy={busy} onClose={onClose}>
      <form
        className="finance-form budget-form"
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          if (locked.current) return;
          locked.current = true;
          setBusy(true);
          setError('');
          try {
            await run(
              (repo) => repo.saveBudget(values, existing?.version ?? 0),
              '本月独立预算已保存',
            );
            onClose();
          } catch (failure) {
            setError((failure as Error).message);
          } finally {
            locked.current = false;
            setBusy(false);
          }
        }}
      >
        <fieldset className="plain-fieldset" disabled={busy}>
          <p>{month} · 每月独立，不结转余额；分类限额不叠加到总预算。</p>
          <label className="field-label" htmlFor="budget-currency">
            预算币种
          </label>
          <select
            id="budget-currency"
            value={values.currency}
            onChange={(event) => setValues({ ...values, currency: event.target.value as Currency })}
          >
            <option>MYR</option>
            <option>CNY</option>
          </select>
          {existing && values.currency !== existing.currency && (
            <p className="field-help">请核对新币种金额；不会自动换算原输入。</p>
          )}
          <label className="field-label" htmlFor="total-budget">
            月度总预算
          </label>
          <input
            id="total-budget"
            inputMode="decimal"
            type={snapshot.settings.hideAmounts ? 'password' : 'text'}
            placeholder="留空表示未设置，允许0"
            value={values.total}
            onChange={(event) => setValues({ ...values, total: event.target.value })}
          />
          <button
            type="button"
            className="button button-secondary"
            disabled={!previous}
            onClick={() => {
              if (!previous) return;
              setValues({
                month,
                currency: previous.currency,
                total: previous.totalBudget === null ? '' : minorToInput(previous.totalBudget),
                categories: Object.fromEntries(
                  Object.entries(previous.categoryBudgets).map(([id, value]) => [
                    id,
                    minorToInput(value),
                  ]),
                ),
              });
              setCopied(true);
            }}
          >
            沿用上个月配置
          </button>
          {copied && (
            <p role="status" className="field-help">
              已载入上月配置，保存后成为本月独立预算；不会复制使用金额。
            </p>
          )}
          <h3>一级消费分类预算</h3>
          <p className="field-help">留空不设限；历史分类保留原标识，已归档账户的交易仍参与统计。</p>
          {categories.map((id) => (
            <label className="budget-category-input" key={id}>
              <span>{categoryLabel(id)}</span>
              <input
                aria-label={`${categoryLabel(id)}预算`}
                inputMode="decimal"
                type={snapshot.settings.hideAmounts ? 'password' : 'text'}
                placeholder="未设置"
                value={values.categories[id] ?? ''}
                onChange={(event) =>
                  setValues({
                    ...values,
                    categories: { ...values.categories, [id]: event.target.value },
                  })
                }
              />
            </label>
          ))}
        </fieldset>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button
            className="button button-secondary"
            type="button"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button className="button button-primary" disabled={busy}>
            {busy ? '正在保存…' : '保存预算'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function BudgetCard({ month, compact = false }: { month: string; compact?: boolean }) {
  const { snapshot } = useLedger();
  const [editing, setEditing] = useState(false);
  const budget = snapshot.budgets?.find((item) => item.month === month && !item.deletedAt);
  const index = useAnalytics(budget?.currency);
  const range = monthRange(month),
    summary = aggregateAnalytics(index, range.start, range.end);
  const complete = !summary.missing.length && !snapshot.invalidTransactionCount;
  return (
    <>
      <Card label="月度预算">
        <SectionHeading title="月度预算">
          <button className="text-link budget-card-action" onClick={() => setEditing(true)}>
            {budget ? '编辑预算' : '设置预算'}
          </button>
        </SectionHeading>
        {budget?.totalBudget !== null && budget?.totalBudget !== undefined ? (
          <BudgetUsage
            title="本月总预算"
            limit={budget.totalBudget}
            used={summary.netExpense}
            currency={budget.currency}
            complete={complete}
          />
        ) : (
          <p className="budget-empty">尚未设置本月预算。按月独立，不结转余额。</p>
        )}
        {!compact &&
          budget &&
          Object.entries(budget.categoryBudgets).map(([id, limit]) => (
            <BudgetUsage
              key={id}
              title={categoryLabel(id)}
              category={id}
              limit={limit}
              used={summary.categories.find((item) => item.id === id)?.netExpense ?? '0'}
              currency={budget.currency}
              complete={complete}
            />
          ))}
        {compact && (
          <a className="text-link" href={`#/statistics?tab=budget&month=${month}`}>
            查看分类预算
          </a>
        )}
        <p className="field-help">
          {budget?.currency ?? index.currency} · 按该月已保存的月度汇率折算
          。缺少换算依据时只显示已折算部分。
        </p>
      </Card>
      {editing && (
        <BudgetEditor
          key={month}
          month={month}
          existing={budget}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}
export function BudgetPanel({ requestedMonth }: { requestedMonth?: string }) {
  const [month, setMonth] = useState(requestedMonth ?? currentMonth());
  return (
    <div className="page-stack">
      <label className="analytics-month-label">
        预算月份
        <input
          type="month"
          min="1900-01"
          max="9999-12"
          value={month}
          onChange={(event) => {
            if (
              /^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value) &&
              event.target.value >= '1900-01' &&
              event.target.value <= '9999-12'
            )
              setMonth(event.target.value);
          }}
        />
      </label>
      <BudgetCard key={month} month={month} />
    </div>
  );
}
