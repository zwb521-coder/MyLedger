import { useEffect, useMemo, useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import { yearRange } from '../../domain/history';
import { aggregateAnalytics, analyticsSeries } from '../../domain/analytics';
import type { HistoryRow } from '../../domain/history';
import { Money } from '../../shared/finance-ui';
import { useAnalytics } from './useAnalytics';

export function YearPicker({ year, onChange }: { year: string; onChange: (year: string) => void }) {
  const [value, setValue] = useState(year);
  useEffect(() => setValue(year), [year]);
  return (
    <label>
      <span className="sr-only">统计年份</span>
      <input
        aria-label="统计年份"
        className="history-year-input"
        inputMode="numeric"
        type="text"
        maxLength={4}
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          setValue(next);
          if (/^\d{4}$/.test(next) && next >= '1900' && next <= '9999') onChange(next);
        }}
        onBlur={() => setValue(year)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </label>
  );
}

export function YearView({
  year,
  rows,
  onMonth,
  filtered,
}: {
  year: string;
  rows: HistoryRow[];
  onMonth: (month: string) => void;
  filtered: boolean;
}) {
  const { snapshot } = useLedger();
  const { defaultCurrency: currency } = snapshot.settings;
  const index = useAnalytics();
  const { months, total } = useMemo(() => {
    const ids = new Set(rows.flatMap((row) => (row.transaction ? [row.id] : []))),
      range = yearRange(year);
    const series = analyticsSeries(index, range.start, range.end, true, ids);
    return {
      months: series.map((item) => ({
        ...item.summary,
        month: item.key,
        count: rows.filter((row) => row.date.startsWith(item.key)).length,
      })),
      total: aggregateAnalytics(index, range.start, range.end, ids),
    };
  }, [rows, year, index]);
  return (
    <>
      <p className="field-help">
        {currency} · 点击月份查看日历；全年合计按各月折算金额相加。
        {filtered ? '当前为筛选结果。' : ''}
      </p>
      <table className="year-table">
        <caption className="sr-only">
          {year}年每月收支，{currency}
        </caption>
        <thead>
          <tr>
            <th scope="col">月份</th>
            <th scope="col">收入</th>
            <th scope="col">净支出</th>
            <th scope="col">结余</th>
          </tr>
        </thead>
        <tbody>
          {months.map((month, index) => (
            <tr key={month.month} data-testid={`year-month-${month.month}`}>
              <th scope="row">
                <button
                  className="text-link"
                  aria-label={`查看${year}年${index + 1}月明细`}
                  onClick={() => onMonth(month.month)}
                >
                  {index + 1}月
                </button>
                <small>
                  {month.count} 笔{month.missing.length ? ' · 部分' : ''}
                </small>
              </th>
              <td>
                <Money minor={month.income} currency={currency} />
              </td>
              <td>
                <Money minor={month.netExpense} currency={currency} />
              </td>
              <td>
                <Money minor={month.surplus} currency={currency} />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">
              {filtered ? '筛选合计' : '全年合计'}
              {total.missing.length ? '（部分）' : ''}
            </th>
            <td data-testid="year-total-income">
              <Money minor={total.income} currency={currency} />
            </td>
            <td data-testid="year-total-expense">
              <Money minor={total.netExpense} currency={currency} />
            </td>
            <td data-testid="year-total-surplus">
              <Money minor={total.surplus} currency={currency} />
            </td>
          </tr>
        </tfoot>
      </table>
      <p className="field-help">
        MYR/CNY
        按各月已保存汇率分别折算后相加；本金转移、初始余额和调整不计收支，手续费计一次，退款抵扣到账月。
      </p>
      {!!total.missing.length && (
        <p className="form-error" role="note">
          {total.missing.length} 笔异币收支缺少月度汇率，当前仅为已折算部分。
          <a className="text-link" href="#/settings/monthly-rates">
            设置月度汇率
          </a>
        </p>
      )}
    </>
  );
}
