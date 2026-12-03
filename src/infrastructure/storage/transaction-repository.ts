import { writeLedger } from './write-ledger';
import type { LedgerWrite } from './write-ledger';
import type { Account, LedgerEntry, TransactionInput } from '../../domain/models';
import {
  normalizeTransaction,
  transactionEntries,
  transactionToInput,
  exchangeAssetRate,
} from '../../domain/transactions';
import type { Database } from './database';
import { localToday } from '../../domain/accounts';
import { compareLedgerTime } from '../../domain/transaction-assets';

export type TransactionTx = LedgerWrite;
type Tx = TransactionTx;
export const transactionCommit = writeLedger;
async function retire(tx: Tx, entries: LedgerEntry[], now: string) {
  for (const entry of entries.filter((item) => !item.deletedAt))
    await tx
      .objectStore('ledgerEntries')
      .put({ ...entry, deletedAt: now, updatedAt: now, version: entry.version + 1 });
}
async function touchAccounts(tx: Tx, ids: Set<string>, accounts: Account[], now: string) {
  for (const id of ids) {
    const account = accounts.find((item) => item.id === id);
    if (!account) throw new Error('关联账户缺失，整个操作已取消。');
    await tx
      .objectStore('accounts')
      .put({ ...account, version: account.version + 1, updatedAt: now });
  }
}
export function saveTransaction(
  db: Database,
  id: string,
  input: TransactionInput,
  expectedVersion?: number,
  syncAssetRate = false,
): Promise<string> {
  return transactionCommit(db, (tx) =>
    writeTransaction(tx, id, input, expectedVersion, syncAssetRate),
  );
}
/** The same validated posting service is used by normal entry and recurring payment. */
export async function writeTransaction(
  tx: Tx,
  id: string,
  input: TransactionInput,
  expectedVersion?: number,
  syncAssetRate = false,
): Promise<string> {
  const [accounts, transactions] = await Promise.all([
    tx.objectStore('accounts').getAll(),
    tx.objectStore('transactions').getAll(),
  ]);
  const existing = transactions.find((item) => item.id === id);
  if (
    expectedVersion !== undefined &&
    (!existing || existing.deletedAt || existing.version !== expectedVersion)
  )
    throw new Error('交易已在其他页面修改或删除，请重新打开后操作。');
  if (existing?.deletedAt) throw new Error('这笔交易已经删除，不会重复创建或恢复。');
  const next = normalizeTransaction(
    id,
    input,
    accounts,
    transactions,
    expectedVersion === undefined ? undefined : existing,
  );
  if (existing && expectedVersion === undefined) {
    if (JSON.stringify(transactionToInput(existing)) !== JSON.stringify(transactionToInput(next)))
      throw new Error('这笔操作已保存，但输入内容不同。请打开已保存的交易。');
    return id;
  }
  const children = transactions.filter(
    (item) => !item.deletedAt && item.refundOfTransactionId === id,
  );
  if (existing && children.length) {
    const protectedFields = [
      'accountId',
      'currency',
      'amountMinor',
      'categoryId',
      'occurredAt',
      'businessDate',
    ] as const;
    if (protectedFields.some((key) => existing[key] !== next[key]))
      throw new Error(
        '原消费已有退款，不能直接改金额、账户、分类或日期。请先处理关联退款；备注和历史统计汇率仍可修改。',
      );
    for (const child of children)
      await tx.objectStore('transactions').put({
        ...child,
        statisticsRate: next.statisticsRate,
        updatedAt: next.updatedAt,
        version: child.version + 1,
      });
  }
  if (existing?.type === 'refund' && existing.refundOfTransactionId !== next.refundOfTransactionId)
    throw new Error('编辑退款不能更换原消费，请删除后重新关联。');
  const oldEntries = await tx.objectStore('ledgerEntries').index('transactionId').getAll(id);
  const newEntries = transactionEntries(next);
  await retire(tx, oldEntries, next.updatedAt);
  await tx.objectStore('transactions').put(next);
  // Monthly statistics follow only genuinely changed current-month exchanges.
  // A note edit, backdated exchange, or older exchange cannot reset a manually saved month rate.
  const exchangeChanged =
    !existing ||
    (
      [
        'amountMinor',
        'receivedMinor',
        'currency',
        'toCurrency',
        'businessDate',
        'occurredAt',
      ] as const
    ).some((field) => existing[field] !== next[field]);
  if (
    next.type === 'exchange' &&
    exchangeChanged &&
    next.businessDate.slice(0, 7) === localToday().slice(0, 7) &&
    !transactions.some(
      (t) =>
        t.id !== next.id &&
        !t.deletedAt &&
        t.type === 'exchange' &&
        t.businessDate.slice(0, 7) === next.businessDate.slice(0, 7) &&
        compareLedgerTime(t, next) > 0,
    )
  ) {
    const month = next.businessDate.slice(0, 7);
    const current = await tx.objectStore('monthlyRates').get(month);
    await tx.objectStore('monthlyRates').put({
      id: month,
      month,
      rate: exchangeAssetRate(next),
      source: 'exchange',
      createdAt: current?.createdAt ?? next.updatedAt,
      updatedAt: next.updatedAt,
      version: (current?.version ?? 0) + 1,
      deletedAt: null,
    });
  }
  for (const entry of newEntries) await tx.objectStore('ledgerEntries').add(entry);
  await touchAccounts(
    tx,
    new Set(
      [...oldEntries.filter((item) => !item.deletedAt), ...newEntries].map(
        (entry) => entry.accountId,
      ),
    ),
    accounts,
    next.updatedAt,
  );
  if (!existing || syncAssetRate) {
    const settings = await tx.objectStore('appSettings').get('preferences');
    if (!settings) throw new Error('本地设置缺失，操作已取消。');
    const defaults = existing
      ? {}
      : next.type === 'expense'
        ? { lastExpenseAccountId: next.accountId }
        : next.type === 'income'
          ? { lastIncomeAccountId: next.accountId }
          : next.type === 'transfer'
            ? { lastTransferFromId: next.accountId }
            : next.type === 'exchange'
              ? { lastExchangeAccounts: { from: next.accountId, to: next.toAccountId! } }
              : {};
    await tx.objectStore('appSettings').put({
      ...settings,
      ...defaults,
      ...(syncAssetRate
        ? { assetRate: exchangeAssetRate(next), rateConfirmedAt: next.updatedAt }
        : {}),
      updatedAt: next.updatedAt,
      version: settings.version + 1,
    });
  }
  const occurrence = await tx
    .objectStore('recurringOccurrences')
    .index('linkedTransactionId')
    .get(id);
  if (occurrence)
    await tx.objectStore('recurringOccurrences').put({
      ...occurrence,
      actualPaymentDate: next.businessDate,
      actualAmount: next.amountMinor,
      actualCurrency: next.currency,
      actualAccountId: next.accountId,
      updatedAt: next.updatedAt,
      version: occurrence.version + 1,
    });
  return id;
}
export function deleteTransaction(
  db: Database,
  id: string,
  expectedVersion: number,
): Promise<void> {
  return transactionCommit(db, async (tx) => {
    const current = await tx.objectStore('transactions').get(id);
    if (current?.deletedAt && current.version === expectedVersion + 1) return;
    if (!current || current.deletedAt || current.version !== expectedVersion)
      throw new Error('交易已在其他页面修改或删除，请重新打开。');
    const refunds = await tx.objectStore('transactions').index('refundOfTransactionId').getAll(id);
    if (refunds.some((item) => !item.deletedAt))
      throw new Error('原消费已有退款，请先删除或处理关联退款，不能直接删除原消费。');
    const entries = await tx.objectStore('ledgerEntries').index('transactionId').getAll(id);
    const now = new Date().toISOString();
    await retire(tx, entries, now);
    await tx
      .objectStore('transactions')
      .put({ ...current, deletedAt: now, updatedAt: now, version: current.version + 1 });
    await touchAccounts(
      tx,
      new Set(entries.filter((item) => !item.deletedAt).map((item) => item.accountId)),
      await tx.objectStore('accounts').getAll(),
      now,
    );
    const occurrence = await tx
      .objectStore('recurringOccurrences')
      .index('linkedTransactionId')
      .get(id);
    if (occurrence)
      await tx.objectStore('recurringOccurrences').put({
        ...occurrence,
        status: 'pending',
        linkedTransactionId: null,
        actualAmount: null,
        actualPaymentDate: null,
        actualCurrency: null,
        actualAccountId: null,
        previousTransactionIds: [...occurrence.previousTransactionIds, id],
        resolutionNote: '关联支出已删除，本期重新待确认；再次支付将创建新交易。',
        updatedAt: now,
        version: occurrence.version + 1,
      });
  });
}
