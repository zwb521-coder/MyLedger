import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from './AuthProvider';
import { useLedgerState } from './LedgerProvider';
import { authClient } from '../infrastructure/sync/auth';
import { getActiveDatabase } from '../infrastructure/storage/client';
import { SyncStore } from '../infrastructure/sync/store';
import { SyncService } from '../infrastructure/sync/service';
import type { SyncPhase } from '../infrastructure/sync/service';
import { CloudRepository } from '../infrastructure/sync/cloud';
import type { SyncMeta } from '../infrastructure/sync/models';

const labels: Record<SyncPhase, string> = {
  local: '仅本设备',
  ready: '本地已保存，等待同步',
  syncing: '同步中',
  offline: '离线，等待同步',
  failed: '同步失败',
  conflict: '存在冲突',
  synced: '已同步',
};
interface SyncContextValue {
  service: SyncService | null;
  phase: SyncPhase;
  label: string;
  error: string;
  pending: number;
  meta: SyncMeta | null;
  refresh: () => Promise<void>;
  sync: () => Promise<void>;
  pause: () => Promise<void>;
}
const SyncContext = createContext<SyncContextValue | null>(null);
export function SyncProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth(),
    { reload } = useLedgerState();
  const [service, setService] = useState<SyncService | null>(null),
    [phase, setPhase] = useState<SyncPhase>('local'),
    [error, setError] = useState(''),
    [pending, setPending] = useState(0),
    [meta, setMeta] = useState<SyncMeta | null>(null);
  const current = useRef<SyncService | null>(null);
  const refresh = useCallback(async () => {
    const s = current.current;
    if (!s) return;
    const state = await s.store.state();
    if (s !== current.current || s.stopped) return;
    setMeta(state.meta);
    setPending(state.pending + (state.flight && !state.flight.queueIds.length ? 1 : 0));
  }, []);
  useEffect(() => {
    if (!session || !authClient) return;
    let live = true,
      timer: ReturnType<typeof setTimeout> | undefined,
      channel: BroadcastChannel | undefined;
    const start = async () => {
      try {
        const db = await getActiveDatabase();
        if (!live) return;
        const s = new SyncService(
          new SyncStore(db, session.user.id),
          new CloudRepository(authClient!, session.user.id),
          (next, message) => {
            if (!live) return;
            setPhase(next);
            setError(message ?? '');
            void refresh();
          },
          () => {
            if (live) {
              void reload();
              channel?.postMessage('applied');
            }
          },
        );
        current.current = s;
        setService(s);
        if ('BroadcastChannel' in window) {
          channel = new BroadcastChannel(`qingji-sync-${db.name}`);
          channel.onmessage = () => {
            void reload();
            schedule();
          };
        }
        await refresh();
        await s.sync();
      } catch (failure) {
        if (live) {
          setPhase('failed');
          setError((failure as Error).message);
        }
      }
    };
    const schedule = () => {
      if (!live) return;
      setPhase(navigator.onLine ? 'ready' : 'offline');
      void refresh();
      clearTimeout(timer);
      timer = setTimeout(() => {
        void current.current?.sync();
      }, 350);
    };
    const commit = (e: Event) => {
      if ((e as CustomEvent<string>).detail === current.current?.store.db.name) {
        channel?.postMessage('local');
        schedule();
      }
    };
    const foreground = () => {
      if (document.visibilityState === 'visible') void current.current?.sync();
    };
    const offline = () => setPhase('offline');
    window.addEventListener('ledger-local-commit', commit);
    window.addEventListener('online', foreground);
    window.addEventListener('offline', offline);
    window.addEventListener('focus', foreground);
    document.addEventListener('visibilitychange', foreground);
    const interval = setInterval(foreground, 15000);
    void start();
    return () => {
      live = false;
      if (current.current) current.current.stopped = true;
      current.current = null;
      clearTimeout(timer);
      clearInterval(interval);
      channel?.close();
      window.removeEventListener('ledger-local-commit', commit);
      window.removeEventListener('online', foreground);
      window.removeEventListener('offline', offline);
      window.removeEventListener('focus', foreground);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [session?.user.id, reload, refresh]);
  async function sync() {
    await current.current?.sync();
    await refresh();
  }
  async function pause() {
    const s = current.current;
    if (s) {
      s.stopped = true;
      await s.sync();
    }
  }
  return (
    <SyncContext.Provider
      value={{ service, phase, label: labels[phase], error, pending, meta, refresh, sync, pause }}
    >
      {children}
    </SyncContext.Provider>
  );
}
export function useSync() {
  const value = useContext(SyncContext);
  if (!value) throw new Error('SyncProvider missing');
  return value;
}
