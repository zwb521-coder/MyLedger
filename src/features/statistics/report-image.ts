import type { Currency } from '../../domain/models';
import type { MonthlyReport } from '../../domain/analytics';
import { categoryLabel } from '../../domain/analytics';
import { formatMoney } from '../../domain/money';
import { budgetUsage } from '../../domain/budgets';
import { chartColors } from './Charts';

/** Dedicated export layout, independent of viewport, scrolling and DOM screenshot limitations. */
export async function reportImage(
  report: MonthlyReport,
  currency: Currency,
  hidden: boolean,
  dark: boolean,
  basis: string,
): Promise<Blob> {
  await document.fonts?.ready;
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1;
  let ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前浏览器无法创建报告画布，请换浏览器重试。');
  const colors = dark
    ? { bg: '#101114', text: '#f1f3f8', muted: '#a3adbf', track: '#24272f' }
    : { bg: '#ffffff', text: '#202634', muted: '#667085', track: '#e9ecf2' };
  const money = (minor: string, unit = currency) => (hidden ? '••••' : formatMoney(minor, unit));
  function render(context: CanvasRenderingContext2D) {
    let y = 72;
    const text = (value: string, size = 30, muted = false) => {
      context.font = `${size >= 36 ? '600' : '400'} ${size}px -apple-system, BlinkMacSystemFont, 'Microsoft YaHei', 'PingFang SC', sans-serif`;
      context.fillStyle = muted ? colors.muted : colors.text;
      let line = '';
      for (const char of value) {
        if (line && context.measureText(line + char).width > 952) {
          context.fillText(line, 64, y);
          y += size * 1.55;
          line = '';
        }
        line += char;
      }
      if (line) {
        context.fillText(line, 64, y);
        y += size * 1.55;
      }
    };
    const heading = (value: string) => {
      y += 28;
      text(value, 36);
    };
    text('轻记 · 月度消费报告', 48);
    text(`${report.month} · ${currency}${hidden ? ' · 隐私模式' : ''}`, 30, true);
    text(basis, 25, true);
    if (report.current.missing.length || report.invalidCount)
      text(
        `数据不完整：${report.current.missing.length} 笔交易缺少换算依据，${report.invalidCount} 笔旧交易字段异常；以下仅含可统计部分。`,
        28,
      );
    heading('本月收支');
    for (const [label, value] of [
      ['总收入', report.current.income],
      ['消费总额', report.current.consumption],
      ['退款金额', report.current.refunds],
      ['净支出', report.current.netExpense],
      ['结余', report.current.surplus],
    ])
      text(`${label}  ${money(value)}`, 34);
    text(`按已记录的 ${report.current.count} 笔交易 · 记账 ${report.current.days} 天`, 26, true);
    heading('与上月比较');
    for (const [label, change] of [
      ['收入', report.incomeChange],
      ['净支出', report.expenseChange],
    ] as const) {
      text(
        change.delta === null
          ? `${label}：暂无可比数据`
          : hidden
            ? `${label}变化：••••`
            : `${label}${change.direction === 'increase' ? '增加' : change.direction === 'decrease' ? '减少' : '持平'} ${money((BigInt(change.delta) < 0n ? -BigInt(change.delta) : BigInt(change.delta)).toString())}${change.percent ? `（${change.percent}）` : `（${change.note}）`}`,
        28,
      );
    }
    heading('消费分类构成');
    text('环形图按正向消费总额；退款单列，净支出为消费减退款。', 25, true);
    const centerY = y + 140;
    context.lineWidth = 42;
    context.strokeStyle = colors.track;
    context.beginPath();
    context.arc(540, centerY, 112, 0, 2 * Math.PI);
    context.stroke();
    if (!hidden && BigInt(report.current.consumption) > 0n) {
      let angle = -Math.PI / 2;
      report.current.categories.forEach((category, index) => {
        if (!category.share) return;
        const end = angle + (category.share / 10000) * Math.PI * 2;
        context.strokeStyle = chartColors[index % chartColors.length];
        context.beginPath();
        context.arc(540, centerY, 112, angle, end);
        context.stroke();
        angle = end;
      });
    }
    context.font = '28px sans-serif';
    context.textAlign = 'center';
    context.fillStyle = colors.text;
    context.fillText(
      hidden ? '••••' : BigInt(report.current.consumption) > 0n ? '消费构成' : '暂无消费',
      540,
      centerY + 10,
    );
    context.textAlign = 'left';
    y += 310;
    if (!report.current.categories.length) text('暂无消费分类记录。', 28);
    report.current.categories.forEach((category) => {
      text(categoryLabel(category.id), 32);
      text(`消费 ${money(category.consumption)} · 退款 ${money(category.refunds)}`, 28, true);
      text(
        `净支出 ${money(category.netExpense)} · 消费占比 ${hidden ? '••••' : `${(category.share / 100).toFixed(2)}%`}`,
        28,
      );
      y += 14;
    });
    heading('预算表现');
    if (
      report.budget?.totalBudget !== null &&
      report.budget?.totalBudget !== undefined &&
      report.usage
    ) {
      text(
        `总预算 ${money(report.budget.totalBudget, report.budget.currency)} · 已用 ${money(report.usage.used, report.budget.currency)}`,
        30,
      );
      text(
        `剩余 ${money(report.usage.remaining, report.budget.currency)} · ${hidden ? '••••' : `${report.usage.percent} · ${report.usage.status}`}`,
        28,
      );
    } else text('本月尚未设置总预算，不生成预算控制结论。', 28);
    if (report.budget)
      for (const [id, limit] of Object.entries(report.budget.categoryBudgets)) {
        const used =
          report.budgetSummary.categories.find((item) => item.id === id)?.netExpense ?? '0';
        const usage = budgetUsage(
          limit,
          used,
          !report.budgetSummary.missing.length && !report.invalidCount,
        );
        text(`${categoryLabel(id)}预算 ${money(limit, report.budget.currency)}`, 28);
        text(
          `已用 ${money(used, report.budget.currency)} · 剩余 ${money(usage.remaining, report.budget.currency)} · ${hidden ? '••••' : usage.status}`,
          26,
          true,
        );
      }
    heading('消费总结');
    text(hidden ? '隐私模式下金额、比例及消费总结已隐藏。' : report.summary, 30);
    y += 30;
    text('基于当前已记录账本动态重算；本金转移、初始余额与调整不计收支。', 23, true);
    return Math.ceil(y + 40);
  }
  const height = render(ctx);
  const scale = Math.min(1, Math.sqrt(11000000 / (1080 * height)), 15000 / height);
  if (scale < 0.35)
    throw new Error('报告过长，当前浏览器无法安全生成完整 PNG；请使用桌面浏览器导出。');
  canvas.width = Math.ceil(1080 * scale);
  canvas.height = Math.ceil(height * scale);
  ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('报告画布初始化失败。');
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  render(ctx);
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) =>
          blob ? resolve(blob) : reject(new Error('PNG 生成失败，请重试或使用其他浏览器。')),
        'image/png',
      );
    } catch {
      reject(new Error('PNG 生成失败，浏览器可能限制了画布导出。'));
    }
  });
}
