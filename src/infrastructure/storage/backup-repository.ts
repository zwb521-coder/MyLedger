import { writeLedger } from './write-ledger';
import type { Database } from './database';
import type { BackupData, LedgerBackup, RestoreChoices } from '../../domain/backup';
import {
  canonical,
  categoryCatalog,
  createBackup,
  dataStores,
  mergePreview,
  validateBackupData,
} from '../../domain/backup';
import { newId } from '../../domain/accounts';

function addCatalog(data: Omit<BackupData, 'categories'>): BackupData {
  const categories = structuredClone(categoryCatalog);
  const ids = new Set(categories.map((c) => c.id));
  const add = (id: string | null, type: 'expense' | 'income') => {
    if (id && !ids.has(id)) {
      categories.push({ id, name: `历史分类（${id}）`, type });
      ids.add(id);
    }
  };
  data.transactions.forEach((t) => add(t.categoryId, t.type === 'income' ? 'income' : 'expense'));
  data.budgets.forEach((b) => Object.keys(b.categoryBudgets).forEach((id) => add(id, 'expense')));
  data.recurringRules.forEach((r) => add(r.categoryId, 'expense'));
  data.recurringOccurrences.forEach((o) => add(o.categoryId, 'expense'));
  return { ...data, categories };
}
export async function readBackupData(db: Database): Promise<BackupData> {
  const tx = db.transaction([...dataStores], 'readonly');
  void tx.done.catch(() => undefined);
  const values = await Promise.all(dataStores.map((store) => tx.objectStore(store).getAll()));
  await tx.done;
  return addCatalog(
    Object.fromEntries(dataStores.map((store, i) => [store, values[i]])) as unknown as Omit<
      BackupData,
      'categories'
    >,
  );
}
export async function exportBackup(db: Database): Promise<LedgerBackup> {
  const tx = db.transaction(
    [...dataStores, 'syncMeta', 'syncQueue', 'syncFlight'] as const,
    'readonly',
  );
  const values = await Promise.all(dataStores.map((s) => tx.objectStore(s).getAll()));
  const [meta, queue, flights] = await Promise.all([
    tx.objectStore('syncMeta').get('state'),
    tx.objectStore('syncQueue').getAll(),
    tx.objectStore('syncFlight').getAll(),
  ]);
  await tx.done;
  const data = addCatalog(
    Object.fromEntries(dataStores.map((s, i) => [s, values[i]])) as unknown as Omit<
      BackupData,
      'categories'
    >,
  );
  const pendingOperations = queue.length + flights.filter((f) => !f.queueIds.length).length;
  return {
    ...createBackup(data),
    sync: {
      state: !meta?.ledgerId
        ? ('local' as const)
        : pendingOperations
          ? ('pending' as const)
          : ('confirmed' as const),
      pendingOperations,
      pendingEntityKeys: [
        ...new Set([...queue, ...flights].flatMap((q) => q.changes.map((r) => r.key))),
      ],
      lastSyncedAt: meta?.lastSyncedAt ?? null,
      note: '包含导出时全部本地业务数据和未上传修改；同步摘要仅供参考，不保证等同于此刻云端状态。认证会话和队列凭据不导出。',
    },
  };
}
export async function restoreBackup(
  db: Database,
  incoming: LedgerBackup,
  mode: 'merge' | 'replace',
  choices: RestoreChoices,
  expected: string,
  confirmation = '',
) {
  validateBackupData(incoming.data);
  if (mode === 'replace' && confirmation !== '替换当前账本')
    throw new Error('完整替换须二次确认并输入“替换当前账本”。');
  if (!['merge', 'replace'].includes(mode)) throw new Error('恢复方式无效。');
  return writeLedger(db, async (tx) => {
    const binding = await tx.objectStore('syncMeta').get('state');
    if (mode === 'replace' && binding?.ledgerId)
      throw new Error(
        '当前账本已绑定云同步，完整替换已禁用，避免删除或重建云账本。请使用合并预览。',
      );
    const values = await Promise.all(dataStores.map((store) => tx.objectStore(store).getAll()));
    const current = addCatalog(
      Object.fromEntries(dataStores.map((store, i) => [store, values[i]])) as unknown as Omit<
        BackupData,
        'categories'
      >,
    );
    if (canonical(current) !== expected)
      throw new Error('账本在预览后发生变化，请重新生成恢复预览；没有修改现有账本。');
    try {
      validateBackupData(current);
    } catch {
      throw new Error(
        '当前账本的关联校验未通过，无法建立可验证恢复的安全副本。恢复已取消；请先导出原始 JSON 保留数据并核查，现有账本未修改。',
      );
    }
    const preview = mode === 'merge' ? mergePreview(current, incoming.data, choices) : null;
    if (preview?.error) throw new Error(`${preview.error}。请调整关联组的冲突选择，或取消导入。`);
    const candidate = preview?.candidate ?? incoming.data;
    validateBackupData(candidate);
    const safetyId = newId();
    await tx.objectStore('safetyBackups').add({
      id: safetyId,
      createdAt: new Date().toISOString(),
      json: JSON.stringify(createBackup(current)),
    });
    for (const store of dataStores) {
      if (mode === 'replace') await tx.objectStore(store).clear();
      else {
        const ids = new Set(
          (candidate[store] as { id?: string; key?: string }[]).map((v) => v.id ?? v.key!),
        );
        for (const row of current[store] as { id?: string; key?: string }[])
          if (!ids.has(row.id ?? row.key!)) await tx.objectStore(store).delete(row.id ?? row.key!);
      }
      for (const row of candidate[store]) await tx.objectStore(store).put(row as never);
    }
    await tx.objectStore('monthlyReports').clear();
    return safetyId;
  });
}
export async function safetyBackups(db: Database) {
  return (await db.getAll('safetyBackups')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
