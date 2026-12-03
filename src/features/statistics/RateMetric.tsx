import { useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import { Modal } from '../../shared/finance-ui';
import { monthRate } from '../../domain/monthly-rates';
import { moveMonth } from '../../domain/history';
import { displayRate } from '../../domain/money';

export function RateMetric({ start, end }: { start: string; end: string }) {
  const { snapshot } = useLedger();
  const [open, setOpen] = useState(false);
  const rates = snapshot.monthlyRates ?? [];
  const first = start.slice(0, 7),
    last = end.slice(0, 7);
  const months: string[] = [];
  for (let month = first; month <= last;) {
    months.push(month);
    if (month === '9999-12') break;
    month = moveMonth(month, 1);
  }
  const single = first === last;
  const rate = single ? monthRate(rates, first) : null;
  return (
    <div className="monthly-rate-metric">
      <span>{single ? '本月汇率' : '汇率口径'}</span>
      {single ? (
        <>
          <strong data-testid="month-rate-value">{rate ? displayRate(rate) : '未设置'}</strong>
          {rate ? (
            <small>CNY / MYR</small>
          ) : (
            <a className="text-link" href={`#/settings/monthly-rates?month=${first}`}>
              设置汇率
            </a>
          )}
        </>
      ) : (
        <button className="text-link" onClick={() => setOpen(true)}>
          按各月汇率
        </button>
      )}
      {open && (
        <Modal title="各月汇率" onClose={() => setOpen(false)}>
          <p className="field-help">各月先折算，再相加；没有统一年汇率。</p>
          <ul className="monthly-rate-detail-list">
            {months.map((month) => (
              <li key={month}>
                <span>{month}</span>
                <span>
                  {monthRate(rates, month)
                    ? `1 MYR = ${displayRate(monthRate(rates, month)!)} CNY`
                    : '未设置'}
                </span>
              </li>
            ))}
          </ul>
          <a className="button button-secondary" href="#/settings/monthly-rates">
            管理月度汇率
          </a>
        </Modal>
      )}
    </div>
  );
}
