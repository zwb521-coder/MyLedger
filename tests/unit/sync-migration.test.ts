import { it, expect } from 'vitest';
import { openDB } from 'idb';
import { ledgerFixture, completeFixture } from './stage6-helpers';
import { openLedgerDatabase } from '../../src/infrastructure/storage/database';
import { LedgerRepository } from '../../src/infrastructure/storage/repository';
import { createBackup, dataStores } from '../../src/domain/backup';

it('真实v6九表含周期付款、退款、审计历史与安全副本升级v7逐行不变，仅增加同步元数据', async () => {
  const seed = await ledgerFixture();
  await completeFixture(seed.repo);
  const before = await seed.repo.backupData();
  seed.db.close();
  const name = `sync-v6-${crypto.randomUUID()}`,
    legacy = await openDB(name, 6, {
      upgrade(db) {
        for (const store of [
          ...dataStores.filter((s) => s !== 'monthlyRates'),
          'monthlyReports',
          'safetyBackups',
        ])
          db.createObjectStore(store, { keyPath: store === 'appSettings' ? 'key' : 'id' });
      },
    });
  for (const store of dataStores.filter((s) => s !== 'monthlyRates'))
    for (const row of before[store]) await legacy.put(store, row);
  const safety = {
    id: 'pre-upgrade',
    createdAt: new Date().toISOString(),
    json: JSON.stringify(createBackup(before)),
  };
  await legacy.put('safetyBackups', safety);
  legacy.close();
  const db = await openLedgerDatabase(name);
  try {
    expect(db.version).toBe(8);
    expect(db.objectStoreNames).toHaveLength(14);
    const after = await new LedgerRepository(db).backupData();
    expect({ ...after, monthlyRates: [] }).toEqual(before);
    expect(after.monthlyRates[0].rate).toBe('1.7');
    expect(await db.getAll('safetyBackups')).toEqual([safety]);
    expect(await db.getAll('syncQueue')).toHaveLength(1);
    expect(await db.getAll('syncFlight')).toEqual([]);
    expect(await db.getAll('syncShadow')).toEqual([]);
    expect(await db.get('syncMeta', 'state')).toMatchObject({
      ownerId: null,
      ledgerId: null,
      cursor: 0,
      lastSyncedAt: null,
    });
  } finally {
    db.close();
  }
});
