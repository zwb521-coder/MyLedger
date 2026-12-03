import { useLocationHash } from '../../app/navigation';
import { isDateKey } from '../../domain/stored-transactions';
import { HistoryPage } from '../bills/HistoryPage';
import { AnalysisPage } from './AnalysisPage';
import { BudgetPanel } from './BudgetPanel';
import { ReportPanel } from './ReportPanel';
import { StatisticsPreferences, StatisticsBasisNote } from './StatisticsPreferences';

export function StatisticsPage() {
  const hash = useLocationHash();
  const params = new URLSearchParams(hash.split('?')[1] ?? '');
  const tab = ['calendar', 'budget', 'report'].includes(params.get('tab') ?? '')
    ? params.get('tab')!
    : 'analysis';
  const rawMonth = params.get('month');
  const requestedMonth =
    rawMonth &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth) &&
    isDateKey(`${rawMonth}-01`) &&
    rawMonth >= '1900-01' &&
    rawMonth <= '9999-12'
      ? rawMonth
      : undefined;
  return (
    <div className="page-stack">
      <div className="statistics-tabs" role="tablist" aria-label="统计功能">
        {[
          ['analysis', '收支分析'],
          ['calendar', '日历'],
          ['report', '月报'],
          ['budget', '预算'],
        ].map(([id, label]) => (
          <a key={id} role="tab" aria-selected={tab === id} href={`#/statistics?tab=${id}`}>
            {label}
          </a>
        ))}
      </div>
      {tab !== 'calendar' && <StatisticsPreferences />}
      {tab === 'analysis' && <AnalysisPage />}
      {tab === 'calendar' && (
        <>
          <HistoryPage view="calendar" />
          <StatisticsBasisNote />
        </>
      )}
      {tab === 'budget' && <BudgetPanel key={requestedMonth} requestedMonth={requestedMonth} />}
      {tab === 'report' && <ReportPanel key={requestedMonth} requestedMonth={requestedMonth} />}
    </div>
  );
}
