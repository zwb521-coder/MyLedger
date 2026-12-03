import { build } from 'vite';
// Never use real cloud credentials in local UI tests.
await build({
  mode: 'isolated-test',
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(''),
    'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(''),
  },
  build: { outDir: 'dist-test' },
});
