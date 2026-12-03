/// <reference lib="webworker" />
import { cacheNames, clientsClaim, copyResponse, setCacheNameDetails } from 'workbox-core';
import { precache, matchPrecache, addPlugins, getCacheKeyForURL } from 'workbox-precaching';
import type { PrecacheEntry } from 'workbox-precaching';
import {
  isAppEntry,
  isHashedAsset,
  publicRequest,
  staticCachePrefix,
  manifestFingerprint,
} from './policy';
declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (PrecacheEntry | string)[] };

const entries = self.__WB_MANIFEST,
  scope = self.registration.scope,
  prefix = staticCachePrefix(scope);
setCacheNameDetails({ prefix, suffix: manifestFingerprint(entries) });
let firstFailure = '';
async function reportCacheFailure(request: Request, reason: string) {
  // Only public precache requests reach these hooks; never include query or headers.
  const detail = (firstFailure ||= `${new URL(request.url).pathname}: ${reason}`);
  for (const client of await ownedClients())
    client.postMessage({ type: 'MYLEDGER_CACHE_FAILURE', detail });
}
addPlugins([
  {
    cacheWillUpdate: async ({ request, response }) => {
      if (response.status !== 200) {
        await reportCacheFailure(request, `HTTP ${response.status}`);
        return null;
      }
      return response;
    },
    fetchDidFail: async ({ request, error }) => {
      await reportCacheFailure(request, String(error));
    },
    handlerDidError: async ({ request, error }) => {
      // Cache.match/open/put can fail even after fetch returned 200 (for example
      // Safari storage restrictions or QuotaExceededError). Keep install failing;
      // report a public filename and error name, never return a fake response.
      await reportCacheFailure(request, `缓存失败 (${error.name})`);
      return undefined;
    },
    handlerDidComplete: async ({ request, error }) => {
      if (error) await reportCacheFailure(request, `缓存写入失败 (${error.name})`);
    },
  },
]);
// Install/activate public, build-time files only. No runtime API caching routes.
precache(entries);
clientsClaim();
const files = new Set(entries.map((e) => new URL(typeof e === 'string' ? e : e.url, scope).href));
const clientVersions = new Map<string, string>();
async function currentBuild() {
  const response = await matchPrecache(new URL('version.json', scope).href);
  if (!response) throw new Error('Static version metadata missing');
  return (await response.json()).build as string;
}
async function ownedClients() {
  return (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) =>
    c.url.startsWith(scope),
  );
}
async function cleanOldStatic() {
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((n) => n.startsWith(`${prefix}-`) && n !== cacheNames.precache)
      .map((n) => caches.delete(n)),
  );
}
async function pruneIfAllCurrent() {
  const version = await currentBuild(),
    clients = await ownedClients();
  if (clients.every((c) => clientVersions.get(c.id) === version)) await cleanOldStatic();
}
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      const clients = await ownedClients();
      if (!clients.length) await cleanOldStatic();
      else for (const c of clients) c.postMessage({ type: 'MYLEDGER_REPORT_BUILD' });
    })(),
  ),
);
self.addEventListener('message', (event) => {
  if (event.data?.type === 'MYLEDGER_REPAIR_STATIC' && event.ports[0]) {
    const port = event.ports[0];
    event.waitUntil(
      repairStatic().then(
        (resources) => port.postMessage({ ok: true, resources }),
        (error: Error) => port.postMessage({ ok: false, error: error.message }),
      ),
    );
    return;
  }
  if (event.data?.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
    return;
  }
  if (
    event.data?.type === 'MYLEDGER_CLIENT_BUILD' &&
    event.source &&
    'id' in event.source &&
    typeof event.data.build === 'string'
  ) {
    clientVersions.set(event.source.id, event.data.build);
    event.waitUntil(pruneIfAllCurrent().catch(() => undefined));
  }
});
/** Explicit recovery only: repair this build's public cache, never business storage. */
async function repairStatic() {
  const version = await fetch(new URL('version.json', scope), { cache: 'no-store' });
  if (!version.ok || (await version.json()).build !== __MYLEDGER_BUILD__)
    throw new Error('站点已有新版本，请重新点击修复下载最新组件。');
  // A replaced worker can retain a stale Cache handle in Safari. Recreate only
  // this build's public cache after the user's explicit recovery action.
  await caches.delete(cacheNames.precache);
  const cache = await caches.open(cacheNames.precache);
  for (const url of files) {
    const key = getCacheKeyForURL(url);
    if (!key) throw new Error('公开资源清单不完整，请重试。');
    const existing = await cache.match(key);
    if (existing && !existing.redirected) continue;
    const response =
      existing ?? (await fetch(url, { cache: 'no-store', credentials: 'same-origin' }));
    if (
      response.status !== 200 ||
      (response.url && new URL(response.url).origin !== self.location.origin)
    )
      throw new Error(`公开资源下载失败：${new URL(url).pathname}`);
    await cache.put(key, response.redirected ? await copyResponse(response) : response);
  }
  const count = (await cache.keys()).length;
  if (count < files.size)
    throw new Error(`公开离线资源尚未写入完整（${count}/${files.size}），请重试。`);
  return { count, expected: files.size, cache: cacheNames.precache };
}
async function staticResponse(request: Request, entry: boolean) {
  const key = entry ? new URL('index.html', scope).href : request.url;
  const cached = await matchPrecache(key);
  // Safari rejects redirected responses for navigation, including responses
  // persisted by older workers. clone() preserves the flag; copyResponse does not.
  if (cached) return entry && cached.redirected ? copyResponse(cached) : cached;
  // Old tabs may still import their old hashed chunks after a different tab updates.
  // Retain scoped old caches until every open client reports the current build.
  if (!entry && isHashedAsset(scope, new URL(request.url)))
    for (const name of await caches.keys())
      if (name.startsWith(`${prefix}-`)) {
        const previous = await (await caches.open(name)).match(request);
        if (previous) return previous;
      }
  try {
    const response = await fetch(
      entry
        ? new Request(scope, {
            cache: 'no-store',
            credentials: 'same-origin',
          })
        : request,
    );
    return entry && response.redirected ? await copyResponse(response) : response;
  } catch {
    return new Response(
      entry
        ? '<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width"><title>MyLedger</title><h1>离线资源尚未准备完整</h1><p>请联网后重新打开应用。已有本地账本和待同步操作不会被清除。</p></html>'
        : 'Offline static resource unavailable',
      {
        status: 503,
        headers: {
          'Content-Type': entry ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }
}
self.addEventListener('fetch', (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (!publicRequest(request.method, request.headers.has('Authorization'), scope, url)) return;
  const entry = request.mode === 'navigate' && isAppEntry(scope, url);
  // Callback ?code/?recovery remains in the address bar for the SDK, but we only
  // return the precached public index. Query URLs/tokens are never cache keys.
  if (entry || (!url.search && (files.has(url.href) || isHashedAsset(scope, url))))
    event.respondWith(staticResponse(request, entry));
});
