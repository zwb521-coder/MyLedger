import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ReceiptText,
} from 'lucide-react';
import { Card, EmptyState, PreviewLink, SectionHeading } from '../../shared/ui';
import { RecurringCard } from '../recurring/RecurringCard';
import { Money, PrivacyButton } from '../../shared/finance-ui';
import { useLedger } from '../../app/LedgerProvider';
import type { Currency } from '../../domain/models';
import { aggregateAnalytics } from '../../domain/analytics';
import { monthRange } from '../../domain/history';
import { useAnalytics } from '../statistics/useAnalytics';
import { BudgetCard } from '../statistics/BudgetPanel';
import { displayRate } from '../../domain/money';
import { TransactionList } from '../bills/TransactionList';
import { compareLedgerTime } from '../../domain/transaction-assets';
import { monthRate } from '../../domain/monthly-rates';

export function HomePage() {
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const { snapshot, run, busy } = useLedger();
  const currency = snapshot.settings.defaultCurrency;
  const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
  const index = useAnalytics();
  const range = monthRange(monthKey);
  const summary = aggregateAnalytics(index, range.start, range.end);
  const recent = snapshot.transactions
    .filter((item) => !item.deletedAt)
    .sort((a, b) => compareLedgerTime(b, a))
    .slice(0, 5);
  const [error, setError] = useState('');
  function moveMonth(offset: number) {
    setMonth((current) => new Date(current.getFullYear(), current.getMonth() + offset, 1));
  }
  return (
    <div className="page-stack">
      <div className="overview-toolbar">
        <div className="month-switcher">
          <button className="icon-button" onClick={() => moveMonth(-1)} aria-label="上个月">
            <ChevronLeft size={18} />
          </button>
          <span aria-live="polite">
            {new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long' }).format(month)}
          </span>
          <button className="icon-button" onClick={() => moveMonth(1)} aria-label="下个月">
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="toolbar-actions">
          <label className="currency-label">
            <span className="sr-only">默认统计币种</span>
            <select
              value={currency}
              disabled={busy}
              onChange={async (event) => {
                const nextCurrency = event.currentTarget.value as Currency;
                setError('');
                try {
                  await run(
                    (repo) => repo.settings({ defaultCurrency: nextCurrency }),
                    '默认统计币种已保存',
                  );
                } catch (failure) {
                  setError((failure as Error).message);
                }
              }}
            >
              <option value="MYR">MYR</option>
              <option value="CNY">CNY</option>
            </select>
          </label>
          <PrivacyButton />
        </div>
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <Card className="summary-card" label="本月真实收支">
        <div className="section-heading">
          <h2>本月收支</h2>
          <span className="subtle-label">
            {currency} · {summary.missing.length ? '已折算部分' : '合并收支'}
          </span>
        </div>
        <div className="balance">
          <span>本月结余</span>
          <strong data-testid="monthly-surplus">
            <Money minor={summary.surplus} currency={currency} />
            <small>{currency}</small>
          </strong>
          <p>收入 − 净支出；内部资金转移本金不计收支。</p>
        </div>
        <div className="summary-grid">
          <div>
            <span>
              <i className="metric-icon income">
                <ArrowDownLeft size={15} />
              </i>
              本月收入
            </span>
            <strong data-testid="monthly-income">
              <Money minor={summary.income} currency={currency} />
            </strong>
          </div>
          <div>
            <span>
              <i className="metric-icon expense">
                <ArrowUpRight size={15} />
              </i>
              本月净支出
            </span>
            <strong data-testid="monthly-expense">
              <Money minor={summary.netExpense} currency={currency} />
            </strong>
          </div>
        </div>
        <div className="card-footnote">
          消费总额 <Money minor={summary.consumption} currency={currency} /> · 到账退款{' '}
          <Money minor={summary.refunds} currency={currency} />
        </div>
        <p className="card-footnote">
          MYR 与 CNY（人民币）合并计算。
          {monthRate(snapshot.monthlyRates ?? [], monthKey)
            ? `按 ${monthKey} 月度汇率：1 MYR = ${displayRate(monthRate(snapshot.monthlyRates ?? [], monthKey)!)} CNY。原币记录不变。`
            : '尚未设置该月汇率，跨币种合计可能不完整。'}
        </p>
        {summary.missing.length > 0 && (
          <p className="form-error" role="note">
            {summary.missing.length} 笔异币收支因尚未设置月度汇率未折算，上方不能视为完整合计。请到
            <a className="text-link" href={`#/settings/monthly-rates?month=${monthKey}`}>
              设置月度汇率
            </a>
            。
          </p>
        )}
        <details className="original-totals">
          <summary>查看本月原币收支</summary>
          {(['MYR', 'CNY'] as const).map((unit) => (
            <p key={unit}>
              {unit} · 收入{' '}
              <Money minor={summary.original[unit].income.toString()} currency={unit} /> · 消费{' '}
              <Money minor={summary.original[unit].consumption.toString()} currency={unit} /> · 退款{' '}
              <Money minor={summary.original[unit].refunds.toString()} currency={unit} />
            </p>
          ))}
        </details>
      </Card>
      <div className="home-secondary-grid">
        <BudgetCard key={monthKey} month={monthKey} compact />
        <RecurringCard />
      </div>
      <Card className="recent-card" label="最近真实交易">
        <SectionHeading title="最近账单">
          <PreviewLink href="#/bills">全部账单</PreviewLink>
        </SectionHeading>
        {recent.length ? (
          <TransactionList transactions={recent} />
        ) : (
          <EmptyState
            icon={ReceiptText}
            title="你的记录，会从这里开始"
            description="尚无交易。点击记账，开始保存真实收入、支出或资金转移。"
          >
            <a className="button button-primary" href="#/entry">
              开始记账
              <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          </EmptyState>
        )}
      </Card>
      <div className="gentle-note">
        <CalendarDays size={16} aria-hidden="true" />
        <span>收支按实际业务日期归月；余额基准及手动调整不计收入消费。</span>
      </div>
    </div>
  );
}
