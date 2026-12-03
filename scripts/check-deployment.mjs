import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { resolve, relative, extname } from 'node:path';
import { createHash } from 'node:crypto';
const base = new URL(process.argv[2] ?? 'https://myledger-1nm.pages.dev/');
if (base.protocol !== 'https:' || base.search || base.hash || !base.pathname.endsWith('/'))
  throw new Error('Use the real HTTPS deployment directory with trailing slash.');
const root = resolve('dist'),
  files = [];
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (entry.name !== '_headers') files.push(path); // Pages consumes this control file.
  }
}
await walk(root);
const types = {
  '.html': ['text/html'],
  '.js': ['text/javascript', 'application/javascript'],
  '.css': ['text/css'],
  '.json': ['application/json'],
  '.webmanifest': ['application/manifest+json', 'application/json'],
  '.svg': ['image/svg+xml'],
  '.png': ['image/png'],
};
const sha = (data) => createHash('sha256').update(data).digest('hex');
const results = [];
for (const path of files) {
  const name = relative(root, path).replaceAll('\\', '/'),
    url = new URL(name, base);
  try {
    let response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
    let canonicalRedirect;
    if (
      ['index.html', 'repair.html'].includes(name) &&
      [301, 302, 307, 308].includes(response.status)
    ) {
      const target = new URL(response.headers.get('location') ?? '', url);
      // Pages canonicalizes /index.html to /. Accept that exact same-origin
      // entry only; arbitrary external, query or login redirects still fail.
      const canonical = name === 'index.html' ? base.href : new URL('repair', base).href;
      if (target.href === canonical) {
        canonicalRedirect = { status: response.status, to: target.href };
        response = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
      }
    }
    const data = Buffer.from(await response.arrayBuffer()),
      type = (response.headers.get('content-type') ?? '').split(';')[0].trim();
    const expected = sha(await readFile(path)),
      actual = sha(data);
    const result = {
      path: name,
      status: response.status,
      type,
      bytes: data.length,
      hashMatch: expected === actual,
      mimeMatch: types[extname(name)]?.includes(type) ?? false,
      cacheControl: response.headers.get('cache-control'),
      ...(canonicalRedirect && { canonicalRedirect }),
    };
    results.push(result);
    console.log(
      `${name}: HTTP ${result.status}, type=${type || '(missing)'}, hash=${result.hashMatch ? 'match' : 'MISMATCH'}`,
    );
    if (!response.ok || !result.hashMatch || !result.mimeMatch) process.exitCode = 1;
    if (response.status === 403) {
      console.log('Access protection blocked verification; no bypass or CAPTCHA attempt.');
      break;
    }
  } catch (error) {
    results.push({ path: name, error: error.message });
    console.log(`${name}: ${error.message}`);
    process.exitCode = 1;
    break;
  }
}
await mkdir('release', { recursive: true });
await writeFile(
  'release/deployment-check.json',
  JSON.stringify(
    {
      at: new Date().toISOString(),
      base: base.href,
      build: JSON.parse(await readFile('dist/version.json', 'utf8')),
      expectedFiles: files.length,
      checkedFiles: results.length,
      results,
    },
    null,
    2,
  ),
);
console.log(
  `Checked ${results.length}/${files.length} public deployment files; report in release/deployment-check.json.`,
);
