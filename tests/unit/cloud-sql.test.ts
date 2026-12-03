import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { ledgerFixture, completeFixture } from './stage6-helpers';
import { syncRecords } from '../../src/infrastructure/sync/codec';
import type { SyncRecord } from '../../src/infrastructure/sync/models';
let pg: PGlite;
const a = '11111111-1111-4111-8111-111111111111',
  b = '22222222-2222-4222-8222-222222222222';
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(
    `create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$; grant usage on schema auth to authenticated,anon; grant execute on function auth.uid() to authenticated,anon; insert into auth.users values('${a}'),('${b}');`,
  );
  await pg.exec(readFileSync('supabase/migrations/202610250001_sync.sql', 'utf8'));
}, 60000);
afterAll(async () => {
  await pg?.close();
});
beforeEach(async () => {
  await pg.exec('reset role; truncate public.qj_ledgers cascade;');
});
async function actor(uid: string | null) {
  await pg.exec(`reset role; set role ${uid ? 'authenticated' : 'anon'};`);
  await pg.query("select set_config('request.jwt.claim.sub',$1,false)", [uid ?? '']);
}
async function ledger(uid: string) {
  await actor(uid);
  return (
    await pg.query<{ value: { id: string; ownerId: string; revision: number } }>(
      'select public.qj_ensure_ledger() value',
    )
  ).rows[0].value;
}
async function fixture() {
  const { db, repo } = await ledgerFixture();
  try {
    await completeFixture(repo);
    return syncRecords((await repo.exportBackup()).data);
  } finally {
    db.close();
  }
}
async function push(ledgerId: string, records: SyncRecord[], base = 0, op = crypto.randomUUID()) {
  return (
    await pg.query<{ value: { status: string; revision: number; message?: string } }>(
      'select public.qj_push($1,$2,$3::jsonb) value',
      [ledgerId, op, JSON.stringify(records.map((r) => ({ ...r, baseVersion: base })))],
    )
  ).rows[0].value;
}
describe('真正 PostgreSQL 引擎执行 migration、RLS 与 RPC', () => {
  it('月度汇率增量迁移保留已有业务行，并继续验证RLS、汇率格式及逐月CAS', async () => {
    const records = await fixture(),
      l = await ledger(a);
    expect((await push(l.id, records)).status).toBe('ok');
    const before = await pg.query('select id,data from public.qj_transactions order by id');
    await pg.exec('reset role;');
    await pg.exec(readFileSync('supabase/migrations/202612030001_monthly_rates.sql', 'utf8'));
    await actor(a);
    expect((await pg.query('select id,data from public.qj_transactions order by id')).rows).toEqual(
      before.rows,
    );
    const rate: SyncRecord = {
      key: 'rate:2026-11',
      kind: 'rate',
      id: '2026-11',
      body: {
        monthlyRates: [
          {
            id: '2026-11',
            month: '2026-11',
            rate: '1.66',
            source: 'manual',
            version: 1,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            deletedAt: null,
          },
        ],
      },
    };
    expect((await push(l.id, [rate])).status).toBe('ok');
    const bad = structuredClone(rate);
    bad.body.monthlyRates![0].rate = '0';
    expect((await push(l.id, [bad], 1)).status).toBe('conflict');
    expect((await push(l.id, [rate])).status).toBe('conflict');
    await actor(b);
    expect(
      (await pg.query("select * from public.qj_entities where kind='rate'")).rows,
    ).toHaveLength(0);
    await expect(push(l.id, [rate], 1)).rejects.toThrow('denied');
  });
  it('迁移可执行，A完整账本原子入库，包含费用/退款/周期并有服务端游标', async () => {
    const records = await fixture(),
      l = await ledger(a);
    const result = await push(l.id, records);
    expect(result.status, result.message).toBe('ok');
    expect(result.revision).toBe(1);
    expect((await pg.query('select * from public.qj_accounts')).rows).toHaveLength(3);
    expect((await pg.query('select * from public.qj_transactions')).rows).toHaveLength(6);
    expect(
      (await pg.query("select * from public.qj_occurrences where status='confirmed'")).rows,
    ).toHaveLength(1);
  });
  it('A无法读取B账户/预算/周期，不能修改、跨账本RPC、伪造账户引用；匿名也不能读写', async () => {
    const records = await fixture(),
      lb = await ledger(b);
    expect((await push(lb.id, records)).status).toBe('ok');
    const la = await ledger(a);
    for (const table of [
      'qj_accounts',
      'qj_transactions',
      'qj_budgets',
      'qj_rules',
      'qj_occurrences',
      'qj_entries',
    ])
      expect(
        (await pg.query(`select * from public.${table} where ledger_id=$1`, [lb.id])).rows,
      ).toHaveLength(0);
    await expect(pg.query('update public.qj_transactions set amount=1')).rejects.toThrow();
    await expect(push(lb.id, records)).rejects.toThrow('denied');
    const wrong = structuredClone(records);
    wrong.find((r) => r.kind === 'account')!.body.accounts = [];
    expect((await push(la.id, wrong)).status).toBe('conflict');
    await actor(null);
    await expect(pg.query('select * from public.qj_accounts')).rejects.toThrow();
    await expect(pg.query('select public.qj_ensure_ledger()')).rejects.toThrow();
  });
  it('同一幂等ID重试不增加版本/交易，异内容重用拒绝，过期版本返回冲突', async () => {
    const records = await fixture(),
      l = await ledger(a),
      op = crypto.randomUUID();
    const result = await push(l.id, records, 0, op);
    expect(result.status, result.message).toBe('ok');
    expect(await push(l.id, records, 0, op)).toEqual(result);
    await expect(push(l.id, records.slice(0, 1), 0, op)).rejects.toThrow('reused');
    expect((await push(l.id, records)).status).toBe('conflict');
    expect((await pg.query('select * from public.qj_changes')).rows).toHaveLength(1);
  });
  it('合法更新整组交易可成功，分页服务端游标可继续，不允许前端直接写预算', async () => {
    const records = await fixture(),
      l = await ledger(a);
    expect((await push(l.id, records)).status).toBe('ok');
    const income = structuredClone(
      records.find((r) => r.body.transactions?.[0].type === 'income')!,
    );
    income.body.transactions![0].amountMinor = '60000';
    income.body.ledgerEntries![0].amountMinor = '60000';
    expect((await push(l.id, [income], 1)).status).toBe('ok');
    const page = (
      await pg.query<{ v: { revision: number; changes: { revision: number }[] } }>(
        'select public.qj_pull($1,0,1) v',
        [l.id],
      )
    ).rows[0].v;
    expect(page.revision).toBe(2);
    expect(page.changes.map((c) => c.revision)).toEqual([1]);
    const next = (
      await pg.query<{ v: { changes: { revision: number }[] } }>(
        'select public.qj_pull($1,1,1) v',
        [l.id],
      )
    ).rows[0].v;
    expect(next.changes[0].revision).toBe(2);
    await expect(pg.query('update public.qj_budgets set total=1')).rejects.toThrow();
  });
  it.each([
    'half-transfer',
    'decimal-money',
    'refund-cap',
    'cross-ledger',
    'hidden-collection',
  ] as const)('拒绝 %s 后整个批次及游标回滚', async (kind) => {
    const records = await fixture();
    const foreign = await ledger(b);
    expect((await push(foreign.id, records)).status).toBe('ok');
    const l = await ledger(a),
      broken = structuredClone(records);
    if (kind === 'half-transfer')
      broken.find((r) => r.body.transactions?.[0].type === 'transfer')!.body.ledgerEntries!.pop();
    if (kind === 'decimal-money')
      broken.find(
        (r) => r.body.transactions?.[0].type === 'expense',
      )!.body.transactions![0].amountMinor = '1.5';
    if (kind === 'refund-cap')
      broken.find(
        (r) => r.body.transactions?.[0].type === 'refund',
      )!.body.transactions![0].refundSourceMinor = '100000';
    if (kind === 'cross-ledger')
      broken.splice(0, broken.length, ...broken.filter((r) => r.kind !== 'account'));
    if (kind === 'hidden-collection')
      broken.find((r) => r.kind === 'catalog')!.body.transactions = [];
    const result = await push(l.id, broken);
    expect(result.status, result.message).toBe('conflict');
    expect((await pg.query('select * from public.qj_entities')).rows).toHaveLength(0);
    expect(
      (await pg.query<{ revision: number }>('select revision from public.qj_ledgers')).rows[0]
        .revision,
    ).toBe(0);
  });
});
