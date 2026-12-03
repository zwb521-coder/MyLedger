import { readFile, writeFile, access } from 'node:fs/promises';
const path = new URL('../.env.production.local', import.meta.url);
try {
  await access(path);
  console.log('Production config already exists; kept unchanged.');
} catch {
  if (!process.argv.includes('--copy-public-development-config'))
    throw new Error(
      'Create .env.production.local using .env.example, or explicitly copy the two public development values.',
    );
  const source = await readFile(new URL('../.env.development.local', import.meta.url), 'utf8');
  const values = Object.fromEntries(
    source
      .split(/\r?\n/)
      .filter((l) => /^VITE_SUPABASE_(URL|PUBLISHABLE_KEY)=/.test(l))
      .map((l) => {
        const i = l.indexOf('=');
        return [l.slice(0, i), l.slice(i + 1).trim()];
      }),
  );
  if (
    !values.VITE_SUPABASE_URL?.startsWith('https://') ||
    !values.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')
  )
    throw new Error('Valid public HTTPS Supabase configuration required.');
  await writeFile(
    path,
    `VITE_SUPABASE_URL=${values.VITE_SUPABASE_URL}\nVITE_SUPABASE_PUBLISHABLE_KEY=${values.VITE_SUPABASE_PUBLISHABLE_KEY}\n`,
    { flag: 'wx' },
  );
  console.log(
    'Copied only public Supabase URL and Publishable Key into ignored production config.',
  );
}
