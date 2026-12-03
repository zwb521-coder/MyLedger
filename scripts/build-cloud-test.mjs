import { build } from 'vite';
// Isolated test build: never load the user's development Supabase configuration.
await build({
  mode: 'cloud-test',
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('http://127.0.0.1:4174'),
    'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(
      'sb_publishable_isolated_protocol_test',
    ),
  },
  build: { outDir: 'dist-cloud-test' },
});
