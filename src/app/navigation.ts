import { useSyncExternalStore } from 'react';
import { ChartNoAxesCombined, House, Plus, ReceiptText, WalletCards } from 'lucide-react';

export const routes = ['home', 'bills', 'entry', 'statistics', 'accounts', 'settings'] as const;
export type Route = (typeof routes)[number];
export const pageTitles: Record<Route, string> = {
  home: '本月概览',
  bills: '账单',
  entry: '记一笔',
  statistics: '统计',
  accounts: '我的账户',
  settings: '设置',
};
export const navigation = [
  { route: 'home', label: '首页', icon: House },
  { route: 'bills', label: '账单', icon: ReceiptText },
  { route: 'entry', label: '记账', icon: Plus },
  { route: 'statistics', label: '统计', icon: ChartNoAxesCombined },
  { route: 'accounts', label: '账户', icon: WalletCards },
] as const;

function readRoute(): Route {
  const candidate = window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  return routes.includes(candidate as Route) ? (candidate as Route) : 'home';
}
function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}
export function useRoute() {
  return useSyncExternalStore(subscribe, readRoute);
}
export function useAccountId() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return /^#\/accounts\/([^/]+)$/.exec(hash)?.[1] ?? null;
}
export function useLocationHash() {
  return useSyncExternalStore(subscribe, () => window.location.hash);
}
export function useTransactionId() {
  return /^#\/bills\/([^/]+)$/.exec(useLocationHash().split('?')[0])?.[1] ?? null;
}
export function useCalendarOrigin() {
  return new URLSearchParams(useLocationHash().split('?')[1] ?? '').get('from') === 'calendar';
}
