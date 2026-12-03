import type { Account, LedgerEntry, LedgerTransaction, Minor } from './models';
import { convertAssets } from './money';

type TimedRecord = Pick<LedgerTransaction, 'occurredAt' | 'createdAt' | 'id'>;
type RunningBalance = { account: Account; known: boolean; delta: bigint };
export function compareLedgerTime(a: TimedRecord, b: TimedRecord): number {
  return (
    a.occurredAt.localeCompare(b.occurredAt) ||
    a.createdAt.localeCompare(b.createdAt) ||
    a.id.localeCompare(b.id)
  );
}
export interface TransactionAssets {
  myr: Minor;
  cny: Minor;
  totalMYR: Minor | null;
  totalCNY: Minor | null;
  knownAccounts: number;
  unknownAccounts: number;
}

/** Reconstruct each transaction's post-event assets from the current ledger.
 * Uses the current confirmed valuation rate, not an unavailable historical FX snapshot.
 * Opening balances are day-start baselines; all legs of one transaction are indivisible.
 */
export function transactionAssetBalances(
  accounts: Account[],
  entries: LedgerEntry[],
  transactions: LedgerTransaction[],
  assetRate: string | null,
): Map<string, TransactionAssets> {
  const activeEntries = entries.filter((entry) => !entry.deletedAt);
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const entryById = new Map(activeEntries.map((entry) => [entry.id, entry]));
  const wrongCurrency = new Set(
    activeEntries
      .filter((entry) => {
        const account = accountById.get(entry.accountId);
        return account && account.currency !== entry.currency;
      })
      .map((entry) => entry.accountId),
  );
  const balances = new Map(
    accounts
      .filter((account) => !account.deletedAt)
      .map<[string, RunningBalance]>((account) => {
        const baseline = entryById.get(account.openingEntryId ?? '');
        const known =
          account.openingBalanceKnown &&
          account.openingBalance !== null &&
          !!account.openingBalanceDate &&
          !!baseline &&
          baseline.accountId === account.id &&
          baseline.kind === 'opening_balance' &&
          baseline.currency === account.currency &&
          baseline.amountMinor === account.openingBalance &&
          baseline.businessDate === account.openingBalanceDate &&
          !wrongCurrency.has(account.id);
        return [account.id, { account, known, delta: 0n }];
      }),
  );
  const byTransaction = new Map<string, LedgerEntry[]>();
  const events: { record: TimedRecord; entries: LedgerEntry[]; transaction?: LedgerTransaction }[] =
    [];
  for (const entry of activeEntries) {
    if (entry.kind === 'opening_balance') continue;
    if (entry.transactionId) {
      const group = byTransaction.get(entry.transactionId) ?? [];
      group.push(entry);
      byTransaction.set(entry.transactionId, group);
    } else events.push({ record: entry, entries: [entry] });
  }
  for (const transaction of transactions.filter((item) => !item.deletedAt))
    events.push({
      record: transaction,
      entries: byTransaction.get(transaction.id) ?? [],
      transaction,
    });
  events.sort((a, b) => compareLedgerTime(a.record, b.record));
  const result = new Map<string, TransactionAssets>();
  for (const event of events) {
    for (const entry of event.entries) {
      const balance = balances.get(entry.accountId);
      if (balance?.known && entry.businessDate >= balance.account.openingBalanceDate!)
        balance.delta += BigInt(entry.amountMinor);
    }
    if (!event.transaction) continue;
    let myr = 0n,
      cny = 0n,
      knownAccounts = 0,
      unknownAccounts = 0;
    for (const { account, known, delta } of balances.values()) {
      if (!known || account.openingBalanceDate! > event.transaction.businessDate) {
        unknownAccounts++;
        continue;
      }
      knownAccounts++;
      const balance = BigInt(account.openingBalance!) + delta;
      if (account.currency === 'MYR') myr += balance;
      else cny += balance;
    }
    result.set(event.transaction.id, {
      myr: myr.toString(),
      cny: cny.toString(),
      knownAccounts,
      unknownAccounts,
      totalMYR:
        assetRate && knownAccounts
          ? convertAssets(myr.toString(), cny.toString(), assetRate, 'MYR')
          : null,
      totalCNY:
        assetRate && knownAccounts
          ? convertAssets(myr.toString(), cny.toString(), assetRate, 'CNY')
          : null,
    });
  }
  return result;
}
