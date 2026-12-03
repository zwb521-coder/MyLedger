import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { ledgerFixture, completeFixture, expense, recurring } from './stage6-helpers';
import { openLedgerDatabase } from '../../src/infrastructure/storage/database';
import type { Database } from '../../src/infrastructure/storage/database';
import { LedgerRepository } from '../../src/infrastructure/storage/repository';
import { SyncStore } from '../../src/infrastructure/sync/store';
import { SyncService } from '../../src/infrastructure/sync/service';
import type { SyncPhase } from '../../src/infrastructure/sync/service';
import type {
  CloudLedger,
  CloudPage,
  CloudRecord,
  CloudTransport,
  SyncFlight,
} from '../../src/infrastructure/sync/models';
import { canonical, createBackup, mergePreview, validateBackupData } from '../../src/domain/backup';
import { recordsData, syncRecords } from '../../src/infrastructure/sync/codec';
import { assetSummary } from '../../src/domain/accounts';
import { writeLedger } from '../../src/infrastructure/storage/write-ledger';
import {
  claimLegacy,
  legacySources,
  logoutArchive,
  clearOwnedCache,
} from '../../src/infrastructure/sync/migration';

const uid = '11111111-1111-4111-8111-111111111111',
  other = '22222222-2222-4222-8222-222222222222';
let pg: PGlite;
const connections: Database[] = [];
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(
    `create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;insert into auth.users values('${uid}'),('${other}');`,
  );
  await pg.exec(readFileSync('supabase/migrations/202610250001_sync.sql', 'utf8'));
  await pg.exec(readFileSync('supabase/migrations/202612030001_monthly_rates.sql', 'utf8'));
}, 60000);
beforeEach(async () => {
  await pg.exec('reset role;truncate public.qj_ledgers cascade;');
});
afterEach(() => {
  connections.splice(0).forEach((db) => db.close());
});
afterAll(async () => {
  await pg.close();
});
// The network fault switches wrap actual PostgreSQL RPC calls. No financial,
// persistence, server-CAS or permission behavior is mocked in this transport.
class PgCloud implements CloudTransport {
  offline = false;
  loseReply = false;
  pushes = 0;
  recordReads = 0;
  pulls = 0;
  async query<T>(sql: string, args: unknown[] = []) {
    if (this.offline) throw new Error('network offline');
    await pg.exec('reset role;set role authenticated;');
    await pg.query("select set_config('request.jwt.claim.sub',$1,false)", [uid]);
    return (await pg.query<{ v: T }>(sql, args)).rows[0].v;
  }
  ledger() {
    return this.query<CloudLedger>('select qj_ensure_ledger() v');
  }
  async records(id: string, after: string, limit: number) {
    this.recordReads++;
    return this.query<CloudRecord[]>(
      `select coalesce(jsonb_agg(jsonb_build_object('key',entity_key,'kind',kind,'id',entity_id,'body',body,'serverVersion',server_version) order by entity_key),'[]') v from(select * from qj_entities where ledger_id=$1 and entity_key>$2 order by entity_key limit $3) s`,
      [id, after, limit],
    );
  }
  pull(id: string, cursor: number, limit: number) {
    this.pulls++;
    return this.query<CloudPage>('select qj_pull($1,$2,$3) v', [id, cursor, limit]);
  }
  async push(id: string, f: SyncFlight) {
    this.pushes++;
    const result = await this.query<Awaited<ReturnType<CloudTransport['push']>>>(
      'select qj_push($1,$2,$3::jsonb) v',
      [id, f.id, JSON.stringify(f.changes)],
    );
    if (this.loseReply) {
      this.loseReply = false;
      throw new Error('response lost after commit');
    }
    return result;
  }
}
async function device(seed = false) {
  const d = seed
    ? await ledgerFixture()
    : { db: await openLedgerDatabase(`sync-${crypto.randomUUID()}`), repo: null };
  const db = d.db,
    repo = d.repo ?? new LedgerRepository(db);
  connections.push(db);
  const cloud = new PgCloud(),
    store = new SyncStore(db, uid);
  let phase: SyncPhase = 'local',
    error = '';
  const service = new SyncService(store, cloud, (p, e) => {
    phase = p;
    error = e ?? '';
  });
  return {
    db,
    repo,
    cloud,
    store,
    service,
    get phase() {
      return phase;
    },
    get error() {
      return error;
    },
  };
}
type Device = Awaited<ReturnType<typeof device>>;
async function initialize(d: Device, upload: boolean) {
  const s = await d.service.snapshot();
  await d.store.initialize(s.ledger, s.records, await d.store.localToken(), upload);
  await d.service.sync();
  expect(d.phase, d.error).toBe('synced');
}
async function pair(full = true) {
  const a = await device(true);
  if (full) await completeFixture(a.repo);
  await initialize(a, true);
  const b = await device();
  await initialize(b, false);
  return { a, b };
}
async function same(a: Device, b: Device) {
  const da = await a.store.data(),
    db = await b.store.data();
  validateBackupData(da);
  validateBackupData(db);
  expect(assetSummary(da.accounts, da.ledgerEntries)).toEqual(
    assetSummary(db.accounts, db.ledgerEntries),
  );
  const clean = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(clean).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .filter(
                ([key]) => !['version', 'updatedAt', 'hideAmounts', 'themeMode'].includes(key),
              )
              .map(([key, v]) => [key, clean(v)]),
          )
        : value;
  expect(clean(syncRecords(da))).toEqual(clean(syncRecords(db)));
}
async function edit(d: Device, id: string, amount: string) {
  const t = (await d.repo.snapshot()).transactions.find((t) => t.id === id)!;
  await d.repo.saveTransaction(
    id,
    expense({ amount, type: t.type, categoryId: t.categoryId ?? 'expense-0' }),
    t.version,
  );
}

