import { DATABASE_NAME, openLedgerDatabase } from '../storage/database';
import type { Database } from '../storage/database';
import { readBackupData, restoreBackup } from '../storage/backup-repository';
import { exportBackup } from '../storage/backup-repository';
import { readWriteData, writeStores } from '../storage/write-ledger';
import { canonical, createBackup } from '../../domain/backup';
import type { BackupData, RestoreChoices } from '../../domain/backup';
import { newId } from '../../domain/accounts';
import { defaultSettings } from '../../domain/models';

export const hasBusiness = (d: BackupData) =>
  !!(
    d.accounts.length ||
    d.transactions.length ||
    d.ledgerEntries.length ||
    d.budgets.length ||
    d.monthlyRates.length ||
    d.recurringRules.length
  );
export interface LegacySource {
  name: string;
  data: BackupData;
  token: string;
}
export async function legacySources(ownerId: string, target: Database): Promise<LegacySource[]> {
  const imported = (await target.get('syncMeta', 'state'))?.importedLegacy ?? [];
  const result: LegacySource[] = [];
  for (const name of [DATABASE_NAME, `${DATABASE_NAME}-guest`]) {
    if (imported.includes(name)) continue;
    const db = await openLedgerDatabase(name);
    try {
      const owner = (await db.get('syncMeta', 'state'))?.legacyClaimedBy;
      if (owner && owner !== ownerId) continue;
      const data = await readBackupData(db);
      if (hasBusiness(data)) result.push({ name, data, token: canonical(data) });
    } finally {
      db.close();
    }
  }
  return result;
}
export async function claimLegacy(
  target: Database,
  ownerId: string,
  source: LegacySource,
  expected: string,
  choices: RestoreChoices,
) {
  const db = await openLedgerDatabase(source.name);
  try {
    // Claim first; a crash can retry as the same owner, and never expose this source
    // to another account. The original records remain intact in their original DB.
    const tx = db.transaction(
      [
        'syncMeta',
        'safetyBackups',
        'accounts',
        'transactions',
        'ledgerEntries',
        'appSettings',
        'budgets',
        'recurringRules',
        'recurringOccurrences',
        'monthlyRates',
      ],
      'readwrite',
    );
    const meta = (await tx.objectStore('syncMeta').get('state'))!;
    if (meta.legacyClaimedBy && meta.legacyClaimedBy !== ownerId) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new Error('原本机账本已属于其他账号，不能迁移。');
    }
    // The transaction blocks concurrent source writes while the preview is checked.
    const collections = [
      'accounts',
      'transactions',
      'ledgerEntries',
      'appSettings',
      'budgets',
      'recurringRules',
      'recurringOccurrences',
      'monthlyRates',
    ] as const;
    const values = await Promise.all(collections.map((s) => tx.objectStore(s).getAll()));
    const current = {
      ...Object.fromEntries(collections.map((s, i) => [s, values[i]])),
      categories: source.data.categories,
    };
    if (canonical(current) !== source.token) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new Error('原本机账本已变化，请重新预览迁移。');
    }
    await tx.objectStore('safetyBackups').add({
      id: newId(),
      createdAt: new Date().toISOString(),
      json: JSON.stringify(createBackup(source.data)),
    });
    await tx.objectStore('syncMeta').put({ ...meta, legacyClaimedBy: ownerId });
    await tx.done;
  } finally {
    db.close();
  }
  const local = await readBackupData(target);
  const incoming = {
    ...source.data,
    appSettings: source.data.appSettings.map((s) => ({
      ...s,
      hideAmounts: local.appSettings[0].hideAmounts,
      themeMode: local.appSettings[0].themeMode,
    })),
  };
  await restoreBackup(target, createBackup(incoming), 'merge', choices, expected);
  const tx = target.transaction('syncMeta', 'readwrite'),
    meta = (await tx.store.get('state'))!;
  await tx.store.put({
    ...meta,
    importedLegacy: [...new Set([...(meta.importedLegacy ?? []), source.name])],
  });
  await tx.done;
}

/** Explicit logout cleanup only, after a separately downloaded backup confirmation. */
export async function logoutArchive(target: Database, ownerId: string) {
  const backup = await exportBackup(target),
    legacyBackups: {
      name: string;
      backup: Awaited<ReturnType<typeof exportBackup>>;
      safetyBackups: { id: string; createdAt: string; json: string }[];
    }[] = [];
  for (const name of [DATABASE_NAME, `${DATABASE_NAME}-guest`]) {
    const db = await openLedgerDatabase(name);
    try {
      if ((await db.get('syncMeta', 'state'))?.legacyClaimedBy === ownerId)
        legacyBackups.push({
          name,
          backup: await exportBackup(db),
          safetyBackups: await db.getAll('safetyBackups'),
        });
    } finally {
      db.close();
    }
  }
  const output = {
    ...backup,
    deviceArchive: {
      note: '主 data 可直接按普通备份恢复；legacyBackups 中每个 backup 为独立可恢复备份，历史安全副本保留原 JSON。没有认证会话或密钥。',
      legacyBackups,
      safetyBackups: await target.getAll('safetyBackups'),
    },
  };
  return {
    output,
    targetToken: canonical(backup.data),
    sourceTokens: Object.fromEntries(legacyBackups.map((s) => [s.name, canonical(s.backup.data)])),
  };
}
export async function clearOwnedCache(
  target: Database,
  ownerId: string,
  expected: { targetToken: string; sourceTokens: Record<string, string> },
) {
  const meta = await target.get('syncMeta', 'state');
  if (meta?.ownerId && meta.ownerId !== ownerId) throw new Error('缓存不属于当前账号，未清理。');
  const clear = async (db: Database, token: string) => {
    const tx = db.transaction([...writeStores], 'readwrite');
    const current = await readWriteData(tx);
    if (canonical(current) !== token) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new Error('生成备份后缓存已变化，未清理此账本，请重新生成并下载备份。');
    }
    const stores = [...db.objectStoreNames];
    for (const s of stores) await tx.objectStore(s).clear();
    await tx.objectStore('appSettings').put({ ...defaultSettings(), hideAmounts: true });
    await tx.objectStore('syncMeta').put({
      key: 'state',
      deviceId: newId(),
      ownerId: null,
      ledgerId: null,
      cursor: 0,
      lastSyncedAt: null,
    });
    await tx.done;
  };
  // Validate all archives before clearing any database. Each clear checks again in
  // its own atomic transaction; a failure preserves the affected DB and its archive.
  if (canonical(await readBackupData(target)) !== expected.targetToken)
    throw new Error('本机账本已变化，请重新备份再清理。');
  for (const [name, token] of Object.entries(expected.sourceTokens)) {
    const db = await openLedgerDatabase(name);
    try {
      if (
        (await db.get('syncMeta', 'state'))?.legacyClaimedBy !== ownerId ||
        canonical(await readBackupData(db)) !== token
      )
        throw new Error('原迁移来源已变化，请重新备份再清理。');
    } finally {
      db.close();
    }
  }
  for (const [name, token] of Object.entries(expected.sourceTokens)) {
    const db = await openLedgerDatabase(name);
    try {
      await clear(db, token);
    } finally {
      db.close();
    }
  }
  await clear(target, expected.targetToken);
}
