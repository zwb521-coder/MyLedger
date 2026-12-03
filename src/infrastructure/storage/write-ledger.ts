import type { IDBPTransaction } from 'idb';
import type { Database, LedgerDatabase } from './database';
import type { BackupData } from '../../domain/backup';
import { dataStores } from '../../domain/backup';
import { newId } from '../../domain/accounts';
import { catalogData, changedRecords } from '../sync/codec';

export const writeStores = [
  ...dataStores,
  'monthlyReports',
  'safetyBackups',
  'syncMeta',
  'syncQueue',
  'syncFlight',
  'syncShadow',
] as const;
export type LedgerWrite = IDBPTransaction<
  LedgerDatabase,
  typeof writeStores extends readonly [...infer T] ? T : never,
  'readwrite'
>;
export async function readWriteData(tx: LedgerWrite): Promise<BackupData> {
  const values = await Promise.all(dataStores.map((s) => tx.objectStore(s).getAll()));
  return catalogData(
    Object.fromEntries(dataStores.map((s, i) => [s, values[i]])) as unknown as Omit<
      BackupData,
      'categories'
    >,
  );
}
/** A committed local business mutation and its durable outbox entry are inseparable. */
export async function writeLedger<T>(
  db: Database,
  work: (tx: LedgerWrite) => Promise<T>,
): Promise<T> {
  const tx = db.transaction([...writeStores], 'readwrite'),
    done = tx.done;
  void done.catch(() => undefined);
  try {
    const before = await readWriteData(tx);
    const binding = await tx.objectStore('syncMeta').get('state');
    if (
      (db.name === 'qingji-ledger' || db.name === 'qingji-ledger-guest') &&
      binding?.legacyClaimedBy
    )
      throw new Error('原本机账本已归属登录账号并锁定，请使用所属账号账本继续记账。');
    const result = await work(tx);
    const changes = changedRecords(before, await readWriteData(tx));
    if (changes.length) {
      const meta = await tx.objectStore('syncMeta').get('state');
      if (!meta) throw new Error('同步队列元信息缺失，操作已回滚。');
      const groups = changes.every((r) => r.kind === 'rate') ? changes.map((r) => [r]) : [changes];
      let sequence = meta.localSequence ?? 0;
      for (const group of groups)
        await tx.objectStore('syncQueue').add({
          id: newId(),
          sequence: ++sequence,
          createdAt: new Date().toISOString(),
          changes: group,
        });
      await tx.objectStore('syncMeta').put({ ...meta, localSequence: sequence });
    }
    await done;
    if (changes.length && typeof window !== 'undefined')
      window.dispatchEvent(new CustomEvent('ledger-local-commit', { detail: db.name }));
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* already aborted */
    }
    await done.catch(() => undefined);
    throw error;
  }
}
