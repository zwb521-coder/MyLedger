import { App } from './App';
import { AuthForm, useAuth } from './AuthProvider';
import { LedgerProvider } from './LedgerProvider';
import { SyncProvider } from './SyncProvider';
import { PwaNotice } from '../pwa/PwaProvider';

export function SessionGate() {
  const auth = useAuth();
  if (!auth.ready)
    return (
      <main className="session-gate">
        <section className="card" role="status">
          正在恢复登录状态…
        </section>
      </main>
    );
  if (auth.locked || auth.recovery)
    return (
      <main className="session-gate page-stack">
        <h1>轻记 · 云账本</h1>
        <PwaNotice />
        {auth.error && <p role="alert">{auth.error}</p>}
        <p>
          账号账本缓存已锁定，登录所属账号后才能在应用中访问。缓存没有加密，公共电脑请使用清理缓存退出。
        </p>
        <AuthForm />
        {!auth.recovery && (
          <button className="button button-secondary" onClick={auth.localMode}>
            使用独立的本地访客账本
          </button>
        )}
      </main>
    );
  return (
    <LedgerProvider key={auth.scope}>
      <SyncProvider>
        <App />
      </SyncProvider>
    </LedgerProvider>
  );
}
