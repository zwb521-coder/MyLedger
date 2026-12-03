import type { BackupData } from '../../domain/backup';
import { canonical, categoryCatalog, dataStores, createBackup } from '../../domain/backup';
import type { AppSettings, LedgerEntry, RecurringOccurrence } from '../../domain/models';
import type { SyncRecord, CloudRecord, SyncKind } from './models';

export function catalogData(data: Omit<BackupData, 'categories'>): BackupData {
  const categories = structuredClone(categoryCatalog),
    seen = new Set(categories.map((c) => c.id));
  const add = (id: string | null, type: 'expense' | 'income') => {
    if (id && !seen.has(id)) {
      seen.add(id);
      categories.push({ id, name: `历史分类（${id}）`, type });
    }
  };
  data.transactions.forEach((t) => add(t.categoryId, t.type === 'income' ? 'income' : 'expense'));
  data.budgets.forEach((b) => Object.keys(b.categoryBudgets).forEach((id) => add(id, 'expense')));
  data.recurringRules.forEach((r) => add(r.categoryId, 'expense'));
  data.recurringOccurrences.forEach((o) => add(o.categoryId, 'expense'));
  return { ...data, categories };
}
export function syncRecords(data: BackupData): SyncRecord[] {
  data = createBackup(data).data;
  const accountEntries = new Map<string, LedgerEntry[]>(),
    transactionEntries = new Map<string, LedgerEntry[]>(),
    occurrences = new Map<string, RecurringOccurrence[]>();
  for (const e of data.ledgerEntries) {
    const map = e.transactionId ? transactionEntries : accountEntries,
      key = e.transactionId ?? e.accountId;
    const list = map.get(key) ?? [];
    list.push(e);
    map.set(key, list);
  }
  for (const o of data.recurringOccurrences) {
    const list = occurrences.get(o.ruleId) ?? [];
    list.push(o);
    occurrences.set(o.ruleId, list);
  }
  const sorted = <T extends { id: string }>(values: T[]) =>
    [...values].sort((a, b) => a.id.localeCompare(b.id));
  const record = (kind: SyncKind, id: string, body: Partial<BackupData>): SyncRecord => ({
    key: `${kind}:${id}`,
    kind,
    id,
    body,
  });
  const settings = data.appSettings[0];
  const shared = settings
    ? ({
        key: 'preferences',
        defaultCurrency: settings.defaultCurrency,
        assetRate: settings.assetRate,
        rateConfirmedAt: settings.rateConfirmedAt,
        statisticsBasis: settings.statisticsBasis ?? 'reference',
      } as AppSettings)
    : undefined;
  return [
    ...data.accounts.map((a) =>
      record('account', a.id, {
        accounts: [a],
        ledgerEntries: sorted(accountEntries.get(a.id) ?? []),
      }),
    ),
    ...data.transactions.map((t) =>
      record('transaction', t.id, {
        transactions: [t],
        ledgerEntries: sorted(transactionEntries.get(t.id) ?? []),
      }),
    ),
    ...data.budgets.map((b) => record('budget', b.id, { budgets: [b] })),
    ...data.monthlyRates.map((r) => record('rate', r.id, { monthlyRates: [r] })),
    ...data.recurringRules.map((r) =>
      record('rule', r.id, {
        recurringRules: [r],
        recurringOccurrences: sorted(occurrences.get(r.id) ?? []),
      }),
    ),
    ...(shared ? [record('settings', 'preferences', { appSettings: [shared] })] : []),
    record('catalog', 'categories', { categories: sorted(data.categories) }),
  ].sort((a, b) => a.key.localeCompare(b.key));
}
export function recordMeaning(record: SyncRecord): string {
  if (record.kind !== 'account') return canonical(record.body);
  // Posting a new independent transaction touches account concurrency metadata only.
  return canonical({
    ...record.body,
    accounts: record.body.accounts?.map((a) => ({
      ...a,
      updatedAt: undefined,
      version: undefined,
    })),
  });
}
export function changedRecords(before: BackupData, after: BackupData): SyncRecord[] {
  const old = new Map(syncRecords(before).map((r) => [r.key, recordMeaning(r)]));
  return syncRecords(after).filter((r) => old.get(r.key) !== recordMeaning(r));
}
export function recordsData(
  records: (SyncRecord | CloudRecord)[],
  localSettings: AppSettings,
): BackupData {
  const result = Object.fromEntries(
    [...dataStores, 'categories'].map((s) => [s, []]),
  ) as unknown as BackupData;
  for (const record of records)
    for (const store of [...dataStores, 'categories'] as const)
      for (const row of record.body[store] ?? []) (result[store] as object[]).push(row);
  const remote = result.appSettings[0];
  result.appSettings = [
    {
      ...localSettings,
      ...(remote
        ? {
            defaultCurrency: remote.defaultCurrency,
            assetRate: remote.assetRate,
            rateConfirmedAt: remote.rateConfirmedAt,
            statisticsBasis: remote.statisticsBasis,
          }
        : {}),
      version: localSettings.version + 1,
      updatedAt: new Date().toISOString(),
    },
  ];
  return result;
}
