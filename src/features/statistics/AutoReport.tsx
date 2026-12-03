import { useEffect, useRef, useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import { currentMonth, moveMonth } from '../../domain/history';
import { monthlyReport, statisticsIndex } from '../../domain/analytics';

export function AutoReport() {
  const { snapshot, run } = useLedger();
  const month = moveMonth(currentMonth(), -1);
  const attempted = useRef('');
  const [error, setError] = useState('');
  const exists = snapshot.reports?.some((item) => item.month === month && !item.deletedAt);
  async function generate() {
    attempted.current = month;
    setError('');
    try {
      const budget = snapshot.budgets?.find((item) => item.month === month && !item.deletedAt);
      const index = statisticsIndex(
        snapshot.transactions,
        snapshot.settings.defaultCurrency,
        snapshot.settings,
        snapshot.monthlyRates ?? [],
      );
      const budgetIndex = budget
        ? statisticsIndex(
            snapshot.transactions,
            budget.currency,
            snapshot.settings,
            snapshot.monthlyRates ?? [],
          )
        : index;
      const report = monthlyReport(
        index,
        month,
        budget,
        budgetIndex,
        snapshot.invalidTransactionCount,
      );
      await run((repo) => repo.ensureReport(report.month), '上月报告已就绪，按实时账本计算');
    } catch (failure) {
      setError((failure as Error).message);
    }
  }
  useEffect(() => {
    if (!exists && attempted.current !== month) void generate();
  }, [exists, month]);
  if (error)
    return (
      <p className="form-error" role="alert">
        月报准备失败：{error}
        <button className="text-link" onClick={() => void generate()}>
          重试生成月报
        </button>
      </p>
    );
  return null;
}
