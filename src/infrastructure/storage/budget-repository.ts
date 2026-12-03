import type { Database } from './database';
import type { BudgetInput, MonthlyBudget } from '../../domain/models';
import { validateBudget } from '../../domain/budgets';
import { monthRange, yearRange } from '../../domain/history';
import { writeLedger } from './write-ledger';
export async function saveBudget(db: Database, input: BudgetInput, expected: number) {
  const values = validateBudget(input);
  const id = `budget:${values.month}`;
  await writeLedger(db, async (tx) => {
    const current = await tx.objectStore('budgets').get(id);
    if ((current?.version ?? 0) !== expected)
      throw new Error('预算已在其他页面修改，请关闭表单并重新打开。');
    const now = new Date().toISOString();
    const next: MonthlyBudget = {
      ...values,
      id,
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
      version: expected + 1,
      deletedAt: null,
    };
    await tx.objectStore('budgets').put(next);
  });
}
export async function ensureReport(db: Database, month: string) {
  monthRange(month);
  yearRange(month.slice(0, 4));
  const tx = db.transaction('monthlyReports', 'readwrite');
  const done = tx.done;
  void done.catch(() => undefined);
  try {
    const id = `report:${month}`;
    if (!(await tx.store.get(id))) {
      const now = new Date().toISOString();
      await tx.store.add({
        id,
        month,
        createdAt: now,
        updatedAt: now,
        version: 1,
        deletedAt: null,
      });
    }
    await done;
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
