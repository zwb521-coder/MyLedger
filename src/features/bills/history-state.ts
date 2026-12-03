import { useEffect, useRef, useState } from 'react';
import { useLocationHash } from '../../app/navigation';
import { isDateKey } from '../../domain/stored-transactions';
import { currentMonth, emptyFilters } from '../../domain/history';
import type { HistoryFilters, HistorySort } from '../../domain/history';
interface ViewState {
  month: string;
  day: string;
  period: 'month' | 'year';
  keyword: string;
  sort: HistorySort;
  filters: HistoryFilters;
}
function initialState(): ViewState {
  return {
    month: currentMonth(),
    day: '',
    period: 'month',
    keyword: '',
    sort: 'newest',
    filters: emptyFilters(),
  };
}
const saved = { list: initialState(), calendar: initialState() };
function fromLink(state: ViewState, hash: string) {
  if (!hash.startsWith('#/bills?')) return state;
  const params = new URLSearchParams(hash.split('?')[1]);
  const start = params.get('start') ?? '',
    end = params.get('end') ?? '',
    category = params.get('category');
  if (
    !isDateKey(start) ||
    !isDateKey(end) ||
    start > end ||
    start < '1900-01-01' ||
    end > '9999-12-31'
  )
    return state;
  return {
    ...state,
    month: end.slice(0, 7),
    day: '',
    keyword: '',
    sort: 'newest' as const,
    filters: {
      ...emptyFilters(end.slice(0, 7)),
      start,
      end,
      categories: category ? [category] : [],
    },
  };
}
// Bills and Statistics keep independent conditions across navigation; refresh starts at this month.
export function useHistoryState(view: 'list' | 'calendar') {
  const hash = useLocationHash();
  const previousHash = useRef(hash);
  const [value, update] = useState(() => {
    saved[view] = view === 'list' ? fromLink(saved[view], hash) : saved[view];
    return saved[view];
  });
  useEffect(() => {
    if (previousHash.current === hash) return;
    previousHash.current = hash;
    if (view === 'list')
      update((current) => {
        saved[view] = fromLink(current, hash);
        return saved[view];
      });
  }, [hash, view]);
  const set = (patch: Partial<ViewState>) =>
    update((current) => {
      saved[view] = { ...current, ...patch };
      return saved[view];
    });
  return [value, set] as const;
}
