import { readFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative, extname } from 'node:path';
import sharp from 'sharp';
import { loadEnv } from 'vite';
const root = resolve('dist'),
  env = loadEnv('production', process.cwd(), 'VITE_');
if (
  !env.VITE_SUPABASE_URL?.startsWith('https://') ||
  !env.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')
)
  throw new Error('Production requires the real public Supabase configuration.');
const files = [];
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) await walk(path);
    else files.push(path);
  }
}
await walk(root);
for (const path of files) {
  const name = relative(root, path).replaceAll('\\', '/');
  if (
    (name !== '_headers' &&
      !['.html', '.js', '.css', '.json', '.webmanifest', '.png', '.svg'].includes(extname(name))) ||
    name.startsWith('.') ||
    /backup|\.env|test|migration|node_modules/i.test(name)
  )
    throw new Error(`Unexpected deployment file: ${name}`);
  if (['.js', '.json', '.html'].includes(extname(name))) {
    const text = await readFile(path, 'utf8');
    if (/sb_secret_[A-Za-z0-9_-]+|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(text))
      throw new Error('Private credential in public build');
  }
}
const manifest = JSON.parse(await readFile(resolve(root, 'manifest.webmanifest'), 'utf8'));
const headers = await readFile(resolve(root, '_headers'), 'utf8');
if (
  !headers.includes(
    '/sw.js\n  Content-Type: text/javascript; charset=utf-8\n  Cache-Control: no-cache',
  ) ||
  !headers.includes('/assets/*\n  Cache-Control: public, max-age=31536000, immutable')
)
  throw new Error('Missing Cloudflare Pages worker/cache headers');
for (const [key, value] of Object.entries({
  name: 'MyLedger',
  short_name: 'MyLedger',
  scope: './',
  start_url: './#/home',
  display: 'standalone',
}))
  if (manifest[key] !== value) throw new Error(`Invalid manifest ${key}`);
for (const icon of manifest.icons) {
  const meta = await sharp(resolve(root, icon.src)).metadata();
  if (`${meta.width}x${meta.height}` !== icon.sizes || meta.hasAlpha)
    throw new Error('Invalid/transparent icon');
}
const apple = await sharp(resolve(root, 'icons/apple-touch-icon.png')).metadata();
if (apple.width !== 180 || apple.height !== 180) throw new Error('Invalid Apple icon');
const sw = await readFile(resolve(root, 'sw.js'), 'utf8');
if (
  sw.includes('__WB_MANIFEST') ||
  !sw.includes('SKIP_WAITING') ||
  !sw.includes('version.json') ||
  !sw.includes('index.html')
)
  throw new Error('Invalid worker build');
const js = (
  await Promise.all(files.filter((f) => f.endsWith('.js')).map((f) => readFile(f, 'utf8')))
).join('\n');
if (!js.includes(env.VITE_SUPABASE_URL) || !js.includes(env.VITE_SUPABASE_PUBLISHABLE_KEY))
  throw new Error('Public cloud config not bundled');
const sql = await readFile('supabase/migrations/202610250001_sync.sql');
const sqlHash = createHash('sha256').update(sql).digest('hex');
if (sqlHash !== '4d3fe2a86865943eb9bc247b23f8630b9da7b96ed30c7bd8ddc688edc4a1b322')
  throw new Error('Stage 7 migration changed unexpectedly');
console.log(
  `Release verified: ${files.length} public files, opaque icons, relative scope, injected worker, public Supabase configuration; SQL unchanged.`,
);
console.log(
  `Total static bytes: ${(await Promise.all(files.map((f) => stat(f)))).reduce((n, s) => n + s.size, 0)}`,
);
