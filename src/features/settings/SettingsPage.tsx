import {
  ChevronRight,
  Database,
  Eye,
  Globe,
  Moon,
  Palette,
  ShieldCheck,
  WalletCards,
  Clock3,
  CalendarDays,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Card, SectionHeading, StageTag } from '../../shared/ui';
import { PrivacyButton } from '../../shared/finance-ui';
import { lazy, Suspense, useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import type { ThemeMode } from '../../domain/models';
import { useLocationHash } from '../../app/navigation';
const RecurringPage = lazy(() =>
  import('../recurring/RecurringPage').then((m) => ({ default: m.RecurringPage })),
);
const DataPage = lazy(() => import('../data/DataPage').then((m) => ({ default: m.DataPage })));
const CloudPage = lazy(() => import('./CloudPage').then((m) => ({ default: m.CloudPage })));
const PwaPage = lazy(() => import('../../pwa/PwaPage').then((m) => ({ default: m.PwaPage })));
const MonthlyRatesPage = lazy(() =>
  import('./MonthlyRatesPage').then((m) => ({ default: m.MonthlyRatesPage })),
);
import { useSync } from '../../app/SyncProvider';

function SettingRow({
  icon: Icon,
  title,
  detail,
  stage,
}: {
  icon: LucideIcon;
  title: string;
  detail?: string;
  stage?: string;
}) {
  return (
    <div className="setting-row">
      <span className="setting-icon">
        <Icon size={19} aria-hidden="true" />
      </span>
      <div>
        <h3>{title}</h3>
        {detail && <p>{detail}</p>}
      </div>
      {stage ? <StageTag>{stage}</StageTag> : <span className="automatic-label">已启用</span>}
    </div>
  );
}
export function SettingsPage() {
  const { snapshot, run, busy } = useLedger();
  const sync = useSync();
  const [error, setError] = useState('');
  const hash = useLocationHash().split('?')[0];
  const detail =
    hash === '#/settings/recurring' ? (
      <RecurringPage />
    ) : hash === '#/settings/data' ? (
      <DataPage />
    ) : hash === '#/settings/cloud' ? (
      <CloudPage />
    ) : hash === '#/settings/pwa' ? (
      <PwaPage />
    ) : hash === '#/settings/monthly-rates' ? (
      <MonthlyRatesPage />
    ) : null;
  if (detail) return <Suspense fallback={<p role="status">正在打开设置…</p>}>{detail}</Suspense>;
  return (
    <div className="page-stack">
      <p className="page-intro">一个安静、清晰的记账空间。</p>
      <div>
        <h2 className="group-label">外观与体验</h2>
        <Card className="settings-card">
          <a className="setting-row setting-link" href="#/settings/pwa">
            <span className="setting-icon">
              <Globe size={19} />
            </span>
            <div>
              <h3>安装与离线</h3>
              <p>添加到主屏幕、检查应用更新及离线说明</p>
            </div>
            <ChevronRight size={18} />
          </a>
          <div className="setting-row appearance-row">
            <span className="setting-icon">
              <Moon size={19} aria-hidden="true" />
            </span>
            <div>
              <h3>
                <label htmlFor="theme-mode">外观模式</label>
              </h3>
              <p>选择浅色、深色，或自动跟随系统</p>
            </div>
            <select
              id="theme-mode"
              value={snapshot.settings.themeMode ?? 'system'}
              disabled={busy}
              onChange={async (event) => {
                const themeMode = event.target.value as ThemeMode;
                setError('');
                try {
                  await run((repo) => repo.settings({ themeMode }), '外观模式已保存');
                } catch (failure) {
                  setError((failure as Error).message);
                }
              }}
            >
              <option value="system">跟随系统</option>
              <option value="light">浅色</option>
              <option value="dark">深色</option>
            </select>
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <SettingRow icon={Palette} title="系统蓝色主题" detail="统一颜色、字体、卡片和触控规范" />
          <div className="setting-row">
            <span className="setting-icon">
              <Eye size={19} />
            </span>
            <div>
              <h3>隐藏金额</h3>
              <p>全局持久保存；仅为界面隐私，不是加密</p>
            </div>
            <PrivacyButton />
          </div>
        </Card>
      </div>
      <div>
        <h2 className="group-label">记账与账户</h2>
        <Card className="settings-card">
          <a className="setting-row setting-link" href="#/accounts">
            <span className="setting-icon">
              <WalletCards size={19} aria-hidden="true" />
            </span>
            <div>
              <h3>账户管理</h3>
              <p>创建、核对、隐藏和归档本地账户</p>
            </div>
            <ChevronRight size={18} aria-hidden="true" />
          </a>
          <a className="setting-row setting-link" href="#/settings/recurring">
            <span className="setting-icon">
              <Clock3 size={19} />
            </span>
            <div>
              <h3>周期账单</h3>
              <p>App 内待办、确认付款、跳过及暂停</p>
            </div>
            <ChevronRight size={18} />
          </a>
          <a className="setting-row setting-link" href="#/accounts">
            <span className="setting-icon">
              <Globe size={19} />
            </span>
            <div>
              <h3>币种与汇率</h3>
              <p>前往账户页设置默认币种和确认总资产估值汇率</p>
            </div>
            <ChevronRight size={18} />
          </a>
          <a className="setting-row setting-link" href="#/settings/monthly-rates">
            <span className="setting-icon">
              <CalendarDays size={19} aria-hidden="true" />
            </span>
            <div>
              <h3>月度汇率</h3>
              <p>按月设置，历史月份独立保存</p>
            </div>
            <ChevronRight size={18} aria-hidden="true" />
          </a>
        </Card>
      </div>
      <div>
        <h2 className="group-label">数据与隐私</h2>
        <Card className="settings-card">
          <a className="setting-row setting-link" href="#/settings/data">
            <span className="setting-icon">
              <Database size={19} />
            </span>
            <div>
              <h3>数据管理</h3>
              <p>完整 JSON 备份恢复、冲突预览与 CSV 导出</p>
            </div>
            <ChevronRight size={18} />
          </a>
          <a className="setting-row setting-link" href="#/settings/cloud">
            <span className="setting-icon">
              <ShieldCheck size={19} />
            </span>
            <div>
              <h3>登录与云同步</h3>
              <p>
                {sync.label} · {sync.pending} 项待上传
              </p>
            </div>
            <ChevronRight size={18} />
          </a>
        </Card>
      </div>
      <Card className="design-card">
        <SectionHeading title="基础设计规范">
          <StageTag>沿用第一阶段</StageTag>
        </SectionHeading>
        <div className="swatches">
          <span>
            <i className="swatch swatch-blue" />
            系统蓝
          </span>
          <span>
            <i className="swatch swatch-surface" />
            卡片背景
          </span>
          <span>
            <i className="swatch swatch-text" />
            主文字
          </span>
        </div>
        <p className="muted-text">系统字体 · 4px 间距基准 · 18px 卡片圆角 · 最小 44px 触控区域</p>
      </Card>
    </div>
  );
}
