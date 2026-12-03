import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase } from 'idb';
import { defaultSettings } from '../../domain/models';
import type { SyncMeta, SyncOperation, SyncFlight, CloudRecord } from '../sync/models';
import { newId } from '../../domain/accounts';
import { initialMonthlyRates, isMonthlyRate } from '../../domain/monthly-rates';
import type {
  Account,
  AppSettings,
  LedgerEntry,
  LedgerTransaction,
  MonthlyBudget,
  MonthlyReportRecord,
  RecurringRule,
  RecurringOccurrence,
  MonthlyRate,
} from '../../domain/models';

export const DATABASE_NAME = 'qingji-ledger';
export const SCHEMA_VERSION = 8;
export interface LedgerDatabase extends DBSchema {
  monthlyRates: { key: string; value: MonthlyRate };
  syncMeta: { key: string; value: SyncMeta };
  syncQueue: { key: string; value: SyncOperation };
  syncFlight: { key: string; value: SyncFlight };
  syncShadow: { key: string; value: CloudRecord };
  recurringRules: { key: string; value: RecurringRule; indexes: { status: string } };
  recurringOccurrences: {
    key: string;
    value: RecurringOccurrence;
    indexes: { ruleDate: [string, string]; ruleId: string; linkedTransactionId: string };
  };
  safetyBackups: { key: string; value: { id: string; createdAt: string; json: string } };
  budgets: { key: string; value: MonthlyBudget; indexes: { month: string } };
  monthlyReports: { key: string; value: MonthlyReportRecord; indexes: { month: string } };
  accounts: { key: string; value: Account; indexes: { sortOrder: number; status: string } };
  ledgerEntries: {
    key: string;
    value: LedgerEntry;
    indexes: {
      accountId: string;
      groupId: string;
      operationId: string;
      transactionId: string;
      businessDate: string;
    };
  };
  appSettings: { key: string; value: AppSettings };
  transactions: {
    key: string;
    value: LedgerTransaction;
    indexes: { businessDate: string; refundOfTransactionId: string; type: string };
  };
}
export type Database = IDBPDatabase<LedgerDatabase>;

export function openLedgerDatabase(
  name = DATABASE_NAME,
  onStatus?: (message: string) => void,
): Promise<Database> {
  let connection: Database | undefined;
  return openDB<LedgerDatabase>(name, SCHEMA_VERSION, {
    upgrade(db, oldVersion, _newVersion, transaction) {
      if (oldVersion < 1) {
        const accounts = db.createObjectStore('accounts', { keyPath: 'id' });
        accounts.createIndex('sortOrder', 'sortOrder');
        const entries = db.createObjectStore('ledgerEntries', { keyPath: 'id' });
        entries.createIndex('accountId', 'accountId');
        const settings = db.createObjectStore('appSettings', { keyPath: 'key' });
        void settings.add(defaultSettings());
      }
      if (oldVersion < 2) {
        transaction.objectStore('accounts').createIndex('status', 'status');
        const entries = transaction.objectStore('ledgerEntries');
        entries.createIndex('groupId', 'groupId');
        entries.createIndex('operationId', 'operationId', { unique: true });
      }
      if (oldVersion < 3) {
        const transactions = db.createObjectStore('transactions', { keyPath: 'id' });
        transactions.createIndex('businessDate', 'businessDate');
        transactions.createIndex('refundOfTransactionId', 'refundOfTransactionId');
        transactions.createIndex('type', 'type');
        transaction.objectStore('ledgerEntries').createIndex('transactionId', 'transactionId');
      }
      if (oldVersion < 4)
        transaction.objectStore('ledgerEntries').createIndex('businessDate', 'businessDate');
      if (oldVersion < 5) {
        db.createObjectStore('budgets', { keyPath: 'id' }).createIndex('month', 'month', {
          unique: true,
        });
        db.createObjectStore('monthlyReports', { keyPath: 'id' }).createIndex('month', 'month', {
          unique: true,
        });
      }
      if (oldVersion < 6) {
        db.createObjectStore('recurringRules', { keyPath: 'id' }).createIndex('status', 'status');
        const occurrences = db.createObjectStore('recurringOccurrences', { keyPath: 'id' });
        occurrences.createIndex('ruleDate', ['ruleId', 'scheduledDate'], { unique: true });
        occurrences.createIndex('ruleId', 'ruleId');
        occurrences.createIndex('linkedTransactionId', 'linkedTransactionId', { unique: true });
        db.createObjectStore('safetyBackups', { keyPath: 'id' });
      }
      if (oldVersion < 7) {
        const meta = db.createObjectStore('syncMeta', { keyPath: 'key' });
        void meta.add({
          key: 'state',
          deviceId: newId(),
          ownerId: null,
          ledgerId: null,
          cursor: 0,
          lastSyncedAt: null,
        });
        db.createObjectStore('syncQueue', { keyPath: 'id' });
        db.createObjectStore('syncFlight', { keyPath: 'id' });
        db.createObjectStore('syncShadow', { keyPath: 'key' });
      }
      if (oldVersion < 8) {
        db.createObjectStore('monthlyRates', { keyPath: 'id' });
        // Versionchange is atomic: records and their outbox entries either all commit or roll back.
        void (async () => {
          const [settings, rows, meta, shadow] = await Promise.all([
            transaction.objectStore('appSettings').get('preferences'),
            transaction.objectStore('transactions').getAll(),
            transaction.objectStore('syncMeta').get('state'),
            transaction.objectStore('syncShadow').getAll(),
          ]);
          // An older client may already have received rate entities into its shadow.
          // Preserve those confirmed values before initializing any missing months.
          const known = new Set<string>();
          for (const cloud of shadow.filter((r) => r.kind === 'rate')) {
            const rate = cloud.body.monthlyRates?.[0];
            if (
              cloud.body.monthlyRates?.length !== 1 ||
              !isMonthlyRate(rate) ||
              rate.id !== cloud.id
            )
              throw new Error('已接收的云端月度汇率无效，升级已取消。');
            await transaction.objectStore('monthlyRates').put(rate);
            known.add(rate.month);
          }
          const rates = initialMonthlyRates(
            rows,
            settings?.assetRate ?? null,
            new Date().toISOString(),
          ).filter((r) => !known.has(r.month));
          for (const rate of rates) await transaction.objectStore('monthlyRates').put(rate);
          if (meta && oldVersion > 0)
            await transaction
              .objectStore('syncMeta')
              .put({ ...meta, monthlyRatesInitialized: true });
          if (rates.length && meta) {
            let sequence = meta.localSequence ?? 0;
            for (const r of rates)
              await transaction.objectStore('syncQueue').add({
                id: newId(),
                sequence: ++sequence,
                createdAt: new Date().toISOString(),
                changes: [
                  { key: `rate:${r.id}`, kind: 'rate', id: r.id, body: { monthlyRates: [r] } },
                ],
              });
            await transaction
              .objectStore('syncMeta')
              .put({ ...meta, monthlyRatesInitialized: oldVersion > 0, localSequence: sequence });
          }
        })().catch(() => transaction.abort());
      }
    },
    blocked() {
      onStatus?.('数据库升级被其他标签页阻挡，请关闭其他轻记页面后重试。');
    },
    blocking() {
      connection?.close();
      onStatus?.('数据库已在其他页面升级，请刷新当前页面后继续。');
    },
    terminated() {
      onStatus?.('本地数据库连接意外中断，请刷新页面重试；现有数据不会被自动清除。');
    },
  }).then((db) => {
    connection = db;
    return db;
  });
}
