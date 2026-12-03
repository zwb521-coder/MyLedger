import { readFileSync } from 'node:fs';
const values = Object.fromEntries(
  readFileSync('.env.development.local', 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('='))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i), l.slice(i + 1).trim()];
    }),
);
const base = values.VITE_SUPABASE_URL,
  key = values.VITE_SUPABASE_PUBLISHABLE_KEY;
if (!base || !key?.startsWith('sb_publishable_')) throw new Error('Public Supabase config missing');
const tables = [
  'qj_ledgers',
  'qj_entities',
  'qj_changes',
  'qj_receipts',
  'qj_accounts',
  'qj_entries',
  'qj_transactions',
  'qj_categories',
  'qj_budgets',
  'qj_budget_categories',
  'qj_rules',
  'qj_occurrences',
  'qj_settings',
];
for (const path of [
  '/auth/v1/health',
  '/rest/v1/rpc/qj_ensure_ledger',
  ...tables.map((t) => `/rest/v1/${t}?select=*&limit=1`),
]) {
  const result = await fetch(base + path, {
    method: path.includes('rpc') ? 'POST' : 'GET',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    ...(path.includes('rpc') ? { body: '{}' } : {}),
    signal: AbortSignal.timeout(15000),
  });
  process.stdout.write(`${path}: HTTP ${result.status}\n`);
  if (path.startsWith('/rest/') && ![401, 403].includes(result.status)) process.exitCode = 1;
  if (path.includes('rpc') && result.status === 404)
    process.stdout.write('Stage 7 migration has not been installed on this project.\n');
}
