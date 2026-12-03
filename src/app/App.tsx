import { lazy, Suspense, useEffect, useRef } from 'react';
import { ArrowLeft, BookOpen, ChevronRight, Settings } from 'lucide-react';
import { navigation, pageTitles, useLocationHash, useRoute } from './navigation';
import { PreviewNotice } from '../shared/ui';
import { AutoReport } from '../features/statistics/AutoReport';
const HomePage = lazy(() =>
  import('../features/home/HomePage').then((m) => ({ default: m.HomePage })),
);
const BillsPage = lazy(() =>
  import('../features/bills/BillsPage').then((m) => ({ default: m.BillsPage })),
);
const EntryPage = lazy(() =>
  import('../features/entry/EntryPage').then((m) => ({ default: m.EntryPage })),
);
const StatisticsPage = lazy(() =>
  import('../features/statistics/StatisticsPage').then((m) => ({ default: m.StatisticsPage })),
);
const AccountsPage = lazy(() =>
  import('../features/accounts/AccountsPage').then((m) => ({ default: m.AccountsPage })),
);
const SettingsPage = lazy(() =>
  import('../features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
import { useLedgerState } from './LedgerProvider';
import { AuthForm, useAuth } from './AuthProvider';
import { useSync } from './SyncProvider';
import { PwaNotice } from '../pwa/PwaProvider';
import { PageBoundary } from './PageBoundary';

export function App() {
  const auth = useAuth(),
    sync = useSync();
  const { snapshot, error, message, reload } = useLedgerState();
  const route = useRoute();
  const locationHash = useLocationHash();
  const heading = useRef<HTMLHeadingElement>(null);
  const initial = useRef(true);
  useEffect(() => {
    document.title = `${pageTitles[route]} · 轻记`;
    if (!initial.current) {
      heading.current?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    initial.current = false;
  }, [route, locationHash]);
  return (
    <>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          heading.current?.focus();
        }}
      >
        跳到主要内容
      </a>
      <aside className="sidebar" aria-label="应用信息">
        <a className="brand" href="#/home" aria-label="轻记首页">
          <span className="brand-mark">
            <BookOpen size={24} aria-hidden="true" />
          </span>
          <span>
            轻记<small>把生活，记清楚。</small>
          </span>
        </a>
        <div className="sidebar-caption">我的账本</div>
        <div className="sidebar-footer">
          <span className="sidebar-chip">MyLedger</span>
          <p>
            从一笔记录开始，
            <br />
            让生活更有底。
          </p>
          <a href="#/settings">
            应用设置
            <ChevronRight size={16} aria-hidden="true" />
          </a>
        </div>
      </aside>
      <div className="app-content">
        <header className="page-header">
          <div>
            <p className="eyebrow">{route === 'home' ? '每一笔，都有迹可循' : '轻记 · 个人记账'}</p>
            <div className="title-row">
              {route === 'settings' && (
                <a className="icon-button" href="#/home" aria-label="返回首页">
                  <ArrowLeft size={22} />
                </a>
              )}
              <h1 ref={heading} tabIndex={-1}>
                {pageTitles[route]}
              </h1>
              <a href="#/settings/cloud" className="preview-pill">
                {auth.session ? sync.label : '本地版'}
              </a>
            </div>
          </div>
          {route !== 'settings' && (
            <a className="icon-button settings-button" href="#/settings" aria-label="设置">
              <Settings size={22} aria-hidden="true" />
            </a>
          )}
        </header>
        <main id="main-content">
          <PwaNotice />
          {error ? (
            <section className="card storage-error" role="alert">
              <h2>暂时无法读取本地账本</h2>
              <p>{error}</p>
              <button className="button button-primary" onClick={() => void reload()}>
                重试读取
              </button>
              <p className="field-help">
                不会清除或覆盖现有数据。数据库被其他页面升级时，请刷新当前页面。
              </p>
              {!auth.session && error.includes('归属') && <AuthForm />}
            </section>
          ) : !snapshot ? (
            <section className="card" role="status">
              正在读取本地账户…
            </section>
          ) : (
            <>
              <AutoReport />
              {!!snapshot.invalidTransactionCount && (
                <p role="alert" className="form-error">
                  {snapshot.invalidTransactionCount}{' '}
                  笔旧交易字段不完整，未参与交易列表和收支汇总，不能视为完整账本合计。原始数据已保留，请核查记录。
                </p>
              )}
              <PageBoundary key={route}>
                <Suspense
                  fallback={
                    <section className="card" role="status">
                      正在打开页面…
                    </section>
                  }
                >
                  {route === 'home' && <HomePage />}
                  {route === 'bills' && <BillsPage />}
                  {route === 'entry' && <EntryPage key={locationHash} />}
                  {route === 'statistics' && <StatisticsPage />}
                  {route === 'accounts' && <AccountsPage />}
                  {route === 'settings' && <SettingsPage />}
                </Suspense>
              </PageBoundary>
              <PreviewNotice />
            </>
          )}
        </main>
        <footer className="page-footer">
          轻记 · 让记账成为生活的小习惯
          <span>
            {auth.session
              ? `${sync.label} · ${sync.pending} 项待上传`
              : '当前数据仅保存在本设备，尚未同步到云端。'}
          </span>
        </footer>
      </div>
      <nav className="primary-nav" aria-label="主导航">
        {navigation.map(({ route: item, label, icon: Icon }) => (
          <a
            key={item}
            href={`#/${item}`}
            aria-label={label}
            aria-current={route === item ? 'page' : undefined}
            className={`nav-item ${item === 'entry' ? 'nav-entry' : ''}`}
          >
            <span className="nav-icon">
              <Icon size={22} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <span>{label}</span>
          </a>
        ))}
      </nav>
      {message && (
        <div className="save-toast" role="status">
          {message}
        </div>
      )}
    </>
  );
}
