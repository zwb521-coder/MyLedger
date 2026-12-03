import { createClient } from '@supabase/supabase-js';
export const cloudConfiguration = {
  url: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  key: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined,
};
export function configurationError() {
  if (!cloudConfiguration.url && !cloudConfiguration.key)
    return '尚未配置 Supabase，仍可完整使用本机账本。';
  try {
    const u = new URL(cloudConfiguration.url ?? '');
    if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname))
      return 'Supabase 项目地址必须使用 HTTPS。';
  } catch {
    return 'Supabase 项目 URL 无效。';
  }
  if (!cloudConfiguration.key?.startsWith('sb_publishable_'))
    return '只能配置 Publishable Key，禁止 Secret Key 或 service_role。';
  return '';
}
const configError = configurationError();
export const authClient = configError
  ? null
  : createClient(cloudConfiguration.url!, cloudConfiguration.key!, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: `qingji-auth-${new URL(cloudConfiguration.url!).hostname}`,
      },
      global: {
        fetch: async (input, init) => {
          const controller = new AbortController(),
            timer = setTimeout(() => controller.abort(), 15000);
          const abort = () => controller.abort();
          init?.signal?.addEventListener('abort', abort, { once: true });
          try {
            return await fetch(input, { ...init, signal: controller.signal });
          } finally {
            clearTimeout(timer);
            init?.signal?.removeEventListener('abort', abort);
          }
        },
      },
    });
export function callbackUrl(recovery = false) {
  const u = new URL(window.location.href);
  u.hash = '';
  u.search = recovery ? '?recovery=1' : '';
  return u.toString();
}
