import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLedger } from '../../app/LedgerProvider';
import { localToday } from '../../domain/accounts';
import {
  aggregateAnalytics,
  analyticsSeries,
  shiftDate,
  statisticsRange,
} from '../../domain/analytics';
import type { StatisticsPeriod } from '../../domain/analytics';
import { monthRange, moveMonth } from '../../domain/history';
import { isDateKey } from '../../domain/stored-transactions';
import { Card, SectionHeading } from '../../shared/ui';
import { useAnalytics } from './useAnalytics';
import { CategoryChart, SummaryMetrics, TrendChart } from './Charts';
import { StatisticsBasisNote } from './StatisticsPreferences';
import { YearPicker } from './YearView';
import { RateMetric } from './RateMetric';

export function AnalysisPage() {
  const params = new URLSearchParams(window.location.hash.split('?')[1] ?? '');
  const [period, setPeriod] = useState<StatisticsPeriod>(
    ['week', 'month', 'year'].includes(params.get('period') ?? '')
      ? (params.get('period') as StatisticsPeriod)
      : 'month',
  );
  const [date, setDate] = useState(
    isDateKey(params.get('date') ?? '') ? params.get('date')! : localToday(),
  );
  const { snapshot } = useLedger();
  const index = useAnalytics();
  const range = statisticsRange(period, date);
  const summary = useMemo(
    () => aggregateAnalytics(index, range.start, range.end),
    [index, range.start, range.end],
  );
  const series = useMemo(
    () => analyticsSeries(index, range.start, range.end, period === 'year'),
    [index, range.start, range.end, period],
  );
  function select(nextPeriod: StatisticsPeriod, nextDate: string) {
    if (!isDateKey(nextDate) || nextDate < '1900-01-01' || nextDate > '9999-12-31') return;
    setPeriod(nextPeriod);
    setDate(nextDate);
    window.location.hash = `/statistics?tab=analysis&period=${nextPeriod}&date=${nextDate}`;
  }
  function move(amount: number) {
    const next =
      period === 'week'
        ? shiftDate(date, amount * 7)
        : period === 'year'
          ? `${Number(date.slice(0, 4)) + amount}-01-01`
          : `${moveMonth(date.slice(0, 7), amount)}-01`;
    select(period, next);
  }
  return (
    <div className="page-stack" data-testid="analytics-ready">
      <div className="analysis-range">
        <div className="history-period" role="group" aria-label="统计周期">
          {(['week', 'month', 'year'] as const).map((value) => (
            <button key={value} aria-pressed={period === value} onClick={() => select(value, date)}>
              {value === 'week' ? '周' : value === 'month' ? '月' : '年'}
            </button>
          ))}
        </div>
        <div className="analysis-date-controls">
          <button className="icon-button" aria-label="统计上一期" onClick={() => move(-1)}>
            <ChevronLeft size={18} />
          </button>
          {period === 'year' ? (
            <YearPicker
              year={date.slice(0, 4)}
              onChange={(year) => select(period, `${year}-01-01`)}
            />
          ) : period === 'month' ? (
            <input
              aria-label="统计月份"
              type="month"
              min="1900-01"
              max="9999-12"
              value={date.slice(0, 7)}
              onChange={(event) => {
                try {
                  monthRange(event.target.value);
                  select(period, `${event.target.value}-01`);
                } catch {
                  /* incomplete input */
                }
              }}
            />
          ) : (
            <input
              aria-label="统计周日期"
              type="date"
              min="1900-01-01"
              max="9999-12-31"
              value={date}
              onChange={(event) => select(period, event.target.value)}
            />
          )}
          <button className="icon-button" aria-label="统计下一期" onClick={() => move(1)}>
            <ChevronRight size={18} />
          </button>
          <button className="text-link" onClick={() => select(period, localToday())}>
            回到当前
          </button>
        </div>
      </div>
      <Card label="真实统计概览">
        <SectionHeading
          title={`${range.start} — ${range.end}`}
          note={
            snapshot.invalidTransactionCount || summary.missing.length
              ? '数据不完整，以下为已折算部分'
              : `按已记录的 ${summary.count} 笔交易统计`
          }
        />
        <SummaryMetrics summary={summary}>
          <RateMetric start={range.start} end={range.end} />
        </SummaryMetrics>
        <StatisticsBasisNote
          missing={summary.missing.length}
          estimated={summary.estimated.length}
        />
      </Card>
      <div className="analytics-chart-grid">
        <CategoryChart summary={summary} start={range.start} end={range.end} />
        <TrendChart series={series} monthly={period === 'year'} />
      </div>
    </div>
  );
}
