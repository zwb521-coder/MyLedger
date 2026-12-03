import { useEffect, useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import { getRepository, storageError } from '../../infrastructure/storage/client';
import type { LedgerRepository } from '../../infrastructure/storage/repository';
type HistoryData = Awaited<ReturnType<LedgerRepository['historyRange']>>;
export function useHistory(start: string, end: string) {
  const { snapshot } = useLedger();
  const [retry, setRetry] = useState(0);
  const key = `${start}/${end}`;
  const [state, setState] = useState<{ key: string; data?: HistoryData; error?: string }>({
    key: '',
  });
  useEffect(() => {
    let active = true;
    setState({ key });
    void getRepository()
      .then((repo) => repo.historyRange(start, end))
      .then((data) => {
        if (active) setState({ key, data });
      })
      .catch((failure) => {
        if (active) setState({ key, error: storageError(failure) });
      });
    return () => {
      active = false;
    };
  }, [key, start, end, snapshot.transactions, snapshot.entries, retry]);
  return {
    data: state.key === key ? state.data : undefined,
    error: state.key === key ? state.error : '',
    retry: () => setRetry((value) => value + 1),
  };
}
export function useDebounced<T>(value: T, delay = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
