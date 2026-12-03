import type { Database } from './database';
import type { TransactionTx } from './transaction-repository';
import { transactionCommit, writeTransaction } from './transaction-repository';
import type { RecurringInput, RecurringRule, TransactionInput } from '../../domain/models';
import {
  dayAfter,
  makeOccurrence,
  nextScheduled,
  normalizeRule,
  occurrenceId,
  recurringDate,
} from '../../domain/recurring';
import { localToday } from '../../domain/accounts';

/** Persist every unhandled elapsed slot; all dates are date-only calendar keys. */
async function materialize(tx: TransactionTx, today: string) {
  const rules = await tx.objectStore('recurringRules').getAll();
  for (const rule of rules.filter((r) => !r.deletedAt && r.status === 'active')) {
    let due = rule.nextDueDate;
    let count = 0;
    while (due && due <= today) {
      if (++count > 10000) throw new Error('单次周期补全超过一万期，请检查开始日期与间隔。');
      const id = occurrenceId(rule.id, due);
      if (!(await tx.objectStore('recurringOccurrences').get(id)))
        await tx.objectStore('recurringOccurrences').add(makeOccurrence(rule, due));
      due = nextScheduled(rule, dayAfter(due));
    }
    if (due !== rule.nextDueDate)
      await tx.objectStore('recurringRules').put({
        ...rule,
        nextDueDate: due,
        version: rule.version + 1,
        updatedAt: new Date().toISOString(),
      });
  }
}
export function refreshRecurring(db: Database, today = localToday()) {
  recurringDate(today);
  return transactionCommit(db, (tx) => materialize(tx, today));
}
export function saveRecurring(db: Database, id: string, input: RecurringInput, expected: number) {
  return transactionCommit(db, async (tx) => {
    const current = await tx.objectStore('recurringRules').get(id);
    if ((current?.version ?? 0) !== expected || current?.status === 'cancelled')
      throw new Error('周期规则已变化或取消，请重新打开。');
    const values = normalizeRule(input, await tx.objectStore('accounts').getAll());
    // Materialize using the old terms before editing. Overdue items keep their snapshot.
    await materialize(tx, localToday());
    const latest = await tx.objectStore('recurringRules').get(id);
    const now = new Date().toISOString();
    const next: RecurringRule = {
      ...values,
      id,
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
      version: (latest?.version ?? 0) + 1,
      deletedAt: null,
      status: current?.status ?? 'active',
      nextDueDate: nextScheduled(values, current ? dayAfter(localToday()) : values.startDate),
    };
    if (current) {
      const occurrences = await tx.objectStore('recurringOccurrences').index('ruleId').getAll(id);
      for (const item of occurrences.filter(
        (o) => o.status === 'pending' && o.scheduledDate > localToday(),
      )) {
        const stillScheduled = nextScheduled(values, item.scheduledDate) === item.scheduledDate;
        await tx.objectStore('recurringOccurrences').put(
          stillScheduled
            ? {
                ...item,
                name: values.name,
                expectedAmount: values.expectedAmount,
                currency: values.currency,
                categoryId: values.categoryId,
                accountId: values.accountId,
                note: values.note,
                updatedAt: now,
                version: item.version + 1,
              }
            : {
                ...item,
                status: 'skipped',
                resolutionNote: '规则编辑后，原未来待确认计划停止；已确认付款不变。',
                updatedAt: now,
                version: item.version + 1,
              },
        );
      }
    }
    await tx.objectStore('recurringRules').put(next);
    await materialize(tx, localToday());
    return id;
  });
}
export function setRecurringStatus(
  db: Database,
  id: string,
  expected: number,
  status: RecurringRule['status'],
  resumeDate = localToday(),
) {
  return transactionCommit(db, async (tx) => {
    const current = await tx.objectStore('recurringRules').get(id);
    if (!current || current.version !== expected || current.status === 'cancelled')
      throw new Error('周期规则已变化或取消，请重新读取。');
    if (!['active', 'paused', 'cancelled'].includes(status)) throw new Error('周期状态无效。');
    recurringDate(resumeDate);
    if (status === 'active' && resumeDate < localToday())
      throw new Error('恢复日期不能早于今天；暂停期间不会自动补记。');
    await materialize(tx, localToday());
    const latest = (await tx.objectStore('recurringRules').get(id))!;
    await tx.objectStore('recurringRules').put({
      ...latest,
      status,
      nextDueDate: status === 'active' ? nextScheduled(latest, resumeDate) : latest.nextDueDate,
      updatedAt: new Date().toISOString(),
      version: latest.version + 1,
    });
    await materialize(tx, localToday());
  });
}
export function resolveOccurrence(
  db: Database,
  ruleId: string,
  date: string,
  action: 'confirm' | 'skip',
  input?: TransactionInput,
) {
  return transactionCommit(db, async (tx) => {
    recurringDate(date);
    const rule = await tx.objectStore('recurringRules').get(ruleId);
    if (!rule || rule.deletedAt) throw new Error('周期规则不存在。');
    const id = occurrenceId(ruleId, date);
    let occurrence = await tx.objectStore('recurringOccurrences').get(id);
    if (!occurrence) {
      if (
        rule.status !== 'active' ||
        nextScheduled(rule, date) !== date ||
        (rule.nextDueDate && date < rule.nextDueDate)
      )
        throw new Error('该期不是当前有效计划，请重新读取。');
      occurrence = makeOccurrence(rule, date);
    }
    if (occurrence.status === 'confirmed') {
      if (action === 'confirm') return occurrence.linkedTransactionId!;
      throw new Error('已支付的周期不能跳过，请通过正式交易处理。');
    }
    if (occurrence.status === 'skipped') {
      if (action === 'skip') return null;
      throw new Error('本期已跳过，不能重复付款；如实际发生，请另记支出。');
    }
    const now = new Date().toISOString();
    if (action === 'skip') {
      await tx.objectStore('recurringOccurrences').put({
        ...occurrence,
        status: 'skipped',
        resolutionNote: '用户跳过本期',
        updatedAt: now,
        version: occurrence.version + 1,
      });
      return null;
    }
    if (!input || input.type !== 'expense') throw new Error('周期确认必须生成正式支出。');
    const attempt = occurrence.paymentAttempt + 1;
    const transactionId = `recurring:${id}:payment:${attempt}`;
    await writeTransaction(tx, transactionId, input);
    const saved = (await tx.objectStore('transactions').get(transactionId))!;
    await tx.objectStore('recurringOccurrences').put({
      ...occurrence,
      status: 'confirmed',
      actualPaymentDate: saved.businessDate,
      actualAmount: saved.amountMinor,
      actualCurrency: saved.currency,
      actualAccountId: saved.accountId,
      linkedTransactionId: transactionId,
      paymentAttempt: attempt,
      updatedAt: now,
      version: occurrence.version + 1,
      resolutionNote: '',
    });
    return transactionId;
  });
}
