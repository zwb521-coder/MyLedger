import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useLedger } from '../../app/LedgerProvider';
import { currentMonth } from '../../domain/history';
import { displayRate, normalizeRate } from '../../domain/money';
import { validRateMonth } from '../../domain/monthly-rates';
import type { MonthlyRate } from '../../domain/models';
import { Card, SectionHeading } from '../../shared/ui';
import { DateTime, Modal } from '../../shared/finance-ui';

export function MonthlyRatesPage() {
  const { snapshot } = useLedger();
  const requested = new URLSearchParams(location.hash.split('?')[1] ?? '').get('month') ?? '';
  const [selected, setSelected] = useState(validRateMonth(requested) ? requested : currentMonth());
  const [editing, setEditing] = useState<{ month: string; record?: MonthlyRate } | null>(null);
  const rates = snapshot.monthlyRates ?? [];
  const months = [
    ...new Set([
      selected,
      ...rates.map((r) => r.month),
      ...snapshot.transactions.filter((t) => !t.deletedAt).map((t) => t.businessDate.slice(0, 7)),
    ]),
  ]
    .filter(validRateMonth)
    .sort()
    .reverse();
  return (
    <div className="page-stack">
      <a className="text-link" href="#/settings">
        返回设置
      </a>
      <SectionHeading
        title="月度汇率"
        note="每月独立保存，修改只影响指定月份及包含该月的年度合计。"
      />
      <Card label="月度汇率管理">
        <label className="analytics-month-label">
          选择月份
          <input
            type="month"
            aria-label="汇率月份"
            min="1900-01"
            max="9999-12"
            value={selected}
            onChange={(e) => {
              if (validRateMonth(e.target.value)) setSelected(e.target.value);
            }}
          />
        </label>
        <ul className="monthly-rate-list">
          {months.map((month) => {
            const record = rates.find((r) => r.month === month && !r.deletedAt);
            return (
              <li key={month}>
                <button
                  className="monthly-rate-row"
                  aria-label={`${record ? '修改' : '设置'}${month}汇率`}
                  onClick={() => setEditing({ month, record })}
                >
                  <span>
                    <strong>{month}</strong>
                    <span className="monthly-rate-quote">
                      {record ? `1 MYR = ${displayRate(record.rate)} CNY` : '尚未设置'}
                    </span>
                    <small>
                      {record
                        ? record.source === 'initial'
                          ? '由升级时参考汇率初始化，可手动调整'
                          : record.source === 'carried'
                            ? '沿用上月，已独立保存'
                            : record.source === 'exchange'
                              ? '来自本月最新换汇，可手动调整'
                              : '手动设置'
                        : '跨币种统计暂不完整'}
                    </small>
                  </span>
                  <span className="monthly-rate-action">
                    {record ? '修改' : '设置'}
                    <ChevronRight size={16} aria-hidden="true" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </Card>
      <p className="field-help">
        新月份独立沿用上月汇率。本月最新换汇自动更新本月汇率，补录历史或更早的换汇不覆盖。当前总资产仍使用账户页的估值汇率。
      </p>
      {editing && (
        <RateEditor
          key={editing.month}
          month={editing.month}
          record={editing.record}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function RateEditor({
  month,
  record,
  onClose,
}: {
  month: string;
  record?: MonthlyRate;
  onClose: () => void;
}) {
  const { run, busy } = useLedger();
  const [value, setValue] = useState(record?.rate ?? '');
  const [error, setError] = useState('');
  let reverse = '';
  try {
    reverse = (1 / Number(normalizeRate(value))).toFixed(4);
  } catch {
    /* incomplete input */
  }
  return (
    <Modal title="修改月度汇率" onClose={onClose} busy={busy}>
      <form
        className="finance-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setError('');
          try {
            await run(
              (repo) => repo.saveMonthlyRate(month, value, record?.version ?? 0),
              `${month} 月度汇率已保存`,
            );
            onClose();
          } catch (failure) {
            setError((failure as Error).message);
          }
        }}
      >
        <h3>{month}</h3>
        <label className="field-label" htmlFor="monthly-rate-value">
          1 MYR 等于多少 CNY
        </label>
        <input
          id="monthly-rate-value"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          disabled={busy}
          required
          onChange={(e) => setValue(e.target.value)}
          placeholder="请输入汇率"
        />
        {reverse && <p className="field-help">1 CNY ≈ {reverse} MYR</p>}
        <p className="field-help">
          保存后，{month} 的跨币种收支、预算和月报重新计算，其他月份汇率保持不变。
        </p>
        {record && (
          <p className="field-help">
            上次修改：
            <DateTime value={record.updatedAt} />
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="button button-primary" disabled={busy}>
          保存本月汇率
        </button>
      </form>
    </Modal>
  );
}
