import type { CloudTransport, CloudRecord } from './models';
import { SyncStore } from './store';
import { recordsData } from './codec';
import { validateBackupData } from '../../domain/backup';
import { defaultSettings } from '../../domain/models';

export type SyncPhase =
  'local' | 'ready' | 'syncing' | 'offline' | 'failed' | 'conflict' | 'synced';
export class SyncService {
  private running: Promise<void> | null = null;
  stopped = false;
  constructor(
    readonly store: SyncStore,
    readonly cloud: CloudTransport,
    private update: (phase: SyncPhase, error?: string) => void,
    private applied: () => void = () => {},
  ) {}
  async snapshot() {
    for (let attempt = 0; attempt < 3; attempt++) {
      const ledger = await this.cloud.ledger(),
        records: CloudRecord[] = [];
      let after = '';
      for (;;) {
        const page = await this.cloud.records(ledger.id, after, 200);
        if (!page.length) break;
        if (
          page.some(
            (r) => r.key <= after || !Number.isSafeInteger(r.serverVersion) || r.serverVersion < 1,
          )
        )
          throw new Error('云端分页排序或版本无效。');
        records.push(...page);
        after = page.at(-1)!.key;
        if (page.length < 200) break;
      }
      const latest = await this.cloud.ledger();
      if (latest.id === ledger.id && latest.revision === ledger.revision) {
        if (records.length) validateBackupData(recordsData(records, defaultSettings()));
        return { ledger, records };
      }
    }
    throw new Error('云端持续变化，完整预览尚未稳定，请重试。');
  }
  sync() {
    if (this.running) return this.running;
    this.running = this.perform().finally(() => {
      this.running = null;
    });
    return this.running;
  }
  private async perform() {
    if (this.stopped) return;
    const state = await this.store.state();
    if (!state.meta.ledgerId) {
      this.update('local');
      return;
    }
    if (state.meta.conflict) {
      this.update('conflict', state.meta.conflict.message);
      return;
    }
    this.update('syncing');
    try {
      for (let round = 0; round < 100 && !this.stopped; round++) {
        const flight = await this.store.prepare();
        if (flight) {
          const result = await this.cloud.push(state.meta.ledgerId, flight);
          if (this.stopped) return;
          if (result.status === 'conflict') {
            await this.store.markConflict(flight, result.message ?? '云端版本或关联数据已变化');
            this.update('conflict', result.message);
            return;
          }
          await this.store.ack(flight, result.records);
          continue;
        }
        const fresh = await this.store.state(),
          page = await this.cloud.pull(state.meta.ledgerId, fresh.meta.cursor, 50);
        if (this.stopped) return;
        if (!(await this.store.apply(page))) continue;
        if (page.changes.length) this.applied();
        const after = await this.store.state();
        if (after.pending || after.flight) continue;
        if (after.meta.cursor === page.revision) {
          this.update('synced');
          return;
        }
      }
      if (!this.stopped) this.update('ready', '仍有待同步变更，下次触发继续。');
    } catch (failure) {
      if (!this.stopped)
        this.update(
          typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'failed',
          (failure as Error).message,
        );
    }
  }
}
