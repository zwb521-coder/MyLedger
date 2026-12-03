import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal, ReceiptText } from 'lucide-react';
import { Card, EmptyState } from '../../shared/ui';
import { Money, PrivacyButton } from '../../shared/finance-ui';
import { useLedger } from '../../app/LedgerProvider';
import { useHistoryState } from './history-state';
import { useHistory, useDebounced } from './useHistory';
import { HistoryFilters } from './HistoryFilters';
import { CalendarView, DayGroup, HistoryRows } from './HistoryViews';
import { YearPicker, YearView } from '../statistics/YearView';
import {
  buildHistoryRows,
  currentMonth,
  dateLabel,
  emptyFilters,
  monthRange,
  moveMonth,
  queryHistory,
  yearRange,
} from '../../domain/history';
import type { HistorySort } from '../../domain/history';
import { transactionAssetBalances } from '../../domain/transaction-assets';
import { localToday } from '../../domain/accounts';
import { useAnalytics } from '../statistics/useAnalytics';
import { aggregateAnalytics } from '../../domain/analytics';
import { transactionsCsv } from '../../domain/csv';
import { FileDialog } from '../../shared/file-export';
import type { ExportFile } from '../../shared/file-export';

export function HistoryPage({ view = 'list' }: { view?: 'list' | 'calendar' }) {
  const { snapshot, run, busy } = useLedger();
  const [state, set] = useHistoryState(view);
  const yearly = view === 'calendar' && state.period === 'year';
  const year = state.month.slice(0, 4);
  const periodRange = yearly ? yearRange(year) : monthRange(state.month);
  const title = view === 'calendar' ? '日历' : '账单';
  const [panel, setPanel] = useState(false);
  const [limit, setLimit] = useState(50);
  const [error, setError] = useState('');
  const [exportFile, setExportFile] = useState<ExportFile | null>(null);
  const keyword = useDebounced(state.keyword);
  const { data, error: readError, retry } = useHistory(state.filters.start, state.filters.end);
  const rows = useMemo(
    () => (data ? buildHistoryRows(data.transactions, data.adjustments, snapshot.accounts) : []),
    [data, snapshot.accounts],
  );
  const { defaultCurrency: currency, assetRate } = snapshot.settings;
  const analysis = useAnalytics();
  const queried = useMemo(
    () => queryHistory(rows, state.filters, keyword, state.sort, currency, assetRate),
    [rows, state.filters, keyword, state.sort, currency, assetRate],
  );
  const calendarRows = useMemo(
    () => queried.rows.filter((row) => row.date.slice(0, 7) === state.month),
    [queried.rows, state.month],
  );
  const visibleRows =
    view === 'list'
      ? queried.rows
      : yearly
        ? queried.rows.filter((row) => row.date.slice(0, 4) === year)
        : calendarRows;
  const daily = useMemo(() => {
    const ids = new Set(visibleRows.flatMap((row) => (row.transaction ? [row.id] : [])));
    return new Map(
      [...new Set(visibleRows.map((row) => row.date))].map((date) => [
        date,
        aggregateAnalytics(analysis, date, date, ids),
      ]),
    );
  }, [visibleRows, analysis]);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of calendarRows) map.set(row.date, (map.get(row.date) ?? 0) + 1);
    return map;
  }, [calendarRows]);
  const assets = useMemo(
    () =>
      snapshot.invalidTransactionCount
        ? new Map()
        : transactionAssetBalances(
            snapshot.accounts,
            snapshot.entries,
            snapshot.transactions,
            assetRate,
          ),
    [
      snapshot.accounts,
      snapshot.entries,
      snapshot.transactions,
      assetRate,
      snapshot.invalidTransactionCount,
    ],
  );
  const selected =
    state.day || (localToday().startsWith(state.month) ? localToday() : `${state.month}-01`);
  const group = new Map<string, typeof visibleRows>();
  for (const row of queried.rows.slice(0, limit)) {
    const list = group.get(row.date) ?? [];
    list.push(row);
    group.set(row.date, list);
  }
  const active =
    state.filters.types.length +
    state.filters.accounts.length +
    state.filters.categories.length +
    (state.filters.currency ? 1 : 0) +
    (state.filters.minimum || state.filters.maximum ? 1 : 0) +
    (state.filters.start !== periodRange.start || state.filters.end !== periodRange.end ? 1 : 0);
  function selectMonth(month: string) {
    if (month < '1900-01' || month > '9999-12') return;
    set({ month, period: 'month', day: '', filters: { ...state.filters, ...monthRange(month) } });
    setLimit(50);
  }
  function selectYear(next: string) {
    if (!/^\d{4}$/.test(next) || next < '1900' || next > '9999') return;
    set({
      month: `${next}${state.month.slice(4)}`,
      day: '',
      filters: { ...state.filters, ...yearRange(next) },
    });
    setLimit(50);
  }
  function clear() {
    set({
      keyword: '',
      sort: 'newest',
      filters: { ...emptyFilters(state.month, currency), ...periodRange },
    });
    setLimit(50);
  }
  const amountSort = queried.effectiveSort === 'largest' || queried.effectiveSort === 'smallest';
  const selectedRows = calendarRows.filter((row) => row.date === selected);
  return (
    <div className="page-stack history-page">
      {view === 'calendar' && (
        <div className="history-period" role="group" aria-label="统计时间范围">
          {(['month', 'year'] as const).map((period) => (
            <button
              key={period}
              aria-pressed={state.period === period}
              onClick={() => {
                set({
                  period,
                  filters: {
                    ...state.filters,
                    ...(period === 'year' ? yearRange(year) : monthRange(state.month)),
                  },
                });
                setLimit(50);
              }}
            >
              {period === 'month' ? '月历' : '全年'}
            </button>
          ))}
        </div>
      )}
      <div className="history-toolbar">
        <div className="history-month">
          <button
            className="icon-button"
            aria-label={yearly ? '统计上一年' : `${title}上个月`}
            disabled={yearly ? year === '1900' : state.month === '1900-01'}
            onClick={() =>
              yearly
                ? selectYear(String(Number(year) - 1))
                : selectMonth(moveMonth(state.month, -1))
            }
          >
            <ChevronLeft size={18} />
          </button>
          {yearly ? (
            <YearPicker year={year} onChange={selectYear} />
          ) : (
            <label>
              <span className="sr-only">{title}月份</span>
              <input
                type="month"
                min="1900-01"
                max="9999-12"
                value={state.month}
                onChange={(event) => {
                  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value))
                    selectMonth(event.target.value);
                }}
              />
            </label>
          )}
          <button
            className="icon-button"
            aria-label={yearly ? '统计下一年' : `${title}下个月`}
            disabled={yearly ? year === '9999' : state.month === '9999-12'}
            onClick={() =>
              yearly ? selectYear(String(Number(year) + 1)) : selectMonth(moveMonth(state.month, 1))
            }
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <button
          className="text-link"
          onClick={() =>
            yearly ? selectYear(currentMonth().slice(0, 4)) : selectMonth(currentMonth())
          }
        >
          {yearly ? '回到今年' : '回到本月'}
        </button>
        <PrivacyButton />
      </div>
      <Card className="history-query-card">
        <div className="history-controls">
          <label className="search-field">
            <Search size={18} />
            <input
              type="search"
              aria-label="搜索账单"
              placeholder="备注、分类、账户或类型"
              value={state.keyword}
              onChange={(event) => {
                set({ keyword: event.target.value });
                setLimit(50);
              }}
            />
          </label>
          <button
            className="icon-button"
            aria-label={`筛选账单${active ? `（${active}项）` : ''}`}
            aria-pressed={panel}
            onClick={() => setPanel(true)}
          >
            <SlidersHorizontal size={20} />
          </button>
        </div>
        <div className="history-view-controls">
          <label>
            <span className="sr-only">{title}显示币种</span>
            <select
              aria-label={`${title}显示币种`}
              value={currency}
              disabled={busy}
              onChange={async (event) => {
                const value = event.target.value as typeof currency;
                try {
                  await run(
                    (repo) => repo.settings({ defaultCurrency: value }),
                    `${title}显示币种已保存`,
                  );
                } catch (failure) {
                  setError((failure as Error).message);
                }
              }}
            >
              <option>MYR</option>
              <option>CNY</option>
            </select>
          </label>
          {!yearly && (
            <label>
              <span className="sr-only">交易排序</span>
              <select
                aria-label="交易排序"
                value={state.sort}
                onChange={(event) => {
                  set({ sort: event.target.value as HistorySort });
                  setLimit(50);
                }}
              >
                <option value="newest">日期从新到旧</option>
                <option value="oldest">日期从旧到新</option>
                <option value="largest" disabled={!queried.sortReady}>
                  金额从大到小
                </option>
                <option value="smallest" disabled={!queried.sortReady}>
                  金额从小到大
                </option>
              </select>
            </label>
          )}
          <details className="history-explanation">
            <summary>金额口径</summary>
            <p>
              金额筛选按所选原币；金额排序按主金额，以当前已确认参考汇率统一估算为 {currency}。
              {!queried.sortReady ? '缺少估值汇率，暂不可跨币种金额排序。' : ''}
            </p>
          </details>
        </div>
        <div className="history-filter-state">
          <span>
            {state.filters.start.replaceAll('-', '/')} –{' '}
            {state.filters.end
              .slice(state.filters.start.slice(0, 4) === state.filters.end.slice(0, 4) ? 5 : 0)
              .replaceAll('-', '/')}
            {active ? ` · ${active} 项筛选` : ''}
          </span>
          <button className="text-link" onClick={clear}>
            清除全部
          </button>
        </div>
        {!yearly && !queried.sortReady && (
          <p className="field-help">缺少估值汇率，金额排序暂不可用。</p>
        )}
      </Card>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {readError ? (
        <Card>
          <p role="alert" className="form-error">
            {readError}
          </p>
          <button className="button button-secondary" onClick={retry}>
            重试读取账单
          </button>
        </Card>
      ) : !data ? (
        <Card>
          <p role="status">正在读取账单…</p>
        </Card>
      ) : (
        <>
          {!!data.invalid && (
            <p role="alert" className="form-error">
              范围内有 {data.invalid} 笔旧记录不完整，已保留原数据，汇总可能不完整。
            </p>
          )}
          <Card>
            <div className="section-heading">
              <h2>
                {view === 'calendar' ? (yearly ? `${year}年 · 全年账单` : '月历') : '历史账单'}
              </h2>
              <span className="subtle-label" data-testid="history-count">
                匹配 {visibleRows.length} 笔
              </span>
            </div>
            {yearly ? (
              <YearView
                year={year}
                rows={visibleRows}
                onMonth={selectMonth}
                filtered={!!active || !!keyword}
              />
            ) : view === 'calendar' ? (
              <>
                <CalendarView
                  month={state.month}
                  selected={selected}
                  daily={daily}
                  counts={counts}
                  onSelect={(day) => {
                    set({ day });
                    setLimit(50);
                  }}
                />
                <p className="field-help">日历显示当前月与筛选范围的交集。</p>
                <div className="history-day-heading">
                  <h2>{dateLabel(selected)}</h2>
                  {selected <= localToday() ? (
                    <a
                      className="button button-secondary"
                      href={`#/entry?date=${selected}&from=calendar`}
                    >
                      补记这一天
                    </a>
                  ) : (
                    <span className="field-help">未来日期暂不可记账</span>
                  )}
                </div>
                <p className="field-help" data-testid="calendar-day-total">
                  当天净支出{' '}
                  <Money minor={daily.get(selected)?.netExpense ?? '0'} currency={currency} />
                  {daily.get(selected)?.missing.length ? '（部分）' : ''} · {selectedRows.length} 笔
                </p>
                <HistoryRows rows={selectedRows.slice(0, limit)} assets={assets} calendar />
                {selectedRows.length === 0 && (
                  <p className="history-empty-day">这一天还没有符合条件的账单。</p>
                )}
                {selectedRows.length > limit && (
                  <button
                    className="button button-secondary"
                    onClick={() => setLimit((value) => value + 50)}
                  >
                    显示更多交易
                  </button>
                )}
              </>
            ) : queried.rows.length ? (
              <>
                <p className="asset-reconstruction-note">
                  交易后资产按当前有效基准及估值重建，包含隐藏/归档；不是当时汇率快照。
                </p>
                {amountSort ? (
                  <HistoryRows rows={queried.rows.slice(0, limit)} assets={assets} />
                ) : (
                  [...group].map(([date, records]) => (
                    <DayGroup
                      key={date}
                      date={date}
                      rows={records}
                      assets={assets}
                      netExpense={daily.get(date)?.netExpense ?? '0'}
                      missing={!!daily.get(date)?.missing.length}
                    />
                  ))
                )}
                {queried.rows.length > limit && (
                  <button
                    className="button button-secondary"
                    onClick={() => setLimit((value) => value + 50)}
                  >
                    显示更多交易
                  </button>
                )}
              </>
            ) : (
              <EmptyState
                icon={ReceiptText}
                title={active || keyword ? '没有找到符合条件的账单' : '这个月还没有账单'}
                description="保留真实记录，从一笔开始。"
              >
                <button className="button button-secondary" onClick={clear}>
                  清除搜索条件
                </button>
                <a
                  className="button button-primary"
                  href={`#/entry?date=${state.month === currentMonth() ? localToday() : `${state.month}-01`}`}
                >
                  记一笔
                </a>
              </EmptyState>
            )}
          </Card>
        </>
      )}
      {view === 'list' && (
        <button
          className="button button-secondary"
          disabled={busy || !data || !!readError || !!data.invalid}
          onClick={() =>
            setExportFile({
              filename: `ledger-filtered-${localToday()}.csv`,
              content: transactionsCsv(
                data!.transactions,
                snapshot.accounts,
                new Set(queried.rows.filter((row) => row.transaction).map((row) => row.id)),
              ),
              type: 'text/csv;charset=utf-8',
            })
          }
        >
          导出当前筛选 CSV
        </button>
      )}
      {exportFile && <FileDialog file={exportFile} onClose={() => setExportFile(null)} />}
      {panel && (
        <HistoryFilters
          applied={state.filters}
          onApply={(filters) => {
            const first = filters.start.slice(0, 7),
              last = filters.end.slice(0, 7);
            const month = state.month < first || state.month > last ? last : state.month;
            set({ filters, month, day: filters.start === filters.end ? filters.start : '' });
            setLimit(50);
            setPanel(false);
          }}
          onClose={() => setPanel(false)}
        />
      )}
    </div>
  );
}
