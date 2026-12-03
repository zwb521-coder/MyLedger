// Isolated static release switcher, never part of production dist.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
const versions = new Map(),
  broken = new Set(),
  cacheWriteFailure = new Set(),
  redirectEntry = new Set(),
  legacyWorker = new Set();
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};
createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:4175');
  if (url.pathname === '/health') return res.writeHead(200).end('isolated PWA test');
  if (url.pathname === '/__test/switch' && req.method === 'POST') {
    const scope = url.searchParams.get('scope'),
      version = url.searchParams.get('version');
    if (!/^\/case-[\w-]+\/$/.test(scope ?? '') || !['a', 'b', 'c'].includes(version))
      return res.writeHead(400).end();
    versions.set(scope, version);
    if (url.searchParams.get('broken') === 'yes') broken.add(scope);
    else broken.delete(scope);
    if (url.searchParams.get('broken') === 'cache-write') cacheWriteFailure.add(scope);
    else cacheWriteFailure.delete(scope);
    if (url.searchParams.get('redirect-entry') === 'yes') redirectEntry.add(scope);
    else redirectEntry.delete(scope);
    if (url.searchParams.get('legacy-worker') === 'yes') legacyWorker.add(scope);
    else legacyWorker.delete(scope);
    return res.writeHead(200, { 'Cache-Control': 'no-store' }).end();
  }
  try {
    const match = url.pathname.match(/^(\/case-[\w-]+\/)(.*)$/);
    if (!match) return res.writeHead(404).end();
    const [, scope, tail] = match,
      root = resolve(`dist-pwa-${versions.get(scope) ?? 'a'}`),
      file = resolve(root, tail || 'index.html');
    if (!file.startsWith(root + sep)) return res.writeHead(403).end();
    if (redirectEntry.has(scope) && tail === 'index.html')
      return res.writeHead(308, { Location: scope, 'Cache-Control': 'no-store' }).end();
    if (broken.has(scope) && tail === 'icons/icon-512.png')
      return res.writeHead(503).end('test incomplete upload');
    // Auth/private API sentinels must never be intercepted or cached by the SW.
    if (tail.startsWith('rest/') || tail.startsWith('auth/'))
      return res
        .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end('{"private":"never-cache-this"}');
    let content = await readFile(file);
    // Reproduce the old broken navigation fallback in an isolated worker only.
    if (tail === 'sw.js' && legacyWorker.has(scope))
      content = Buffer.from(`self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode === 'navigate' && new URL(e.request.url).pathname === ${JSON.stringify(scope)})
    e.respondWith(fetch(new URL('index.html', self.registration.scope), {cache:'no-store'}));
});`);
    // Test-only Cache.put fault after a successful image response; never deployed.
    if (tail === 'sw.js' && cacheWriteFailure.has(scope))
      content = Buffer.concat([
        Buffer.from(`const originalCachePut = Cache.prototype.put;
Cache.prototype.put = function(request, response) {
  const url = new URL(request instanceof Request ? request.url : request, location.href);
  if (url.pathname.endsWith('/icons/icon-512.png'))
    return Promise.reject(new DOMException('Isolated storage write failure', 'QuotaExceededError'));
  return originalCachePut.call(this, request, response);
};\n`),
        content,
      ]);
    res
      .writeHead(200, {
        'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
      })
      .end(content);
  } catch {
    res.writeHead(404).end();
  }
}).listen(4175, '127.0.0.1');
