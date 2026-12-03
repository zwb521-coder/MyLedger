import type { TransactionInput } from '../../domain/models';
import { useLedger } from '../../app/LedgerProvider';
import { displayRate } from '../../domain/money';
import { expenseCategories, incomeCategories } from '../../domain/categories';

export type SetField = (key: keyof TransactionInput, value: string) => void;
export function AccountSelect({
  id,
  label,
  value,
  onChange,
  allowedArchived = [],
  disabled = false,
  accountIds,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  allowedArchived?: string[];
  disabled?: boolean;
  accountIds?: string[];
}) {
  const { snapshot } = useLedger();
  return (
    <div>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">请选择账户</option>
        {snapshot.accounts
          .filter(
            (account) => account.status !== 'archived' || allowedArchived.includes(account.id),
          )
          .filter((account) => accountIds === undefined || accountIds.includes(account.id))
          .map((account) => (
            <option key={account.id} value={account.id}>
              {account.name} · {account.currency}
              {account.status === 'hidden'
                ? '（隐藏）'
                : account.status === 'archived'
                  ? '（归档）'
                  : ''}
            </option>
          ))}
      </select>
    </div>
  );
}
export function CategoryPicker({
  values,
  set,
  disabled,
}: {
  values: TransactionInput;
  set: SetField;
  disabled: boolean;
}) {
  const categories = values.type === 'income' ? incomeCategories : expenseCategories;
  return (
    <div className="category-picker" role="group" aria-label="选择分类">
      {categories.map((category) => (
        <button
          key={category.id}
          type="button"
          className="button"
          aria-pressed={values.categoryId === category.id}
          disabled={disabled}
          onClick={() => set('categoryId', category.id)}
        >
          {category.name}
        </button>
      ))}
    </div>
  );
}
export function FeeFields({
  values,
  set,
  allowedArchived,
}: {
  values: TransactionInput;
  set: SetField;
  allowedArchived: string[];
}) {
  const { snapshot } = useLedger();
  const account = snapshot.accounts.find(
    (item) =>
      item.id === (values.feeMode === 'included' ? values.toAccountId : values.feeAccountId),
  );
  return (
    <>
      <label className="field-label" htmlFor="fee-mode">
        手续费处理
      </label>
      <select
        id="fee-mode"
        value={values.feeMode}
        onChange={(event) => {
          const mode = event.target.value;
          set('feeMode', mode);
          if (mode === 'included') set('feeAccountId', values.toAccountId);
        }}
      >
        <option value="none">无手续费</option>
        <option value="separate">从账户另外扣除</option>
        <option value="included">已含在实际到账金额中</option>
      </select>
      {values.feeMode !== 'none' && (
        <>
          <AccountSelect
            id="fee-account"
            label="手续费扣款账户"
            value={values.feeMode === 'included' ? values.toAccountId : values.feeAccountId}
            allowedArchived={allowedArchived}
            disabled={values.feeMode === 'included'}
            onChange={(value) => set('feeAccountId', value)}
          />
          <label className="field-label" htmlFor="fee-amount">
            手续费金额（{account?.currency ?? '请选账户'}）
          </label>
          <input
            id="fee-amount"
            type={snapshot.settings.hideAmounts ? 'password' : 'text'}
            inputMode="decimal"
            autoComplete="off"
            value={values.feeAmount}
            onChange={(event) => set('feeAmount', event.target.value)}
          />
          <p className="field-help">
            {values.feeMode === 'included'
              ? '到账金额已是扣费后的净额；仅记录费用统计，不再扣一次余额。'
              : '本金与手续费分开保存，在所选账户额外扣款，费用只统计一次。'}
          </p>
        </>
      )}
    </>
  );
}
export function StatisticsRateField({ values, set }: { values: TransactionInput; set: SetField }) {
  const { snapshot } = useLedger();
  if (
    values.type === 'refund' ||
    ((values.type === 'transfer' || values.type === 'exchange') && values.feeMode === 'none')
  )
    return null;
  return (
    <details className="statistics-rate-field">
      <summary>历史统计折算依据（可选）</summary>
      <label className="field-label" htmlFor="statistics-rate">
        本笔历史汇率：1 MYR = 多少 CNY？
      </label>
      <input
        id="statistics-rate"
        type="text"
        inputMode="decimal"
        value={values.statisticsRate}
        onChange={(event) => set('statisticsRate', event.target.value)}
        placeholder="未填写则不擅自折算其他币种"
        autoComplete="off"
      />
      <p className="field-help">
        填写并保存即确认本笔统计依据；留空时原币统计仍有效，跨币种合计会标示不完整。总资产估值变化不会改写本笔。
      </p>
      {snapshot.settings.assetRate && (
        <button
          type="button"
          className="text-link"
          onClick={() => set('statisticsRate', snapshot.settings.assetRate!)}
        >
          确认采用资产参考值 {displayRate(snapshot.settings.assetRate)}
        </button>
      )}
    </details>
  );
}
