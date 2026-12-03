export const staticCachePrefix = (scope: string) => `myledger-static:${new URL(scope).href}`;
export function isAppEntry(scope: string, url: URL) {
  const base = new URL(scope);
  return (
    url.origin === base.origin &&
    (url.pathname === base.pathname || url.pathname === `${base.pathname}index.html`)
  );
}
export function isHashedAsset(scope: string, url: URL) {
  const base = new URL(scope);
  return (
    url.origin === base.origin &&
    url.pathname.startsWith(`${base.pathname}assets/`) &&
    /-[\w-]{8,}\.(?:js|css)$/.test(url.pathname) &&
    !url.search
  );
}
export function publicRequest(method: string, authenticated: boolean, scope: string, url: URL) {
  return method === 'GET' && !authenticated && url.origin === new URL(scope).origin;
}
export function manifestFingerprint(
  entries: (string | { url: string; revision?: string | null })[],
) {
  let value = 2166136261;
  for (const c of JSON.stringify(entries)) {
    value ^= c.charCodeAt(0);
    value = Math.imul(value, 16777619);
  }
  return (value >>> 0).toString(16);
}
