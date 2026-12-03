import { accountTypes, currencies } from './models';
import type { Account, AccountInput, LedgerEntry, Minor } from './models';
import { parseMoney } from './money';

export function newId(): string {
  // getRandomValues also works on an HTTP LAN preview, unlike randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
export function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
export function validateDate(value: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value ||
    value > localToday()
  ) {
    throw new Error('请选择有效的余额生效日期，不能晚于今天。');
  }
}
export function validateAccount(input: AccountInput) {
  const name = input.name.trim();
  if (!name || name.length > 60) throw new Error('账户名称不能为空，且不能超过 60 个字符。');
  if (!Object.hasOwn(accountTypes, input.type)) throw new Error('账户类型无效。');
  if (!currencies.includes(input.currency)) throw new Error('仅支持 MYR 或 CNY 币种。');
  const known = input.openingAmount.trim() !== '';
  const openingBalance = known ? parseMoney(input.openingAmount) : null;
  if (known) validateDate(input.openingDate);
  return {
    name,
    openingBalance,
    openingBalanceDate: known ? input.openingDate : null,
    openingBalanceKnown: known,
  };
}
export function accountBalance(
  account: Account,
  entries: LedgerEntry[],
): { known: boolean; minor: Minor | null; recordedChange: Minor } {
  const own = entries.filter((entry) => entry.accountId === account.id && !entry.deletedAt);
  if (own.some((entry) => entry.currency !== account.currency))
    throw new Error(`账户「${account.name}」的流水币种不一致，请停止操作并检查数据。`);
  const changes = own.filter(
    (entry) =>
      entry.kind !== 'opening_balance' &&
      entry.businessDate <= localToday() &&
      (!account.openingBalanceDate || entry.businessDate >= account.openingBalanceDate),
  );
  const delta = changes.reduce((sum, entry) => sum + BigInt(entry.amountMinor), 0n);
  if (!account.openingBalanceKnown)
    return { known: false, minor: null, recordedChange: delta.toString() };
  const baseline = own.find(
    (entry) => entry.id === account.openingEntryId && entry.kind === 'opening_balance',
  );
  if (
    !baseline ||
    baseline.amountMinor !== account.openingBalance ||
    baseline.businessDate !== account.openingBalanceDate
  )
    throw new Error(`账户「${account.name}」的余额基准不完整，请停止操作并检查数据。`);
  return {
    known: true,
    minor: (BigInt(baseline.amountMinor) + delta).toString(),
    recordedChange: delta.toString(),
  };
}
export function assetSummary(accounts: Account[], entries: LedgerEntry[]) {
  let myr = 0n,
    cny = 0n,
    unknown = 0;
  for (const account of accounts.filter((value) => !value.deletedAt)) {
    const balance = accountBalance(account, entries);
    if (!balance.known) {
      unknown++;
      continue;
    }
    if (account.currency === 'MYR') myr += BigInt(balance.minor!);
    else cny += BigInt(balance.minor!);
  }
  return { myr: myr.toString(), cny: cny.toString(), unknown };
}
/** Reserved statistical classification; opening/adjustment never count as income/expense. */
export function cashflowEffect(entry: LedgerEntry): 'income' | 'expense' | null {
  return entry.kind === 'income' || entry.kind === 'expense' ? entry.kind : null;
}
