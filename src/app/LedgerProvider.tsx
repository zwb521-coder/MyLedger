import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { LedgerSnapshot } from '../domain/models';
import { getRepository, storageError } from '../infrastructure/storage/client';
import type { LedgerRepository } from '../infrastructure/storage/repository';
import { useAppearance } from './useAppearance';
import { beginOperation } from '../pwa/changes';

interface LedgerContextValue {
  snapshot: LedgerSnapshot | null;
  error: string;
  busy: boolean;
  message: string;
  reload: () => Promise<boolean>;
  run: <T>(operation: (repository: LedgerRepository) => Promise<T>, success?: string) => Promise<T>;
}
const LedgerContext = createContext<LedgerContextValue | null>(null);

export function LedgerProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<LedgerSnapshot | null>(null);
  useAppearance(snapshot?.settings.themeMode);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const sequence = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const pendingWrites = useRef(0);
  const reload = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const repository = await getRepository();
      await repository.refreshRecurring();
      await repository.refreshMonthlyRates();
      const next = await repository.snapshot();
      if (request === sequence.current) {
        setSnapshot(next);
        setError('');
      }
      return true;
    } catch (failure) {
      if (request === sequence.current) setError(storageError(failure));
      return false;
    }
  }, []);
  useEffect(() => {
    void reload();
    const onNotice = (event: Event) => setError((event as CustomEvent<string>).detail);
    const onFocus = () => {
      void reload();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('qingji-local-ledger-updates');
      channel.current.onmessage = onFocus;
    }
    window.addEventListener('ledger-storage-notice', onNotice);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      sequence.current++;
      channel.current?.close();
      channel.current = null;
      window.removeEventListener('ledger-storage-notice', onNotice);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 4500);
    return () => window.clearTimeout(timer);
  }, [message]);
  async function run<T>(
    operation: (repository: LedgerRepository) => Promise<T>,
    success = '已保存到本机',
  ): Promise<T> {
    const finish = beginOperation();
    let committed = false;
    pendingWrites.current++;
    setBusy(true);
    setMessage('');
    try {
      const result = await operation(await getRepository());
      committed = true;
      // Broadcast only after transaction completion. Reading errors cannot undo a commit.
      try {
        channel.current?.postMessage('changed');
      } catch {
        /* focus refresh remains available */
      }
      const read = await reload();
      setMessage(read ? success : '已写入本地，但重新读取失败。请重试读取，勿重复创建。');
      return result;
    } catch (failure) {
      throw new Error(storageError(failure));
    } finally {
      finish(committed);
      pendingWrites.current--;
      setBusy(pendingWrites.current > 0);
    }
  }
  return (
    <LedgerContext.Provider value={{ snapshot, error, busy, message, reload, run }}>
      {children}
    </LedgerContext.Provider>
  );
}
export function useLedgerState() {
  const context = useContext(LedgerContext);
  if (!context) throw new Error('LedgerProvider missing');
  return context;
}
export function useLedger() {
  const context = useLedgerState();
  if (!context.snapshot) throw new Error('Database must be loaded before using ledger data');
  return { ...context, snapshot: context.snapshot };
}
