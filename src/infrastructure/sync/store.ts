import type { Database } from '../storage/database';
import { readWriteData, writeStores } from '../storage/write-ledger';
import type { LedgerWrite } from '../storage/write-ledger';
import { canonical, createBackup, dataStores, validateBackupData } from '../../domain/backup';
import { newId } from '../../domain/accounts';
import { recordsData, syncRecords } from './codec';
import { cloudChoiceKeys } from './conflicts';
import type { CloudLedger, CloudPage, CloudRecord, SyncFlight, SyncRecord } from './models';

async function atomic<T>(db: Database, work: (tx: LedgerWrite) => Promise<T>): Promise<T> {
  const tx = db.transaction([...writeStores], 'readwrite'),
    done = tx.done;
  void done.catch(() => undefined);
  try {
    const result = await work(tx);
    await done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /*already aborted*/
    }
    await done.catch(() => undefined);
    throw error;
  }
}
async function installRows(tx: LedgerWrite, records: CloudRecord[]) {
  const local = await readWriteData(tx),
    data = recordsData(records, local.appSettings[0]);
  validateBackupData(data);
  // New remote content invalidates already-open local edit forms even if two devices
  // happened to produce the same application version number. Server CAS is separate.
  for (const store of dataStores) {
    const old = new Map(
      (local[store] as { id?: string; key?: string; version?: number }[]).map((v) => [
        v.id ?? v.key,
        v,
      ]),
    );
    await tx.objectStore(store).clear();
    for (const row of data[store]) {
      const current = old.get('id' in row ? row.id : row.key);
      const content = (v: unknown) =>
        canonical(
          v && typeof v === 'object' ? { ...v, version: undefined, updatedAt: undefined } : v,
        );
      const next =
        current && content(current) !== content(row)
          ? { ...row, version: Math.max(current.version ?? 0, row.version) + 1 }
          : current && content(current) === content(row)
            ? current
            : row;
      await tx.objectStore(store).put(next as never);
    }
  }
}
export class SyncStore {
  constructor(
    readonly db: Database,
    readonly ownerId: string,
  ) {}
  async state() {
    const [meta, queue, flights] = await Promise.all([
      this.db.get('syncMeta', 'state'),
      this.db.getAll('syncQueue'),
      this.db.getAll('syncFlight'),
    ]);
    return { meta: meta!, pending: queue.length, queue, flight: flights[0] };
  }
  private async own(tx: LedgerWrite) {
    const meta = await tx.objectStore('syncMeta').get('state');
    if (!meta || meta.ownerId !== this.ownerId || !meta.ledgerId)
      throw new Error('本地账本身份已变化，同步已停止。');
    return meta;
  }
  async bind(ledger: CloudLedger) {
    if (ledger.ownerId !== this.ownerId) throw new Error('云端账本归属不符。');
    await atomic(this.db, async (tx) => {
      const meta = (await tx.objectStore('syncMeta').get('state'))!;
      if (meta.ownerId && meta.ownerId !== this.ownerId)
        throw new Error('不能绑定其他账号的本地账本。');
      if (meta.ledgerId && meta.ledgerId !== ledger.id) throw new Error('已有同步账本标识不同。');
      await tx.objectStore('syncMeta').put({ ...meta, ownerId: this.ownerId, ledgerId: ledger.id });
    });
  }
  async prepare(): Promise<SyncFlight | null> {
    return atomic(this.db, async (tx) => {
      await this.own(tx);
      const existing = (await tx.objectStore('syncFlight').getAll())[0];
      if (existing) return existing;
      const queue = (await tx.objectStore('syncQueue').getAll()).sort(
        (a, b) => a.sequence - b.sequence,
      );
      if (!queue.length) return null;
      const versions = new Map(
        (await tx.objectStore('syncShadow').getAll()).map((r) => [r.key, r.serverVersion]),
      );
      const changes = new Map<string, SyncRecord>();
      for (const op of queue) for (const record of op.changes) changes.set(record.key, record);
      const flight: SyncFlight = {
        id: newId(),
        queueIds: queue.map((q) => q.id),
        operationGroups: queue.map((q) => q.changes.map((r) => r.key)),
        createdAt: new Date().toISOString(),
        changes: [...changes.values()].map((r) => ({
          ...r,
          baseVersion: versions.get(r.key) ?? 0,
        })),
      };
      await tx.objectStore('syncFlight').add(flight);
      return flight;
    });
  }
  async ack(flight: SyncFlight, records: CloudRecord[]) {
    await atomic(this.db, async (tx) => {
      await this.own(tx);
      const stored = await tx.objectStore('syncFlight').get(flight.id);
      if (!stored) return;
      if (
        records.length !== stored.changes.length ||
        stored.changes.some(
          (c) =>
            !records.some(
              (r) =>
                r.key === c.key &&
                r.serverVersion === c.baseVersion + 1 &&
                canonical(r.body) === canonical(c.body),
            ),
        )
      )
        throw new Error('云端回执不完整或版本不符，保留队列等待安全重试。');
      for (const record of records) {
        const old = await tx.objectStore('syncShadow').get(record.key);
        if (!old || old.serverVersion < record.serverVersion)
          await tx.objectStore('syncShadow').put(record);
      }
      for (const id of stored.queueIds) await tx.objectStore('syncQueue').delete(id);
      await tx.objectStore('syncFlight').delete(stored.id);
    });
  }
  async apply(page: CloudPage) {
    return atomic(this.db, async (tx) => {
      const meta = await this.own(tx);
      if (
        (await tx.objectStore('syncQueue').count()) ||
        (await tx.objectStore('syncFlight').count())
      )
        return false;
      let cursor = meta.cursor;
      for (const event of page.changes) {
        if (event.revision !== cursor + 1) throw new Error('云端分页游标不连续，未应用此页。');
        for (const r of event.records) {
          const previous = await tx.objectStore('syncShadow').get(r.key);
          if (!previous || previous.serverVersion < r.serverVersion)
            await tx.objectStore('syncShadow').put(r);
        }
        cursor = event.revision;
      }
      if (cursor > page.revision) throw new Error('云端游标无效。');
      if (page.changes.length) await installRows(tx, await tx.objectStore('syncShadow').getAll());
      await tx.objectStore('syncMeta').put({
        ...meta,
        cursor,
        conflict: undefined,
        lastSyncedAt: cursor === page.revision ? new Date().toISOString() : meta.lastSyncedAt,
      });
      return true;
    });
  }
  async markConflict(flight: SyncFlight, message: string) {
    await atomic(this.db, async (tx) => {
      const meta = await this.own(tx);
      await tx.objectStore('syncMeta').put({ ...meta, conflict: { flightId: flight.id, message } });
    });
  }
  async localToken() {
    return canonical(await this.data());
  }
  async data() {
    return atomic(this.db, (tx) => readWriteData(tx));
  }
  async initialize(
    ledger: CloudLedger,
    remote: CloudRecord[],
    expectedToken: string,
    upload: boolean,
  ) {
    await atomic(this.db, async (tx) => {
      const local = await readWriteData(tx),
        meta = (await tx.objectStore('syncMeta').get('state'))!;
      if (canonical(local) !== expectedToken)
        throw new Error('预览后本地账本发生变化，请重新预览。');
      if (ledger.ownerId !== this.ownerId || (meta.ownerId && meta.ownerId !== this.ownerId))
        throw new Error('账本归属不符。');
      if (meta.ledgerId) throw new Error('账本已经绑定，请使用日常同步。');
      validateBackupData(local);
      if (
        !upload &&
        (local.accounts.length ||
          local.transactions.length ||
          local.ledgerEntries.length ||
          local.budgets.length ||
          local.monthlyRates.length ||
          local.recurringRules.length)
      )
        throw new Error('本机已有业务数据，不能直接下载覆盖；请重新生成合并预览。');
      await tx.objectStore('safetyBackups').add({
        id: newId(),
        createdAt: new Date().toISOString(),
        json: JSON.stringify(createBackup(local)),
      });
      await tx.objectStore('syncShadow').clear();
      for (const r of remote) await tx.objectStore('syncShadow').put(r);
      await tx.objectStore('syncQueue').clear();
      await tx.objectStore('syncFlight').clear();
      if (upload) {
        const versions = new Map(remote.map((r) => [r.key, r.serverVersion]));
        const records = syncRecords(local);
        const flight: SyncFlight = {
          id: newId(),
          queueIds: [],
          operationGroups: [records.map((r) => r.key)],
          createdAt: new Date().toISOString(),
          changes: records.map((r) => ({ ...r, baseVersion: versions.get(r.key) ?? 0 })),
        };
        await tx.objectStore('syncFlight').add(flight);
      } else await installRows(tx, remote);
      await tx.objectStore('syncMeta').put({
        ...meta,
        ownerId: this.ownerId,
        ledgerId: ledger.id,
        cursor: ledger.revision,
        conflict: undefined,
        lastSyncedAt: upload ? null : new Date().toISOString(),
      });
    });
  }
  async resolve(
    remote: CloudRecord[],
    revision: number,
    keepLocal: boolean | Record<string, 'local' | 'cloud'>,
    expectedToken: string,
  ) {
    await atomic(this.db, async (tx) => {
      const meta = await this.own(tx),
        local = await readWriteData(tx);
      if (canonical(local) !== expectedToken)
        throw new Error('处理期间本地账本已变化，请重新预览。');
      const queued = await tx.objectStore('syncQueue').getAll(),
        flights = await tx.objectStore('syncFlight').getAll(),
        shadow = await tx.objectStore('syncShadow').getAll();
      const { wanted, groups, dropped } = cloudChoiceKeys(remote, shadow, flights, queued);
      const versions = new Map(remote.map((r) => [r.key, r.serverVersion]));
      const rejected = new Set<string>();
      for (const group of groups.filter((g) => g.some((k) => dropped.has(k)))) {
        const choice =
          typeof keepLocal === 'boolean' ? (keepLocal ? 'local' : 'cloud') : keepLocal[group[0]];
        if (!choice) throw new Error('请为每个冲突关联组明确选择本机或云端版本。');
        if (choice === 'cloud') for (const key of group) rejected.add(key);
      }
      const retained = [...wanted.values()].filter((r) => !rejected.has(r.key));
      const result = new Map(remote.map((r) => [r.key, r]));
      for (const r of retained) {
        const deleted = remote.find((v) => v.key === r.key)?.body.transactions?.[0].deletedAt;
        if (deleted && !r.body.transactions?.[0].deletedAt)
          throw new Error('云端已删除此交易，不能恢复旧交易；请保留云端，必要时另建新交易。');
        result.set(r.key, { ...r, serverVersion: versions.get(r.key) ?? 0 });
      }
      validateBackupData(recordsData([...result.values()], local.appSettings[0]));
      await tx.objectStore('safetyBackups').add({
        id: newId(),
        createdAt: new Date().toISOString(),
        json: JSON.stringify(createBackup(local)),
      });
      await tx.objectStore('syncShadow').clear();
      for (const r of remote) await tx.objectStore('syncShadow').put(r);
      await tx.objectStore('syncQueue').clear();
      await tx.objectStore('syncFlight').clear();
      await installRows(tx, [...result.values()]);
      if (retained.length)
        await tx.objectStore('syncFlight').add({
          id: newId(),
          queueIds: [],
          operationGroups: groups
            .map((g) => g.filter((k) => retained.some((r) => r.key === k)))
            .filter((g) => g.length),
          createdAt: new Date().toISOString(),
          changes: retained.map((r) => ({ ...r, baseVersion: versions.get(r.key) ?? 0 })),
        });
      await tx.objectStore('syncMeta').put({
        ...meta,
        cursor: revision,
        conflict: undefined,
        lastSyncedAt: retained.length ? null : new Date().toISOString(),
      });
    });
  }
}
