import { useEffect, useMemo, useRef, useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import { currentMonth, monthRange, moveMonth } from '../../domain/history';
import { monthlyReport, categoryLabel } from '../../domain/analytics';
import { useAnalytics } from './useAnalytics';
import { Card, SectionHeading } from '../../shared/ui';
import { Money } from '../../shared/finance-ui';
import { CategoryChart, SummaryMetrics } from './Charts';
import { StatisticsBasisNote } from './StatisticsPreferences';
import { BudgetUsage } from './BudgetPanel';
import { RateMetric } from './RateMetric';
import { monthRate } from '../../domain/monthly-rates';
import { displayRate } from '../../domain/money';

export function ReportPanel({ requestedMonth }: { requestedMonth?: string }) {
  const { snapshot } = useLedger();
  const [month, setMonth] = useState(requestedMonth ?? moveMonth(currentMonth(), -1));
  const budget = snapshot.budgets?.find((item) => item.month === month && !item.deletedAt);
  const index = useAnalytics(),
    budgetIndex = useAnalytics(budget?.currency);
  const report = useMemo(
    () => monthlyReport(index, month, budget, budgetIndex, snapshot.invalidTransactionCount),
    [index, budgetIndex, month, budget, snapshot.invalidTransactionCount],
  );
  const hidden = snapshot.settings.hideAmounts;
  const [image, setImage] = useState<{
    url: string;
    blob: Blob;
    source: typeof report;
    hidden: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [shareMessage, setShareMessage] = useState('');
  const generation = useRef(0),
    currentUrl = useRef('');
  useEffect(() => {
    generation.current++;
    setImage(null);
    setError('');
    setShareMessage('');
    if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
    currentUrl.current = '';
    return () => {
      generation.current++;
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
    };
  }, [report, hidden]);
  const filename = `轻记-${month}-${index.currency}${hidden ? '-金额隐藏' : ''}.png`;
  const reportRate = monthRate(snapshot.monthlyRates ?? [], month);
  const basis = `${month} 月度固定汇率：1 MYR = ${reportRate ? displayRate(reportRate) : '未设置'} CNY；按各月独立保存的汇率折算。`;
  const range = monthRange(month);
  return (
    <div className="page-stack report-page">
      <label className="analytics-month-label">
        报告月份
        <input
          aria-label="报告月份"
          type="month"
          min="1900-01"
          max="9999-12"
          value={month}
          onChange={(event) => {
            if (
              /^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value) &&
              event.target.value >= '1900-01' &&
              event.target.value <= '9999-12'
            )
              setMonth(event.target.value);
          }}
        />
      </label>
      <Card label="月度消费报告">
        <SectionHeading
          title={`${month} 月度消费报告`}
          note={`按实时账本重算 · 记账 ${report.current.days} 天 · ${report.current.count} 笔交易`}
        />
        <SummaryMetrics summary={report.current}>
          <RateMetric start={range.start} end={range.end} />
        </SummaryMetrics>
        <StatisticsBasisNote
          missing={report.current.missing.length}
          estimated={report.current.estimated.length}
        />
        <div className="report-comparisons">
          {[
            ['收入', report.incomeChange],
            ['净支出', report.expenseChange],
          ].map(([label, raw]) => {
            const value = raw as typeof report.incomeChange;
            return (
              <div key={label as string}>
                <h3>{label as string}环比</h3>
                {value.delta === null ? (
                  <p>暂无可比数据</p>
                ) : hidden ? (
                  <p>••••</p>
                ) : (
                  <p>
                    {value.direction === 'increase'
                      ? '增加'
                      : value.direction === 'decrease'
                        ? '减少'
                        : '持平'}{' '}
                    <Money
                      minor={(BigInt(value.delta) < 0n
                        ? -BigInt(value.delta)
                        : BigInt(value.delta)
                      ).toString()}
                      currency={index.currency}
                    />
                    {value.percent ? ` · ${value.percent}` : ` · ${value.note}`}
                  </p>
                )}
              </div>
            );
          })}
        </div>
        <h3>消费总结</h3>
        <p className="report-summary" data-testid="report-summary">
          {hidden ? '金额与消费总结已隐藏。' : report.summary}
        </p>
        {budget?.totalBudget !== null && budget?.totalBudget !== undefined ? (
          <BudgetUsage
            title="本月总预算"
            limit={budget.totalBudget}
            used={report.budgetSummary.netExpense}
            currency={budget.currency}
            complete={!report.budgetSummary.missing.length && !snapshot.invalidTransactionCount}
          />
        ) : (
          <p className="field-help">本月尚未设置总预算。</p>
        )}
        {!!budget &&
          Object.entries(budget.categoryBudgets).map(([id, limit]) => (
            <BudgetUsage
              key={id}
              category={id}
              title={categoryLabel(id)}
              limit={limit}
              used={
                report.budgetSummary.categories.find((item) => item.id === id)?.netExpense ?? '0'
              }
              currency={budget.currency}
              complete={!report.budgetSummary.missing.length && !snapshot.invalidTransactionCount}
            />
          ))}
      </Card>
      <CategoryChart summary={report.current} start={range.start} end={range.end} />
      <Card label="月报图片导出">
        <SectionHeading title="保存月报图片" />
        <p className="field-help">
          完整 PNG 布局，含分类构成和预算表现；
          {hidden
            ? '当前金额隐藏，导出也将隐藏金额和比例。需要完整金额请先关闭隐藏金额。'
            : '图片包含当前可见金额，请留意分享范围。'}
        </p>
        <button
          className="button button-primary"
          disabled={busy}
          onClick={async () => {
            if (busy) return;
            const request = ++generation.current;
            setBusy(true);
            setError('');
            try {
              const { reportImage } = await import('./report-image');
              const blob = await reportImage(
                report,
                index.currency,
                hidden,
                document.documentElement.dataset.theme === 'dark',
                basis,
              );
              if (request !== generation.current) {
                setError('报告内容或隐私设置已变化，请重新生成 PNG。');
                return;
              }
              if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
              const url = URL.createObjectURL(blob);
              currentUrl.current = url;
              setImage({ url, blob, source: report, hidden });
            } catch (failure) {
              if (request === generation.current) setError((failure as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? '正在生成 PNG…' : hidden ? '生成 PNG（隐藏金额）' : '生成 PNG 图片'}
        </button>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {image && image.source === report && image.hidden === hidden && (
          <div className="report-image-result">
            <p role="status">PNG 已生成，可下载或打开图片后长按保存；尚未写入照片图库。</p>
            <div className="report-image-actions">
              <a className="button button-secondary" href={image.url} download={filename}>
                下载 PNG
              </a>
              <a
                className="button button-secondary"
                href={image.url}
                target="_blank"
                rel="noreferrer"
              >
                打开完整图片
              </a>
              <button
                className="button button-secondary"
                onClick={async () => {
                  const file = new File([image.blob], filename, { type: 'image/png' });
                  try {
                    if (!navigator.canShare?.({ files: [file] }) || !navigator.share) {
                      setShareMessage('此浏览器不支持文件分享，请下载 PNG 或打开完整图片保存。');
                      return;
                    }
                    await navigator.share({ files: [file], title: `${month} 月度消费报告` });
                    setShareMessage('系统分享操作已完成。');
                  } catch (failure) {
                    setShareMessage(
                      (failure as Error).name === 'AbortError'
                        ? '已取消分享，图片仍可下载。'
                        : '系统分享不可用，请下载或打开图片保存。',
                    );
                  }
                }}
              >
                系统分享
              </button>
            </div>
            {shareMessage && <p role="status">{shareMessage}</p>}
            <img
              className="report-image-preview"
              src={image.url}
              alt={`${month}月报 PNG 预览${hidden ? '，金额已隐藏' : ''}`}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
