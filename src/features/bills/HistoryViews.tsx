import { useLedger } from '../../app/LedgerProvider';
import { Money } from '../../shared/finance-ui';
import { calendarDays, compactMinor, dateLabel } from '../../domain/history';
import type { HistoryRow } from '../../domain/history';
import type { TransactionAssets } from '../../domain/transaction-assets';
import { TransactionList } from './TransactionList';
import { localToday } from '../../domain/accounts';
import type { AnalyticsSummary } from '../../domain/analytics';

export function HistoryRows({
  rows,
  assets,
  calendar = false,
}: {
  rows: HistoryRow[];
  assets: Map<string, TransactionAssets>;
  calendar?: boolean;
}) {
  const { snapshot } = useLedger();
  return (
    <>
      {rows.map((row) =>
        row.transaction ? (
          <TransactionList
            key={row.id}
            transactions={[row.transaction]}
            assetBalances={assets}
            calendar={calendar}
          />
        ) : (
          <ul className="transaction-list history-adjustment" key={row.id}>
            <li>
              <a href={`#/bills/adjustment/${row.id}${calendar ? '?from=calendar' : ''}`}>
                <span className="transaction-icon">±</span>
                <div className="transaction-list-text">
                  <h3>余额调整</h3>
                  <p>
                    {snapshot.accounts.find((item) => item.id === row.adjustment!.accountId)
                      ?.name ?? '保留账户'}{' '}
                    · {row.date}
                  </p>
                  {row.adjustment!.note && <p>{row.adjustment!.note}</p>}
                </div>
                <div className="transaction-list-amount">
                  <Money minor={row.adjustment!.amountMinor} currency={row.currency} signed />
                </div>
              </a>
            </li>
          </ul>
        ),
      )}
    </>
  );
}
export function DayGroup({
  date,
  rows,
  assets,
  netExpense,
  missing,
}: {
  date: string;
  rows: HistoryRow[];
  assets: Map<string, TransactionAssets>;
  netExpense: string;
  missing: boolean;
}) {
  const { snapshot } = useLedger();
  return (
    <section className="history-day" aria-label={dateLabel(date)}>
      <div className="history-day-heading">
        <h2>{dateLabel(date)}</h2>
        <span>
          净支出 <Money minor={netExpense} currency={snapshot.settings.defaultCurrency} />
          {missing ? '（部分）' : ''}
        </span>
      </div>
      <HistoryRows rows={rows} assets={assets} />
    </section>
  );
}
export function CalendarView({
  month,
  selected,
  onSelect,
  daily,
  counts,
}: {
  month: string;
  selected: string;
  onSelect: (date: string) => void;
  daily: Map<string, AnalyticsSummary>;
  counts: Map<string, number>;
}) {
  const { snapshot } = useLedger();
  const hidden = snapshot.settings.hideAmounts,
    currency = snapshot.settings.defaultCurrency;
  return (
    <div className="calendar" aria-label={`${month}月历`}>
      <div className="calendar-week" aria-hidden="true">
        {['一', '二', '三', '四', '五', '六', '日'].map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>
      <div className="calendar-grid">
        {calendarDays(month).map((date, index) => {
          if (!date) return <span key={`empty-${index}`} />;
          const summary = daily.get(date),
            count = counts.get(date) ?? 0;
          const display = hidden
            ? '••••'
            : summary
              ? `${currency === 'MYR' ? 'RM' : '¥'}${compactMinor(summary.netExpense)}`
              : '';
          return (
            <button
              key={date}
              type="button"
              className={`calendar-day ${date === selected ? 'selected' : ''} ${date === localToday() ? 'today' : ''}`}
              aria-label={`${date}，${count}笔账单${summary ? (hidden ? '，金额已隐藏' : `，净支出${currency}${summary.netExpense.startsWith('-') ? '负' : ''}${compactMinor(summary.netExpense)}`) : ''}`}
              aria-pressed={date === selected}
              onClick={() => onSelect(date)}
            >
              <span>{Number(date.slice(-2))}</span>
              <small>
                {count ? display : ''}
                {summary?.missing.length ? '*' : ''}
              </small>
              {count > 0 && <i aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <p className="field-help">
        每日净支出 · {currency} · * 表示未完整折算；同月换算尾差按日期分配。
      </p>
    </div>
  );
}
