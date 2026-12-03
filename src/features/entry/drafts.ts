import type {
  Account,
  AppSettings,
  LedgerTransaction,
  TransactionInput,
  TransactionType,
} from '../../domain/models';
import { localNow, transactionToInput } from '../../domain/transactions';
import { newId } from '../../domain/accounts';
import { isDateKey } from '../../domain/stored-transactions';
import { clearDraftEdits } from '../../pwa/changes';

export interface EntryDraft {
  id: string;
  values: TransactionInput;
  expectedVersion?: number;
  syncAssetRate?: boolean;
}
// Unsaved drafts live in this tab only; never mixed with persisted ledger records.
const cache = new Map<string, EntryDraft>();
export function getDraft(
  key: string,
  type: TransactionType,
  accounts: Account[],
  settings: AppSettings,
  original?: LedgerTransaction,
  purchase?: LedgerTransaction,
  requestedDate?: string,
): EntryDraft {
  const existing = cache.get(key);
  if (existing) return existing;
  const eligible = accounts.filter((account) => account.status !== 'archived');
  const preferred =
    type === 'income'
      ? settings.lastIncomeAccountId
      : type === 'transfer'
        ? settings.lastTransferFromId
        : type === 'exchange'
          ? settings.lastExchangeAccounts?.from
          : settings.lastExpenseAccountId;
  const from =
    eligible.find((account) => account.id === (purchase?.accountId ?? preferred)) ??
    eligible.find((account) => account.status === 'active') ??
    eligible[0];
  const to =
    eligible.find(
      (account) =>
        account.id === settings.lastExchangeAccounts?.to &&
        account.id !== from?.id &&
        (type === 'exchange'
          ? account.currency !== from?.currency
          : account.currency === from?.currency),
    ) ??
    eligible.find(
      (account) =>
        account.id !== from?.id &&
        (type === 'exchange'
          ? account.currency !== from?.currency
          : account.currency === from?.currency),
    );
  const draft: EntryDraft = original
    ? { id: original.id, expectedVersion: original.version, values: transactionToInput(original) }
    : {
        id: newId(),
        values: {
          type,
          accountId: from?.id ?? '',
          toAccountId: to?.id ?? '',
          amount: '',
          receivedAmount: '',
          categoryId: '',
          localDateTime:
            requestedDate && isDateKey(requestedDate)
              ? `${requestedDate}T${localNow().slice(11)}`
              : localNow(),
          note: '',
          statisticsRate: '',
          feeMode: 'none',
          feeAmount: '',
          feeAccountId: from?.id ?? '',
          refundOfTransactionId: purchase?.id ?? '',
          refundSourceAmount: '',
        },
      };
  cache.set(key, draft);
  return draft;
}
export function updateDraft(key: string, draft: EntryDraft) {
  cache.set(key, draft);
}
export function clearDraft(key: string) {
  cache.delete(key);
  clearDraftEdits(key);
}
