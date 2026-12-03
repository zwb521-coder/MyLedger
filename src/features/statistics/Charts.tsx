import { useState } from 'react';
import type { ReactNode } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import { Card, SectionHeading } from '../../shared/ui';
import { Money } from '../../shared/finance-ui';
import { categoryLabel, historyLink } from '../../domain/analytics';
import type { AnalyticsSummary, analyticsSeries } from '../../domain/analytics';
import { compactMinor } from '../../domain/history';

export const chartColors = [
  '#2487ef',
  '#2ba68b',
  '#d59128',
  '#9c73d6',
  '#e27575',
  '#51a3b0',
  '#d786b3',
  '#7d9c41',
];
export function SummaryMetrics({
  summary,
  children,
}: {
  summary: AnalyticsSummary;
  children?: ReactNode;
}) {
  const { snapshot } = useLedger();
  const currency = snapshot.settings.defaultCurrency;
  return (
    <div className="analytics-metrics">
      {[
        ['总收入', summary.income, 'analytics-income'],
        ['消费总额', summary.consumption, 'analytics-consumption'],
        ['退款金额', summary.refunds, 'analytics-refunds'],
        ['净支出', summary.netExpense, 'analytics-expense'],
        ['结余', summary.surplus, 'analytics-surplus'],
      ].map(([label, value, id]) => (
        <div key={id}>
          <span>{label}</span>
          <strong data-testid={id}>
            <Money minor={value} currency={currency} />
          </strong>
        </div>
      ))}
      {children}
    </div>
  );
}
export function CategoryChart({
  summary,
  start,
  end,
}: {
  summary: AnalyticsSummary;
  start: string;
  end: string;
}) {
  const { snapshot } = useLedger();
  const hidden = snapshot.settings.hideAmounts,
    currency = snapshot.settings.defaultCurrency;
  let offset = 0;
  return (
    <Card label="消费分类统计">
      <SectionHeading title="消费分类" />
      <p className="field-help">
        环形图按正向消费总额分配，退款单列；净支出 = 消费 − 退款。点分类查看真实账单。
      </p>
      {hidden ? (
        <p className="chart-empty">金额和图表已隐藏</p>
      ) : BigInt(summary.consumption) > 0n ? (
        <svg
          className="donut-chart"
          viewBox="0 0 220 220"
          role="img"
          aria-label="消费总额分类环形图"
        >
          <circle
            cx="110"
            cy="110"
            r="76"
            fill="none"
            stroke="var(--color-surface-secondary)"
            strokeWidth="26"
          />
          {summary.categories.map((item, index) => {
            if (!item.share) return null;
            const previous = offset;
            offset += item.share / 100;
            return (
              <a
                key={item.id}
                href={historyLink(start, end, item.id)}
                aria-label={`${categoryLabel(item.id)}，占消费${(item.share / 100).toFixed(2)}%`}
              >
                <circle
                  cx="110"
                  cy="110"
                  r="76"
                  pathLength="100"
                  fill="none"
                  stroke={chartColors[index % chartColors.length]}
                  strokeWidth="26"
                  strokeDasharray={`${item.share / 100} ${100 - item.share / 100}`}
                  strokeDashoffset={-previous}
                  transform="rotate(-90 110 110)"
                />
              </a>
            );
          })}
          <text x="110" y="104" textAnchor="middle" className="chart-caption">
            消费总额
          </text>
          <text x="110" y="127" textAnchor="middle" className="chart-center-value">
            {currency === 'MYR' ? 'RM' : '¥'}
            {compactMinor(summary.consumption)}
          </text>
        </svg>
      ) : (
        <p className="chart-empty">本期没有可绘制的正向消费，退款仍在下方单列。</p>
      )}
      {summary.categories.length ? (
        <div className="category-ranking">
          {summary.categories.map((category, index) => (
            <a
              className="category-stat-row"
              key={category.id}
              href={historyLink(start, end, category.id)}
            >
              <div>
                <i style={{ background: chartColors[index % chartColors.length] }} />
                <strong>{categoryLabel(category.id)}</strong>
                <span>{hidden ? '••••' : `${(category.share / 100).toFixed(2)}%`}</span>
              </div>
              <p>
                消费 <Money minor={category.consumption} currency={currency} /> · 退款{' '}
                <Money minor={category.refunds} currency={currency} />
              </p>
              <p>
                净支出 <Money minor={category.netExpense} currency={currency} />
              </p>
            </a>
          ))}
        </div>
      ) : (
        <p className="field-help">暂无消费分类记录。</p>
      )}
    </Card>
  );
}
export function TrendChart({
  series,
  monthly,
}: {
  series: ReturnType<typeof analyticsSeries>;
  monthly: boolean;
}) {
  const { snapshot } = useLedger();
  const hidden = snapshot.settings.hideAmounts,
    currency = snapshot.settings.defaultCurrency;
  const [selected, setSelected] = useState('');
  const detail = series.find((item) => item.key === selected);
  const maximum = series.reduce(
    (max, item) =>
      [item.summary.income, item.summary.netExpense].reduce((value, raw) => {
        const abs = BigInt(raw) < 0n ? -BigInt(raw) : BigInt(raw);
        return abs > value ? abs : value;
      }, max),
    0n,
  );
  const negative = series.some((item) => BigInt(item.summary.netExpense) < 0n);
  const width = Math.max(360, series.length * 48 + 76),
    baseline = negative ? 150 : 205;
  const scale = (value: string) =>
    maximum ? Number((BigInt(value) * BigInt(negative ? 100 : 155)) / maximum) : 0;
  return (
    <Card label="收支趋势统计">
      <SectionHeading title="收支趋势" />
      <p className="chart-legend">
        <span>● 收入</span>
        <span>▰ 净支出</span>
        <span>{currency} · 点柱查看金额和账单</span>
      </p>
      {hidden ? (
        <p className="chart-empty">金额和图表已隐藏</p>
      ) : maximum === 0n ? (
        <p className="chart-empty">本期没有可绘制的收支金额。</p>
      ) : (
        <div className="chart-scroller">
          <svg
            viewBox={`0 0 ${width} 265`}
            width={width}
            height="265"
            role="img"
            aria-label={monthly ? '全年每月收入与净支出柱状图' : '每日收入与净支出柱状图'}
          >
            <line x1="68" y1={baseline} x2={width - 4} y2={baseline} stroke="var(--color-muted)" />
            <text x="62" y={baseline + 4} textAnchor="end" className="chart-caption">
              0
            </text>
            <text x="62" y="48" textAnchor="end" className="chart-caption">
              {compactMinor(maximum.toString())}
            </text>
            {negative && (
              <text x="62" y="248" textAnchor="end" className="chart-caption">
                −{compactMinor(maximum.toString())}
              </text>
            )}
            {series.map((item, index) => {
              const x = 78 + index * 48,
                income = scale(item.summary.income),
                expense = scale(item.summary.netExpense);
              return (
                <g
                  key={item.key}
                  role="button"
                  tabIndex={0}
                  aria-label={`${item.key}，收入${currency}${compactMinor(item.summary.income)}，净支出${currency}${compactMinor(item.summary.netExpense)}`}
                  onClick={() => setSelected(item.key)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelected(item.key);
                    }
                  }}
                >
                  <rect
                    x={x - 4}
                    y="22"
                    width="44"
                    height="228"
                    fill={selected === item.key ? 'var(--color-blue-soft)' : 'transparent'}
                    rx="5"
                  />
                  <rect
                    x={x}
                    y={baseline - income}
                    width="13"
                    height={item.summary.income === '0' ? 0 : Math.max(1, income)}
                    fill="var(--color-income)"
                    rx="2"
                  />
                  <rect
                    x={x + 17}
                    y={expense >= 0 ? baseline - expense : baseline}
                    width="13"
                    height={item.summary.netExpense === '0' ? 0 : Math.max(1, Math.abs(expense))}
                    fill="var(--color-blue-solid)"
                    rx="2"
                  />
                  <text x={x + 15} y="263" textAnchor="middle" className="chart-caption">
                    {monthly ? `${Number(item.key.slice(-2))}月` : item.key.slice(5)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
      {!hidden && maximum !== 0n && (
        <p className="muted-text">左右滑动查看全部时间段，点柱查看明细。</p>
      )}
      {detail && (
        <div className="trend-detail" role="status">
          <strong>{detail.key}</strong>
          <p>
            收入 <Money minor={detail.summary.income} currency={currency} /> · 净支出{' '}
            <Money minor={detail.summary.netExpense} currency={currency} />
          </p>
          <a className="text-link" href={historyLink(detail.start, detail.end)}>
            查看这段时间的账单
          </a>
        </div>
      )}
    </Card>
  );
}
