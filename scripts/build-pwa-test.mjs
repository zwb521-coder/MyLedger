import { build } from 'vite';
// Distinct public build IDs exercise actual browser worker upgrades.
for (const version of ['a', 'b', 'c']) {
  process.env.MYLEDGER_BUILD_ID = `pwa-isolated-${version}`;
  await build({
    mode: 'isolated-test',
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(''),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(''),
    },
    build: { outDir: `dist-pwa-${version}` },
  });
}
