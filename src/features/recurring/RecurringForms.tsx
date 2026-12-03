import { useRef, useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import { Modal, Money } from '../../shared/finance-ui';
import type {
  RecurringInput,
  RecurringOccurrence,
  RecurringRule,
  TransactionInput,
} from '../../domain/models';
import { localToday, newId, accountBalance } from '../../domain/accounts';
import { expenseCategories } from '../../domain/categories';
import { minorToInput } from '../../domain/money';
import { localNow } from '../../domain/transactions';
export function RuleEditor({ rule, onClose }: { rule?: RecurringRule; onClose: () => void }) {
  const { snapshot, run, busy } = useLedger();
  const stableId = useRef(rule?.id ?? newId());
  const expected = useRef(rule?.version ?? 0);
  const [value, set] = useState<RecurringInput>(() => ({
    name: rule?.name ?? '',
    amount: rule ? minorToInput(rule.expectedAmount) : '',
    currency: rule?.currency ?? snapshot.settings.defaultCurrency,
    categoryId: rule?.categoryId ?? 'expense-8',
    accountId: rule?.accountId ?? '',
    frequency: rule?.frequency ?? 'monthly',
    interval: rule?.interval ?? 1,
    startDate: rule?.startDate ?? localToday(),
    endDate: rule?.endDate ?? '',
    note: rule?.note ?? '',
  }));
  const [error, setError] = useState('');
  const patch = (fields: Partial<RecurringInput>) => set((v) => ({ ...v, ...fields }));
  return (
    <Modal title={rule ? '编辑周期规则' : '创建周期账单'} onClose={onClose} busy={busy}>
      <form
        className="finance-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setError('');
          try {
            await run(
              (repo) => repo.saveRecurring(stableId.current, value, expected.current),
              '周期规则已保存；未确认不扣款',
            );
            onClose();
          } catch (failure) {
            setError((failure as Error).message);
          }
        }}
      >
        <fieldset className="plain-fieldset stage6-fields" disabled={busy}>
          <label>
            名称
            <input
              required
              maxLength={60}
              value={value.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </label>
          <div className="stage6-two">
            <label>
              预计金额
              <input
                required
                inputMode="decimal"
                value={value.amount}
                onChange={(e) => patch({ amount: e.target.value })}
                placeholder="0.00"
              />
            </label>
            <label>
              币种
              <select
                aria-label="币种"
                value={value.currency}
                onChange={(e) =>
                  patch({ currency: e.target.value as RecurringInput['currency'], accountId: '' })
                }
              >
                <option>MYR</option>
                <option>CNY</option>
              </select>
            </label>
          </div>
          <label>
            扣款账户
            <select
              aria-label="扣款账户"
              required
              value={value.accountId}
              onChange={(e) => patch({ accountId: e.target.value })}
            >
              <option value="">请选择账户</option>
              {snapshot.accounts
                .filter((a) => a.status !== 'archived' && a.currency === value.currency)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.currency}
                  </option>
                ))}
            </select>
          </label>
          <label>
            支出分类
            <select
              aria-label="支出分类"
              value={value.categoryId}
              onChange={(e) => patch({ categoryId: e.target.value })}
            >
              {expenseCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            开始日期
            <input
              required
              type="date"
              min="1900-01-01"
              max="9999-12-31"
              value={value.startDate}
              onChange={(e) => patch({ startDate: e.target.value })}
            />
          </label>
          <div className="stage6-two">
            <label>
              重复周期
              <select
                aria-label="重复周期"
                value={value.frequency}
                onChange={(e) =>
                  patch({ frequency: e.target.value as RecurringInput['frequency'] })
                }
              >
                <option value="weekly">每周</option>
                <option value="monthly">每月</option>
                <option value="yearly">每年</option>
              </select>
            </label>
            <label>
              重复间隔
              <input
                required
                type="number"
                min={1}
                max={120}
                value={value.interval}
                onChange={(e) => patch({ interval: Number(e.target.value) })}
              />
            </label>
          </div>
          <label>
            结束日期（可选）
            <input
              type="date"
              min={value.startDate}
              max="9999-12-31"
              value={value.endDate}
              onChange={(e) => patch({ endDate: e.target.value })}
            />
          </label>
          <label>
            备注
            <textarea
              maxLength={500}
              value={value.note}
              onChange={(e) => patch({ note: e.target.value })}
            />
          </label>
        </fieldset>
        <p className="field-help">
          按设备本地记账日期识别到期；目标日不存在时取当月最后一天，之后仍按原始日期。间隔 2
          表示每两周/月/年。
        </p>
        {rule && (
          <p className="field-help">
            编辑只影响今天之后的新计划及未来待确认项；已到期待办保留原计划，已支付交易不变。修改实际付款请打开对应正式交易。
          </p>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <button className="button button-primary" disabled={busy}>
          保存周期规则
        </button>
      </form>
    </Modal>
  );
}
export function Payment({ item, onClose }: { item: RecurringOccurrence; onClose: () => void }) {
  const { snapshot, run, busy } = useLedger();
  const [amount, setAmount] = useState(minorToInput(item.expectedAmount)),
    [date, setDate] = useState(localToday()),
    [account, setAccount] = useState(
      snapshot.accounts.some((a) => a.id === item.accountId && a.status !== 'archived')
        ? item.accountId
        : '',
    ),
    [category, setCategory] = useState(item.categoryId),
    [note, setNote] = useState(item.note),
    [error, setError] = useState('');
  const selected = snapshot.accounts.find((a) => a.id === account);
  const balance = selected ? accountBalance(selected, snapshot.entries) : null;
  return (
    <Modal title="确认周期付款" onClose={onClose} busy={busy}>
      <h3>{item.name}</h3>
      <p className="field-help">
        计划 {item.scheduledDate} · 预计{' '}
        <Money minor={item.expectedAmount} currency={item.currency} />
      </p>
      <form
        className="finance-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setError('');
          const input: TransactionInput = {
            type: 'expense',
            accountId: account,
            toAccountId: '',
            amount,
            receivedAmount: '',
            categoryId: category,
            localDateTime: `${date}${date === localToday() ? localNow().slice(10) : 'T12:00'}`,
            note,
            statisticsRate: '',
            feeMode: 'none',
            feeAmount: '',
            feeAccountId: '',
            refundOfTransactionId: '',
            refundSourceAmount: '',
          };
          try {
            await run(
              (repo) => repo.resolveOccurrence(item.ruleId, item.scheduledDate, 'confirm', input),
              '已支付并保存一笔正式支出',
            );
            onClose();
          } catch (failure) {
            setError((failure as Error).message);
          }
        }}
      >
        <fieldset className="plain-fieldset stage6-fields" disabled={busy}>
          <label>
            实际支付金额
            <input
              required
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label>
            实际付款日期
            <input
              required
              type="date"
              min="1900-01-01"
              max={localToday()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label>
            付款账户
            <select
              aria-label="付款账户"
              required
              value={account}
              onChange={(e) => setAccount(e.target.value)}
            >
              <option value="">请选择账户</option>
              {snapshot.accounts
                .filter((a) => a.status !== 'archived')
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.currency}
                  </option>
                ))}
            </select>
          </label>
          <p className="field-help">
            实际付款以所选账户币种 {selected?.currency ?? '—'} 记账，不自动换算预计金额。
            {balance?.known ? (
              <>
                当前余额 <Money minor={balance.minor} currency={selected!.currency} />
                ；余额不足仍可记录实际付款。
              </>
            ) : (
              '账户余额待确认时仍可记录真实支出。'
            )}
          </p>
          <label>
            付款分类
            <select
              aria-label="付款分类"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {expenseCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            付款备注
            <textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </fieldset>
        <p className="field-help">按实际付款日期统计；预计金额与原计划到期日保留。</p>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <button className="button button-primary" disabled={busy}>
          确认已支付
        </button>
      </form>
    </Modal>
  );
}