describe('IndexedDB 同事务 outbox + 真正 PostgreSQL 双设备同步', () => {
  it('空本机下载预览后新增数据时拒绝覆盖，即使错误调用传入新token也保留队列', async () => {
    const { a } = await pair(false),
      b = await device();
    const remote = await b.service.snapshot(),
      token = await b.store.localToken();
    await b.repo.create('new-local', {
      name: '预览后新增',
      type: 'bank',
      currency: 'MYR',
      openingAmount: '5',
      openingDate: '2024-01-01',
    });
    await expect(b.store.initialize(remote.ledger, remote.records, token, false)).rejects.toThrow(
      '发生变化',
    );
    await expect(
      b.store.initialize(remote.ledger, remote.records, await b.store.localToken(), false),
    ).rejects.toThrow('不能直接下载覆盖');
    expect((await b.repo.snapshot()).accounts[0].id).toBe('new-local');
    expect((await b.store.state()).pending).toBe(1);
    await a.service.sync();
  });
  it('不同ID并发退款总额超过原消费时安全冲突，选择云端仍保留无关新增交易', async () => {
    const { a, b } = await pair(false);
    await a.repo.saveTransaction('purchase', expense({ amount: '100' }));
    await a.service.sync();
    await b.service.sync();
    for (const [d, id] of [
      [a, 'refund-a'],
      [b, 'refund-b'],
    ] as const)
      await d.repo.saveTransaction(
        id,
        expense({
          type: 'refund',
          amount: '60',
          refundSourceAmount: '60',
          refundOfTransactionId: 'purchase',
          localDateTime: '2024-10-16T12:00',
        }),
      );
    await b.repo.create('offline-account', {
      name: '离线新账户',
      type: 'bank',
      currency: 'MYR',
      openingAmount: '10',
      openingDate: '2024-01-01',
    });
    await b.repo.saveTransaction(
      'independent-new',
      expense({ amount: '5', accountId: 'offline-account' }),
    );
    await a.service.sync();
    await b.service.sync();
    expect(b.phase).toBe('conflict');
    const remote = await b.service.snapshot();
    await b.store.resolve(
      remote.records,
      remote.ledger.revision,
      false,
      await b.store.localToken(),
    );
    await b.service.sync();
    await a.service.sync();
    await same(a, b);
    const ids = (await b.repo.snapshot()).transactions.map((t) => t.id);
    expect(ids).toContain('independent-new');
    expect(ids).toContain('refund-a');
    expect(ids).not.toContain('refund-b');
  });
  it('超过单页游标的下载逐页提交，旧事件不回退刚取得的更新ACK', async () => {
    const { a, b } = await pair(false);
    for (let n = 0; n < 52; n++) {
      await a.repo.saveTransaction(`page-${n}`, expense({ amount: '1' }));
      await a.service.sync();
    }
    await b.service.sync();
    expect(b.phase, b.error).toBe('synced');
    expect(b.cloud.pulls).toBeGreaterThanOrEqual(3);
    expect((await b.store.state()).meta.cursor).toBe(53);
    await same(a, b);
  });
  it('退出档案包含未上传业务与安全副本；陈旧备份拒绝清理，新档案清理仅指定账本', async () => {
    const d = await device(true),
      otherDevice = await device(true);
    await d.repo.saveTransaction('pending', expense());
    const archive = await logoutArchive(d.db, uid);
    expect(archive.output.sync?.pendingEntityKeys).toContain('transaction:pending');
    expect(JSON.stringify(archive.output)).not.toContain('access_token');
    await d.repo.saveTransaction('later', expense());
    await expect(clearOwnedCache(d.db, uid, archive)).rejects.toThrow('已变化');
    expect((await d.repo.snapshot()).transactions).toHaveLength(2);
    const next = await logoutArchive(d.db, uid);
    await clearOwnedCache(d.db, uid, next);
    expect((await d.repo.snapshot()).accounts).toHaveLength(0);
    expect((await otherDevice.repo.snapshot()).accounts).toHaveLength(3);
  });
  it('不完整ACK保留原flight和全部队列，连续错误也不丢本机交易', async () => {
    const { a } = await pair(false);
    await a.repo.saveTransaction('pending', expense());
    const f = (await a.store.prepare())!;
    await expect(a.store.ack(f, [])).rejects.toThrow('不完整');
    expect((await a.store.state()).flight?.id).toBe(f.id);
    expect((await a.store.state()).pending).toBe(1);
    await a.service.sync();
    expect(a.phase, a.error).toBe('synced');
  });
  it('首次完整上传、空设备下载、日常仅增量拉取，余额/预算/退款/周期一致', async () => {
    const { a, b } = await pair();
    await same(a, b);
    const reads = b.cloud.recordReads;
    await a.repo.saveTransaction('new', expense({ amount: '18' }));
    await a.service.sync();
    await b.service.sync();
    await same(a, b);
    expect(b.cloud.recordReads).toBe(reads);
    expect((await b.store.state()).pending).toBe(0);
  });
  it('云端为空时上传中断不覆盖本机；服务端已提交丢回执，刷新后同ID重试只入账一次', async () => {
    const a = await device(true);
    await a.repo.saveTransaction('unique', expense());
    const s = await a.service.snapshot();
    await a.store.initialize(s.ledger, [], await a.store.localToken(), true);
    a.cloud.loseReply = true;
    await a.service.sync();
    expect(a.phase).toBe('failed');
    const f = (await a.store.state()).flight!;
    expect((await a.repo.snapshot()).transactions).toHaveLength(1);
    const restarted = new SyncService(new SyncStore(a.db, uid), a.cloud, () => {});
    await restarted.sync();
    expect((await a.store.state()).flight).toBeUndefined();
    expect((await pg.query('select * from qj_changes')).rows).toHaveLength(1);
    expect(f.id).toBeTruthy();
    expect((await pg.query('select * from qj_transactions')).rows).toHaveLength(1);
  });
  it('离线收入/支出/转账/换汇先完整保存，联网自动补传与不同ID并行新增合并', async () => {
    const { a, b } = await pair(false);
    a.cloud.offline = true;
    for (const [id, input] of [
      ['in', expense({ type: 'income', categoryId: 'income-0', amount: '20' })],
      ['out', expense({ amount: '3' })],
      ['move', expense({ type: 'transfer', toAccountId: 'b', amount: '12' })],
      ['fx', expense({ type: 'exchange', toAccountId: 'c', amount: '10', receivedAmount: '17' })],
    ] as const)
      await a.repo.saveTransaction(id, input);
    await a.service.sync();
    expect((await a.store.state()).pending).toBe(4);
    expect((await a.repo.snapshot()).transactions).toHaveLength(4);
    await b.repo.saveTransaction('other-id', expense({ amount: '4' }));
    await b.service.sync();
    a.cloud.offline = false;
    await a.service.sync();
    await b.service.sync();
    expect(a.phase, a.error).toBe('synced');
    await same(a, b);
    expect((await a.repo.snapshot()).transactions).toHaveLength(5);
  });
  it.each([true, false])(
    '同一交易冲突由用户选择 keepLocal=%s；独立新增保留，暂缓不改账本',
    async (keepLocal) => {
      const { a, b } = await pair(false);
      await a.repo.saveTransaction('lunch', expense({ amount: '15' }));
      await a.service.sync();
      await b.service.sync();
      await edit(a, 'lunch', '20');
      await edit(b, 'lunch', '18');
      await b.repo.saveTransaction('independent', expense({ amount: '5' }));
      await a.service.sync();
      await b.service.sync();
      expect(b.phase).toBe('conflict');
      const before = await b.store.localToken();
      await b.service.sync();
      expect(await b.store.localToken()).toBe(before);
      const remote = await b.service.snapshot();
      await b.store.resolve(remote.records, remote.ledger.revision, keepLocal, before);
      await b.service.sync();
      await a.service.sync();
      expect(b.phase, b.error).toBe('synced');
      await same(a, b);
      const tx = (await a.repo.snapshot()).transactions;
      expect(tx.find((t) => t.id === 'lunch')?.amountMinor).toBe(keepLocal ? '1800' : '2000');
      expect(tx.some((t) => t.id === 'independent')).toBe(true);
    },
  );
  it('删除与离线修改冲突不复活墓碑，选择云端接收删除；后续增量继续', async () => {
    const { a, b } = await pair(false);
    await a.repo.saveTransaction('lunch', expense());
    await a.service.sync();
    await b.service.sync();
    await edit(b, 'lunch', '18');
    const t = (await a.repo.snapshot()).transactions[0];
    await a.repo.deleteTransaction(t.id, t.version);
    await a.service.sync();
    await b.service.sync();
    expect(b.phase).toBe('conflict');
    const remote = await b.service.snapshot();
    await expect(
      b.store.resolve(remote.records, remote.ledger.revision, true, await b.store.localToken()),
    ).rejects.toThrow('不能恢复旧交易');
    expect((await b.store.state()).meta.conflict).toBeTruthy();
    await b.store.resolve(
      remote.records,
      remote.ledger.revision,
      false,
      await b.store.localToken(),
    );
    await b.service.sync();
    expect((await b.repo.snapshot()).transactions.filter((t) => !t.deletedAt)).toHaveLength(0);
    expect((await b.db.get('transactions', 'lunch'))?.deletedAt).toBeTruthy();
    await same(a, b);
  });
  it('费用、退款及周期确认通过同一云事务，重复确认不生成第二次扣款', async () => {
    const { a, b } = await pair(false);
    await a.repo.saveRecurring('rule', recurring(), 0);
    await a.service.sync();
    await b.service.sync();
    await a.repo.resolveOccurrence(
      'rule',
      '2024-10-15',
      'confirm',
      expense({ amount: '40', categoryId: 'expense-8', localDateTime: '2024-10-18T12:00' }),
    );
    await b.repo.resolveOccurrence(
      'rule',
      '2024-10-15',
      'confirm',
      expense({ amount: '42', categoryId: 'expense-8', localDateTime: '2024-10-18T12:00' }),
    );
    await a.service.sync();
    await b.service.sync();
    expect(b.phase).toBe('conflict');
    const remote = await b.service.snapshot();
    await b.store.resolve(
      remote.records,
      remote.ledger.revision,
      false,
      await b.store.localToken(),
    );
    await b.service.sync();
    await a.service.sync();
    await same(a, b);
    expect(
      (await pg.query('select * from qj_transactions where deleted_at is null')).rows,
    ).toHaveLength(1);
  });
  it('预算、汇率和账户状态同步，金额隐藏与手动外观设备独立', async () => {
    const { a, b } = await pair(false);
    await b.repo.settings({ hideAmounts: true, themeMode: 'dark' });
    expect((await b.store.state()).pending).toBe(0);
    await a.repo.settings({ assetRate: '1.8', defaultCurrency: 'CNY' });
    await a.repo.saveBudget({ month: '2024-10', currency: 'MYR', total: '80', categories: {} }, 0);
    const account = (await a.repo.snapshot()).accounts[0];
    await a.repo.setStatus(account.id, account.version, 'hidden');
    await a.service.sync();
    await b.service.sync();
    await same(a, b);
    const settings = (await b.repo.snapshot()).settings;
    expect(settings.hideAmounts).toBe(true);
    expect(settings.themeMode).toBe('dark');
    expect(settings.assetRate).toBe('1.8');
  });
  it('本地交易写入与队列失败共同回滚，ACK不清除提交期间的新操作', async () => {
    const { a } = await pair(false);
    await expect(
      writeLedger(a.db, async (tx) => {
        await tx.objectStore('syncMeta').delete('state');
        const acc = (await tx.objectStore('accounts').get('a'))!;
        await tx.objectStore('accounts').put({ ...acc, name: '不应保存' });
      }),
    ).rejects.toThrow('回滚');
    expect((await a.db.get('accounts', 'a'))?.name).toBe('测试a');
    await a.repo.saveTransaction('one', expense());
    const f = (await a.store.prepare())!;
    await a.repo.saveTransaction('two', expense());
    const l = await a.cloud.ledger(),
      ack = await a.cloud.push(l.id, f);
    await a.store.ack(f, ack.records);
    expect((await a.store.state()).pending).toBe(1);
    await a.service.sync();
    expect(a.phase, a.error).toBe('synced');
    expect((await pg.query('select * from qj_transactions')).rows).toHaveLength(2);
  });
  it('拉取校验失败不推进游标、不留下半页；绑定云账本禁用完整替换，合并导入进入队列', async () => {
    const { a, b } = await pair(false);
    await a.repo.saveTransaction('one', expense());
    await a.service.sync();
    const state = await b.store.state(),
      page = await b.cloud.pull(state.meta.ledgerId!, state.meta.cursor, 50);
    const invalid = structuredClone(page);
    invalid.changes[0].records[0].body.ledgerEntries = [];
    await expect(b.store.apply(invalid)).rejects.toThrow();
    expect((await b.store.state()).meta.cursor).toBe(state.meta.cursor);
    expect((await b.repo.snapshot()).transactions).toHaveLength(0);
    await b.service.sync();
    await same(a, b);
    const backup = await b.repo.exportBackup();
    await expect(
      b.repo.restoreBackup(backup, 'replace', {}, await b.store.localToken(), '替换当前账本'),
    ).rejects.toThrow('禁用');
    await a.repo.saveTransaction('extra', expense());
    const incoming = await a.repo.exportBackup();
    await b.repo.restoreBackup(incoming, 'merge', {}, await b.store.localToken());
    expect((await b.store.state()).pending).toBeGreaterThan(0);
    const exported = await b.repo.exportBackup();
    expect(exported.sync?.state).toBe('pending');
    expect(exported.sync?.pendingEntityKeys).toContain('transaction:extra');
  });
  it('两端已有数据使用真实JSON合并预览，陈旧本机预览拒绝绑定', async () => {
    const { a } = await pair(false);
    await a.repo.saveTransaction('remote', expense());
    await a.service.sync();
    const b = await device(true);
    await b.repo.saveTransaction('local', expense());
    const remote = await b.service.snapshot(),
      local = await b.store.data(),
      token = canonical(local);
    const incoming = recordsData(remote.records, local.appSettings[0]),
      m = mergePreview(local, incoming);
    expect(m.error).toBe('');
    await b.repo.restoreBackup(createBackup(incoming), 'merge', {}, token);
    await expect(b.store.initialize(remote.ledger, remote.records, token, true)).rejects.toThrow(
      '发生变化',
    );
    await b.store.initialize(remote.ledger, remote.records, await b.store.localToken(), true);
    await b.service.sync();
    await a.service.sync();
    expect(b.phase, b.error).toBe('synced');
    await same(a, b);
    expect((await a.repo.snapshot()).transactions).toHaveLength(2);
  });
  it('不同月份独立同步，同月并发进入冲突预览，保留云端不会丢失另一月份', async () => {
    const { a, b } = await pair(false);
    await a.repo.saveMonthlyRate('2026-11', '1.66', 0);
    await b.repo.saveMonthlyRate('2026-12', '1.6', 0);
    await a.service.sync();
    await b.service.sync();
    await a.service.sync();
    expect(a.phase, a.error).toBe('synced');
    expect(b.phase, b.error).toBe('synced');
    await same(a, b);
    expect((await a.repo.snapshot()).monthlyRates).toHaveLength(2);
    const av = (await a.repo.snapshot()).monthlyRates!.find((r) => r.month === '2026-11')!;
    const bv = (await b.repo.snapshot()).monthlyRates!.find((r) => r.month === '2026-11')!;
    await a.repo.saveMonthlyRate('2026-11', '1.7', av.version);
    await b.repo.saveMonthlyRate('2026-11', '1.8', bv.version);
    await a.service.sync();
    await b.service.sync();
    expect(b.phase).toBe('conflict');
    const remote = await b.service.snapshot();
    await b.store.resolve(
      remote.records,
      remote.ledger.revision,
      false,
      await b.store.localToken(),
    );
    await b.service.sync();
    await a.service.sync();
    await same(a, b);
    expect((await b.repo.snapshot()).monthlyRates!.map((r) => [r.month, r.rate])).toEqual([
      ['2026-11', '1.7'],
      ['2026-12', '1.6'],
    ]);
  });
  it('原本机迁移保留原库与安全副本，原账本归属后另一账号不可见', async () => {
    const root = await openLedgerDatabase('qingji-ledger');
    connections.push(root);
    const repo = new LedgerRepository(root);
    await repo.create('legacy', {
      name: '原本机',
      currency: 'MYR',
      type: 'cash',
      openingAmount: '25',
      openingDate: '2024-01-01',
    });
    const d = await device();
    const sources = await legacySources(uid, d.db);
    const source = sources.find((s) => s.name === 'qingji-ledger')!;
    await claimLegacy(d.db, uid, source, await d.store.localToken(), {});
    expect((await d.repo.snapshot()).accounts.some((a) => a.id === 'legacy')).toBe(true);
    expect((await root.get('accounts', 'legacy'))?.openingBalance).toBe('2500');
    expect((await root.get('syncMeta', 'state'))?.legacyClaimedBy).toBe(uid);
    const otherDevice = await device();
    expect(await legacySources(other, otherDevice.db)).toHaveLength(0);
  });
});
