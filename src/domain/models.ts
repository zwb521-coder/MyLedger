export const currencies = ['MYR', 'CNY'] as const;
export type Currency = (typeof currencies)[number];
export const accountTypes = {
  bank: '银行卡',
  wallet: '电子钱包',
  cash: '现金',
  other: '其他',
} as const;
export type AccountType = keyof typeof accountTypes;
export type AccountStatus = 'active' | 'hidden' | 'archived';
/** Signed base-10 integer string in minor currency units; never a formatted amount. */
export type Minor = string;

export interface Versioned {
  id: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  deletedAt: string | null;
}
export interface Account extends Versioned {
  name: string;
  type: AccountType;
  currency: Currency;
  openingBalance: Minor | null;
  openingBalanceDate: string | null;
  openingBalanceKnown: boolean;
  openingEntryId: string | null;
  status: AccountStatus;
  sortOrder: number;
  lastReconciledAt: string | null;
}
export type EntryKind =
  | 'opening_balance'
  | 'balance_adjustment'
  | 'income'
  | 'expense'
  | 'transfer'
  | 'exchange'
  | 'refund';
export interface LedgerEntry extends Versioned {
  transactionId?: string | null;
  entryRole?: 'main' | 'out' | 'in' | 'fee';
  categoryId?: string | null;
  accountId: string;
  groupId: string;
  operationId: string;
  kind: EntryKind;
  currency: Currency;
  amountMinor: Minor;
  businessDate: string;
  occurredAt: string;
  timeZone: string;
  utcOffsetMinutes: number;
  note: string;
  supersedesId: string | null;
  actualBalanceMinor: Minor | null;
  previousBalanceMinor: Minor | null;
}
export const themeModes = ['system', 'light', 'dark'] as const;
export type ThemeMode = (typeof themeModes)[number];
export type StatisticsBasis = 'reference' | 'historical';
export interface MonthlyRate extends Versioned {
  month: string;
  rate: string;
  source: 'initial' | 'manual' | 'carried' | 'exchange';
}
export interface AppSettings {
  key: 'preferences';
  defaultCurrency: Currency;
  assetRate: string | null;
  rateConfirmedAt: string | null;
  hideAmounts: boolean;
  themeMode?: ThemeMode;
  statisticsBasis?: StatisticsBasis;
  createdAt: string;
  updatedAt: string;
  version: number;
  lastExpenseAccountId?: string | null;
  lastIncomeAccountId?: string | null;
  lastTransferFromId?: string | null;
  lastExchangeAccounts?: { from: string; to: string } | null;
}
export interface LedgerSnapshot {
  monthlyRates?: MonthlyRate[];
  recurringRules?: RecurringRule[];
  recurringOccurrences?: RecurringOccurrence[];
  budgets?: MonthlyBudget[];
  reports?: MonthlyReportRecord[];
  invalidTransactionCount?: number;
  accounts: Account[];
  entries: LedgerEntry[];
  settings: AppSettings;
  transactions: LedgerTransaction[];
}
export type RecurringFrequency = 'weekly' | 'monthly' | 'yearly';
export interface RecurringRule extends Versioned {
  name: string;
  transactionType: 'expense';
  expectedAmount: Minor;
  currency: Currency;
  categoryId: string;
  accountId: string;
  frequency: RecurringFrequency;
  interval: number;
  startDate: string;
  nextDueDate: string | null;
  endDate: string | null;
  status: 'active' | 'paused' | 'cancelled';
  note: string;
}
export interface RecurringOccurrence extends Versioned {
  ruleId: string;
  scheduledDate: string;
  name: string;
  expectedAmount: Minor;
  currency: Currency;
  accountId: string;
  categoryId: string;
  note: string;
  actualPaymentDate: string | null;
  actualAmount: Minor | null;
  actualCurrency: Currency | null;
  actualAccountId: string | null;
  status: 'pending' | 'confirmed' | 'skipped';
  linkedTransactionId: string | null;
  paymentAttempt: number;
  previousTransactionIds: string[];
  resolutionNote: string;
}
export interface RecurringInput {
  name: string;
  amount: string;
  currency: Currency;
  categoryId: string;
  accountId: string;
  frequency: RecurringFrequency;
  interval: number;
  startDate: string;
  endDate: string;
  note: string;
}
export interface MonthlyBudget extends Versioned {
  month: string;
  currency: Currency;
  totalBudget: Minor | null;
  categoryBudgets: Record<string, Minor>;
}
/** Availability metadata only: report amounts are always recomputed from live transactions. */
export interface MonthlyReportRecord extends Versioned {
  month: string;
}
export interface BudgetInput {
  month: string;
  currency: Currency;
  total: string;
  categories: Record<string, string>;
}
export type TransactionType = 'income' | 'expense' | 'transfer' | 'exchange' | 'refund';
export interface Fee {
  id: string;
  mode: 'included' | 'separate';
  accountId: string;
  currency: Currency;
  amountMinor: Minor;
}
export interface LedgerTransaction extends Versioned {
  type: TransactionType;
  groupId: string;
  accountId: string;
  currency: Currency;
  amountMinor: Minor;
  toAccountId: string | null;
  toCurrency: Currency | null;
  receivedMinor: Minor | null;
  categoryId: string | null;
  note: string;
  businessDate: string;
  localDateTime: string;
  occurredAt: string;
  timeZone: string;
  utcOffsetMinutes: number;
  statisticsRate: string | null;
  exchangeRate: { myrMinor: Minor; cnyMinor: Minor } | null;
  fee: Fee | null;
  refundOfTransactionId: string | null;
  refundSourceMinor: Minor | null;
  refundSourceCurrency: Currency | null;
}
export interface TransactionInput {
  type: TransactionType;
  accountId: string;
  toAccountId: string;
  amount: string;
  receivedAmount: string;
  categoryId: string;
  localDateTime: string;
  note: string;
  statisticsRate: string;
  feeMode: 'none' | 'separate' | 'included';
  feeAmount: string;
  feeAccountId: string;
  refundOfTransactionId: string;
  refundSourceAmount: string;
}
export interface AccountInput {
  name: string;
  type: AccountType;
  currency: Currency;
  openingAmount: string;
  openingDate: string;
}
export function defaultSettings(): AppSettings {
  const now = new Date().toISOString();
  return {
    key: 'preferences',
    defaultCurrency: 'MYR',
    assetRate: null,
    rateConfirmedAt: null,
    hideAmounts: false,
    themeMode: 'system',
    statisticsBasis: 'reference',
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
}
