import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBObjectStore } from 'fake-indexeddb';
import { openDB } from 'idb';
import { ledgerFixture, completeFixture, expense } from './stage6-helpers';
import { LedgerRepository } from '../../src/infrastructure/storage/repository';
import { openLedgerDatabase } from '../../src/infrastructure/storage/database';
import type { Database } from '../../src/infrastructure/storage/database';
import {
  aggregateAnalytics,
  analyticsSeries,
  monthlyReport,
  statisticsIndex,
} from '../../src/domain/analytics';
import {
  canonical,
  createBackup,
  dataStores,
  mergePreview,
  parseBackup,
  validateBackupData,
} from '../../src/domain/backup';
import { changedRecords, recordsData, syncRecords } from '../../src/infrastructure/sync/codec';
const connections: Database[] = [];
afterEach(() => {
  connections.splice(0).forEach((db) => db.close());
  vi.restoreAllMocks();
  vi.useRealTimers();
});
async function fixture() {
  const value = await ledgerFixture();
  connections.push(value.db);
  return value;
}
describe('月度汇率的真实存储和独立统计', () => {
  it('只有本月按时间最新的换汇更新月度汇率；历史补录、更早记录、备注编辑不覆盖', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T08:00:00Z'));
    const { repo, db } = await fixture();
    await repo.settings({ assetRate: '3' });
    await repo.saveMonthlyRate('2026-11', '1.66', 0);
    await repo.saveMonthlyRate('2026-12', '1.6', 0);
    const fx = (date: string, receivedAmount: string) =>
      expense({
        type: 'exchange',
        toAccountId: 'c',
        categoryId: '',
        amount: '100',
        receivedAmount,
        localDateTime: date,
      });
    await repo.saveTransaction('latest', fx('2026-12-02T12:00', '170'));
    expect((await db.get('monthlyRates', '2026-12'))?.rate).toBe('1.7');
    expect((await repo.snapshot()).settings.assetRate).toBe('3');
    await repo.saveTransaction('earlier', fx('2026-12-01T12:00', '150'));
    await repo.saveTransaction('past', fx('2026-11-15T12:00', '180'));
    expect((await db.get('monthlyRates', '2026-11'))?.rate).toBe('1.66');
    expect((await db.get('monthlyRates', '2026-12'))?.rate).toBe('1.7');
    await repo.saveMonthlyRate('2026-12', '1.61', 2);
    await repo.saveTransaction('latest', { ...fx('2026-12-02T12:00', '170'), note: '只改备注' }, 1);
    expect((await db.get('monthlyRates', '2026-12'))?.rate).toBe('1.61');
    await repo.saveTransaction('new-latest', fx('2026-12-03T12:00', '175'));
    const count = await db.count('syncQueue');
    await repo.saveTransaction('new-latest', fx('2026-12-03T12:00', '175'));
    expect(await db.count('syncQueue')).toBe(count);
    expect((await db.get('monthlyRates', '2026-12'))?.rate).toBe('1.75');
  });
  it('换汇与月汇率同事务，汇率写入失败时资金流水和队列全部回滚', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T08:00:00Z'));
    const { repo } = await fixture(),
      before = await repo.backupData();
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (this.name === 'monthlyRates') throw new DOMException('full', 'QuotaExceededError');
      return put.apply(this, args);
    });
    await expect(
      repo.saveTransaction(
        'failed',
        expense({
          type: 'exchange',
          toAccountId: 'c',
          categoryId: '',
          receivedAmount: '170',
          localDateTime: '2026-12-03T12:00',
        }),
      ),
    ).rejects.toThrow();
    expect(await repo.backupData()).toEqual(before);
  });
  it('新月独立复制上月，修改当前资产汇率不重写已初始化月份，重复刷新不增加队列', async () => {
    const { repo, db } = await fixture();
    await repo.saveMonthlyRate('2026-11', '1.66', 0);
    await repo.refreshMonthlyRates('2026-12-01');
    expect((await db.get('monthlyRates', '2026-12'))?.rate).toBe('1.66');
    expect((await db.get('monthlyRates', '2026-12'))?.source).toBe('carried');
    await repo.saveTransaction('nov', expense({ localDateTime: '2026-11-01T12:00' }));
    await repo.refreshMonthlyRates('2026-12-01');
    await repo.settings({ assetRate: '2' });
    await repo.saveMonthlyRate('2026-12', '1.6', 1);
    const before = await db.count('syncQueue');
    await repo.refreshMonthlyRates('2026-12-02');
    expect(await db.count('syncQueue')).toBe(before);
    expect((await db.get('monthlyRates', '2026-11'))?.rate).toBe('1.66');
    expect((await db.get('monthlyRates', '2026-12'))?.rate).toBe('1.6');
  });
  it('云端旧账本首次下载后初始化尚未保存的月份，缺少参考汇率时保持未设置', async () => {
    const { repo, db } = await fixture();
    await repo.saveTransaction('past', expense());
    await repo.refreshMonthlyRates('2026-12-01');
    expect((await db.get('monthlyRates', '2024-10'))?.rate).toBe('1.7');
    await repo.settings({ assetRate: '9' });
    await repo.refreshMonthlyRates('2026-12-01');
    expect((await db.get('monthlyRates', '2024-10'))?.rate).toBe('1.7');
  });
  it('每月独立保存，只有对应月份入队，旧编辑拒绝且交易/账户不被改写', async () => {
    const { repo, db } = await fixture();
    await completeFixture(repo);
    const before = await repo.backupData();
    await repo.saveMonthlyRate('2026-11', '1.660000', 0);
    await repo.saveMonthlyRate('2026-12', '1.60', 0);
    const a = await repo.backupData();
    expect(changedRecords(before, a).map((r) => r.key)).toEqual(['rate:2026-11', 'rate:2026-12']);
    await repo.saveMonthlyRate('2026-12', '1.7', 1);
    const b = await repo.backupData();
    expect(b.monthlyRates.find((r) => r.month === '2026-11')?.rate).toBe('1.66');
    expect(changedRecords(a, b).map((r) => r.key)).toEqual(['rate:2026-12']);
    await expect(repo.saveMonthlyRate('2026-12', '1.8', 1)).rejects.toThrow('已在其他页面修改');
    for (const store of dataStores.filter((s) => s !== 'monthlyRates'))
      expect(b[store]).toEqual(before[store]);
    expect(
      (await db.getAll('syncQueue')).sort((a, b) => a.sequence - b.sequence).at(-1)?.changes[0].body
        .monthlyRates?.[0].rate,
    ).toBe('1.7');
  });
  it('两月分别折算后相加，当前资产汇率及逐笔历史汇率不改统计，改某月仅更新该月及年度', async () => {
    const { repo } = await fixture();
    await repo.saveTransaction(
      'nov',
      expense({ localDateTime: '2026-11-01T12:00', statisticsRate: '9' }),
    );
    await repo.saveTransaction(
      'dec',
      expense({ localDateTime: '2026-12-01T12:00', statisticsRate: '8' }),
    );
    await repo.saveMonthlyRate('2026-11', '1.66', 0);
    await repo.saveMonthlyRate('2026-12', '1.6', 0);
    const state = await repo.snapshot();
    const index = statisticsIndex(state.transactions, 'CNY', state.settings, state.monthlyRates);
    expect(aggregateAnalytics(index, '2026-01-01', '2026-12-31').netExpense).toBe('32600');
    await repo.settings({ assetRate: '20', statisticsBasis: 'historical' });
    const next = await repo.snapshot();
    expect(
      aggregateAnalytics(
        statisticsIndex(next.transactions, 'CNY', next.settings, next.monthlyRates),
        '2026-01-01',
        '2026-12-31',
      ).netExpense,
    ).toBe('32600');
    await repo.saveMonthlyRate('2026-12', '1.7', 1);
    const last = await repo.snapshot(),
      changed = statisticsIndex(last.transactions, 'CNY', last.settings, last.monthlyRates);
    expect(aggregateAnalytics(changed, '2026-11-01', '2026-11-30').netExpense).toBe('16600');
    const months = analyticsSeries(changed, '2026-01-01', '2026-12-31', true);
    expect(months.reduce((n, m) => n + BigInt(m.summary.netExpense), 0n)).toBe(33600n);
    expect(monthlyReport(changed, '2026-11').current.netExpense).toBe('16600');
    expect(monthlyReport(changed, '2026-12').current.netExpense).toBe('17000');
  });
  it('缺月度汇率时不偷偷用当前汇率；跨月退款用到账月；微额舍入全年等于月合计', async () => {
    const { repo } = await fixture();
    await repo.saveTransaction('expense', expense({ localDateTime: '2026-11-01T12:00' }));
    await repo.saveTransaction(
      'refund',
      expense({
        type: 'refund',
        amount: '100',
        refundSourceAmount: '100',
        refundOfTransactionId: 'expense',
        localDateTime: '2026-12-01T12:00',
      }),
    );
    await repo.saveMonthlyRate('2026-11', '1.66', 0);
    let s = await repo.snapshot(),
      i = statisticsIndex(s.transactions, 'CNY', s.settings, s.monthlyRates);
    expect(aggregateAnalytics(i, '2026-12-01', '2026-12-31').missing).toEqual(['refund']);
    await repo.saveMonthlyRate('2026-12', '1.6', 0);
    s = await repo.snapshot();
    i = statisticsIndex(s.transactions, 'CNY', s.settings, s.monthlyRates);
    expect(aggregateAnalytics(i, '2026-12-01', '2026-12-31').refunds).toBe('16000');
    expect(aggregateAnalytics(i, '2026-01-01', '2026-12-31').netExpense).toBe('600');
  });
  it('备份保留各月汇率、旧备份仍可读取、按月合并冲突且新设备解码一致', async () => {
    const { repo } = await fixture();
    await repo.saveMonthlyRate('2026-11', '1.66', 0);
    const before = await repo.backupData(),
      backup = createBackup(before);
    expect(backup.schemaVersion).toBe(7);
    expect(parseBackup(JSON.stringify(backup)).data.monthlyRates).toEqual(before.monthlyRates);
    const legacy = structuredClone(backup);
    legacy.schemaVersion = 6;
    delete (legacy.data as Partial<typeof legacy.data>).monthlyRates;
    expect(parseBackup(JSON.stringify(legacy)).data.monthlyRates).toEqual([]);
    await repo.saveMonthlyRate('2026-11', '1.7', 1);
    await repo.saveMonthlyRate('2026-12', '1.6', 0);
    const after = await repo.backupData(),
      preview = mergePreview(before, after);
    expect(preview.conflicts.map((c) => c.key)).toContain('rate:2026-11');
    expect(preview.candidate.monthlyRates.find((r) => r.month === '2026-12')?.rate).toBe('1.6');
    const decoded = recordsData(syncRecords(after), after.appSettings[0]);
    validateBackupData(decoded);
    expect(decoded.monthlyRates).toEqual(after.monthlyRates);
    const bad = structuredClone(after);
    bad.monthlyRates[0].rate = '-1';
    expect(() => validateBackupData(bad)).toThrow();
  });
  it('v7升级保留业务行和待上传队列，优先恢复已收到的云端月汇率而不重新估算覆盖', async () => {
    const { repo } = await fixture();
    await completeFixture(repo);
    await repo.saveTransaction('november', expense({ localDateTime: '2024-11-01T12:00' }));
    await repo.saveTransaction('december', expense({ localDateTime: '2024-12-01T12:00' }));
    const before = await repo.backupData(),
      name = `rates-v7-${crypto.randomUUID()}`;
    const old = await openDB(name, 7, {
      upgrade(db) {
        for (const store of [
          ...dataStores.filter((s) => s !== 'monthlyRates'),
          'monthlyReports',
          'safetyBackups',
          'syncMeta',
          'syncQueue',
          'syncFlight',
          'syncShadow',
        ])
          db.createObjectStore(store, {
            keyPath:
              store === 'appSettings' || store === 'syncShadow' || store === 'syncMeta'
                ? 'key'
                : 'id',
          });
      },
    });
    for (const store of dataStores.filter((s) => s !== 'monthlyRates'))
      for (const row of before[store]) await old.put(store, row);
    await old.put('syncMeta', {
      key: 'state',
      deviceId: 'old-device',
      ownerId: 'owner',
      ledgerId: 'ledger',
      cursor: 7,
      localSequence: 2,
      lastSyncedAt: null,
    });
    await old.put('syncQueue', {
      id: 'pending',
      sequence: 2,
      createdAt: new Date().toISOString(),
      changes: [],
    });
    const cloudRate = {
      id: '2024-10',
      month: '2024-10',
      rate: '1.55',
      source: 'manual',
      version: 2,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    };
    await old.put('syncShadow', {
      key: 'rate:2024-10',
      kind: 'rate',
      id: '2024-10',
      serverVersion: 3,
      body: { monthlyRates: [cloudRate] },
    });
    old.close();
    const db = await openLedgerDatabase(name);
    connections.push(db);
    const after = await new LedgerRepository(db).backupData();
    for (const store of dataStores.filter((s) => s !== 'monthlyRates'))
      expect(canonical(after[store])).toBe(canonical(before[store]));
    expect(after.monthlyRates[0]).toEqual(cloudRate);
    expect(after.monthlyRates.slice(1)).toMatchObject([
      { month: '2024-11', rate: '1.7', source: 'initial' },
      { month: '2024-12', rate: '1.7', source: 'initial' },
    ]);
    expect(await db.get('syncQueue', 'pending')).toMatchObject({ sequence: 2 });
    expect(await db.get('syncMeta', 'state')).toMatchObject({
      ownerId: 'owner',
      ledgerId: 'ledger',
      cursor: 7,
      localSequence: 4,
    });
    const queue = (await db.getAll('syncQueue')).sort((a, b) => a.sequence - b.sequence);
    expect(queue).toHaveLength(3);
    expect(queue.slice(1).map((op) => op.changes.map((r) => r.key))).toEqual([
      ['rate:2024-11'],
      ['rate:2024-12'],
    ]);
  });
});
