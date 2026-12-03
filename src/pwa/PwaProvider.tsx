import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { observeEdits, updateSafety } from './changes';

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}
interface PwaState {
  ready: boolean;
  available: boolean;
  offline: boolean;
  standalone: boolean;
  error: string;
  details: string;
  checking: boolean;
  installable: boolean;
  check: () => Promise<void>;
  update: () => void;
  install: () => Promise<void>;
}
const Context = createContext<PwaState | null>(null);
export function PwaProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false),
    [available, setAvailable] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine),
    [error, setError] = useState('');
  const [checking, setChecking] = useState(false),
    [installable, setInstallable] = useState(false);
  const [standalone, setStandalone] = useState(
    matchMedia('(display-mode: standalone)').matches ||
      !!(navigator as Navigator & { standalone?: boolean }).standalone,
  );
  const registration = useRef<ServiceWorkerRegistration | null>(null);
  const retryRegistration = useRef<(() => Promise<void>) | null>(null);
  const [details, setDetails] = useState('');
  const installer = useRef<InstallEvent | null>(null),
    reloadRequested = useRef(false);
  const approvedDirty = useRef(false),
    approvedRevision = useRef(0),
    lastCheck = useRef(0),
    loadedController = useRef(false);
  useEffect(observeEdits, []);
  useEffect(() => {
    const onNetwork = () => setOffline(!navigator.onLine);
    const beforeInstall = (event: Event) => {
      event.preventDefault();
      installer.current = event as InstallEvent;
      setInstallable(true);
    };
    const media = matchMedia('(display-mode: standalone)');
    const reflectMode = () =>
      setStandalone(
        media.matches || !!(navigator as Navigator & { standalone?: boolean }).standalone,
      );
    const installed = () => {
      reflectMode();
      setInstallable(false);
      installer.current = null;
    };
    window.addEventListener('online', onNetwork);
    window.addEventListener('offline', onNetwork);
    window.addEventListener('beforeinstallprompt', beforeInstall);
    window.addEventListener('appinstalled', installed);
    media.addEventListener('change', reflectMode);
    return () => {
      window.removeEventListener('online', onNetwork);
      window.removeEventListener('offline', onNetwork);
      window.removeEventListener('beforeinstallprompt', beforeInstall);
      window.removeEventListener('appinstalled', installed);
      media.removeEventListener('change', reflectMode);
    };
  }, []);
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !isSecureContext) return;
    let live = true;
    const report = () =>
      navigator.serviceWorker.controller?.postMessage({
        type: 'MYLEDGER_CLIENT_BUILD',
        build: __MYLEDGER_BUILD__,
      });
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'MYLEDGER_REPORT_BUILD') report();
      if (event.data?.type === 'MYLEDGER_CACHE_FAILURE' && typeof event.data.detail === 'string') {
        setError('离线资源下载失败，请联网重试。');
        setDetails(event.data.detail);
      }
    };
    const onController = () => {
      report();
      setError('');
      setDetails('');
      if (reloadRequested.current) {
        reloadRequested.current = false;
        const safety = updateSafety();
        if (
          !safety.busy &&
          safety.revision === approvedRevision.current &&
          (!safety.dirty || approvedDirty.current)
        ) {
          location.reload();
          return;
        }
        setError('新版已启用；请先保存当前内容，再点击更新刷新。');
      } else if (loadedController.current) setAvailable(true);
      loadedController.current = true;
      setReady(true);
    };
    loadedController.current = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', onController);
    navigator.serviceWorker.addEventListener('message', onMessage);
    const watch = (reg: ServiceWorkerRegistration) => {
      if (reg.waiting) setAvailable(true);
      setReady(!!reg.active);
      const seen = new WeakSet<ServiceWorker>();
      const watchWorker = () => {
        const worker = reg.installing;
        if (!worker || seen.has(worker)) return;
        seen.add(worker);
        worker?.addEventListener('statechange', () => {
          if (!live) return;
          if (worker.state === 'installed') {
            if (reg.waiting && reg.active) setAvailable(true);
          }
          if (worker.state === 'redundant' && !reg.active) {
            setError('离线资源下载失败，请联网重试。');
            setDetails(
              (previous) =>
                previous || '离线安装未完成，浏览器没有返回具体文件错误。请保持联网后重试。',
            );
          }
          if (worker.state === 'activated') {
            setReady(true);
            setError('');
            setDetails('');
          }
        });
      };
      reg.addEventListener('updatefound', watchWorker);
      watchWorker();
    };
    const base = new URL(import.meta.env.BASE_URL, document.baseURI);
    retryRegistration.current = async () => {
      const reg = await navigator.serviceWorker.register(new URL('sw.js', base), {
        scope: base.pathname,
        updateViaCache: 'none',
      });
      if (!live) return;
      registration.current = reg;
      watch(reg);
      report();
    };
    void retryRegistration.current().catch((failure: unknown) => {
      if (live) {
        setError('离线缓存注册失败，请检查 HTTPS 和站点文件后重试。');
        setDetails(String(failure));
      }
    });
    const onFocus = () => {
      report();
      if (Date.now() - lastCheck.current > 60_000) void check();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      live = false;
      retryRegistration.current = null;
      window.removeEventListener('focus', onFocus);
      navigator.serviceWorker.removeEventListener('controllerchange', onController);
      navigator.serviceWorker.removeEventListener('message', onMessage);
    };
  }, []);
  async function check() {
    if (!retryRegistration.current) {
      setError(
        import.meta.env.DEV
          ? '开发环境不启用离线缓存，请使用生产预览测试。'
          : '离线服务尚未注册，请联网后重新打开。',
      );
      return;
    }
    setChecking(true);
    setError('');
    setDetails('');
    lastCheck.current = Date.now();
    try {
      const current = await navigator.serviceWorker.getRegistration(
        new URL(import.meta.env.BASE_URL, document.baseURI).href,
      );
      if (!current || (!current.active && !current.installing && !current.waiting))
        await retryRegistration.current();
      else {
        registration.current = current;
        try {
          await current.update();
        } catch (failure) {
          // The registration can disappear after the lookup when installation
          // fails. Safari still exposes the old worker fields in this race.
          // Retry only this stale-object case; keep HTTP/network errors visible.
          const stale = /null\/nonexistent|unregistered|not registered/i.test(String(failure));
          if (stale) await retryRegistration.current();
          else throw failure;
        }
      }
      if (registration.current?.waiting) setAvailable(true);
    } catch (failure) {
      setError('检查更新失败，请确认网络后重试；本地账本保留。');
      setDetails(String(failure));
    } finally {
      setChecking(false);
    }
  }
  function update() {
    const safety = updateSafety();
    if (safety.busy) {
      setError('正在保存或处理请求，请完成后再更新。');
      return;
    }
    // Re-check before refreshing: a background tab may have activated the worker.
    approvedDirty.current = false;
    approvedRevision.current = safety.revision;
    if (safety.dirty) {
      if (
        !window.confirm(
          '有尚未保存的表单或记账草稿。更新会刷新此页面并放弃这些未提交内容；已保存账本和待同步队列会保留。确定更新？',
        )
      )
        return;
      approvedDirty.current = true;
    }
    if (registration.current?.waiting) {
      reloadRequested.current = true;
      registration.current.waiting.postMessage({ type: 'SKIP_WAITING' });
    } else if (available) location.reload();
  }
  async function install() {
    const event = installer.current;
    if (!event) return;
    try {
      await event.prompt();
      await event.userChoice;
      installer.current = null;
      setInstallable(false);
    } catch {
      setError('系统安装入口暂不可用，请使用浏览器菜单添加应用。');
    }
  }
  return (
    <Context.Provider
      value={{
        ready,
        available,
        offline,
        standalone,
        error,
        details,
        checking,
        installable,
        check,
        update,
        install,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function usePwa() {
  const value = useContext(Context);
  if (!value) throw new Error('PwaProvider missing');
  return value;
}
export function PwaNotice() {
  const pwa = usePwa();
  return (
    <>
      {pwa.offline && (
        <aside className="pwa-notice" role="status">
          当前离线 · 使用已保存的本地账本，联网后恢复同步。登录和首次下载需要联网。
        </aside>
      )}
      {pwa.available && (
        <aside className="pwa-notice">
          <span>新版已准备好，更新将刷新当前页面。</span>
          <button className="button button-secondary" onClick={pwa.update}>
            更新应用
          </button>
        </aside>
      )}
      {pwa.error && (
        <p className="form-error" role="status">
          {pwa.error}
        </p>
      )}
    </>
  );
}
