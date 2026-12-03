import { writeLedger } from './write-ledger';
import type {
  Account,
  AccountInput,
  AccountStatus,
  Currency,
  LedgerEntry,
  LedgerSnapshot,
  AppSettings,
  TransactionInput,
  ThemeMode,
  StatisticsBasis,
  BudgetInput,
  RecurringInput,
  RecurringRule,
} from '../../domain/models';
import { accountBalance, localToday, newId, validateAccount } from '../../domain/accounts';
import { normalizeRate, parseMoney } from '../../domain/money';
import { validRateMonth, initialMonthlyRates } from '../../domain/monthly-rates';
import { moveMonth } from '../../domain/history';
import { currencies, themeModes } from '../../domain/models';
import type { Database } from './database';
import { saveTransaction, deleteTransaction } from './transaction-repository';
import { readStoredTransactions, isDateKey } from '../../domain/stored-transactions';
import { saveBudget, ensureReport } from './budget-repository';
import {
  refreshRecurring,
  saveRecurring,
  setRecurringStatus,
  resolveOccurrence,
} from './recurring-repository';
import { exportBackup, readBackupData, restoreBackup, safetyBackups } from './backup-repository';
import type { LedgerBackup, RestoreChoices } from '../../domain/backup';

function entryBase(id: string, account: Account, now: string): LedgerEntry {
  return {
    id,
    groupId: id,
    operationId: id,
    accountId: account.id,
    kind: 'opening_balance',
    currency: account.currency,
    amountMinor: '0',
    businessDate: localToday(),
    occurredAt: now,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    utcOffsetMinutes: -new Date().getTimezoneOffset(),
    note: '',
    supersedesId: null,
    actualBalanceMinor: null,
    previousBalanceMinor: null,
    createdAt: now,
    updatedAt: now,
    version: 1,
    deletedAt: null,
  };
}
function checkVersion(account: Account | undefined, expected: number): asserts account is Account {
  if (!account || account.deletedAt) throw new Error('账户不存在，请重新读取账户列表。');
  if (account.version !== expected)
    throw new Error('此账户已在其他页面修改，请关闭表单并重新打开后再保存。');
}
const atomic = writeLedger;

export class LedgerRepository {
  constructor(private readonly db: Database) {}
  async snapshot(): Promise<LedgerSnapshot> {
    const tx = this.db.transaction(
      [
        'accounts',
        'ledgerEntries',
        'appSettings',
        'transactions',
        'budgets',
        'monthlyReports',
        'recurringRules',
        'recurringOccurrences',
        'monthlyRates',
      ],
      'readonly',
    );
    void tx.done.catch(() => undefined);
    const [
      accounts,
      entries,
      settings,
      transactions,
      budgets,
      reports,
      recurringRules,
      recurringOccurrences,
      monthlyRates,
    ] = await Promise.all([
      tx.objectStore('accounts').getAll(),
      tx.objectStore('ledgerEntries').getAll(),
      tx.objectStore('appSettings').get('preferences'),
      tx.objectStore('transactions').getAll(),
      tx.objectStore('budgets').getAll(),
      tx.objectStore('monthlyReports').getAll(),
      tx.objectStore('recurringRules').getAll(),
      tx.objectStore('recurringOccurrences').getAll(),
      tx.objectStore('monthlyRates').getAll(),
    ]);
    await tx.done;
    if (!settings) throw new Error('本地设置记录缺失，请停止操作并检查数据库，不会自动覆盖数据。');
    for (const account of accounts) accountBalance(account, entries);
    const safe = readStoredTransactions(transactions);
    return {
      accounts: accounts
        .filter((account) => !account.deletedAt)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id)),
      entries,
      settings,
      monthlyRates,
      budgets,
      reports,
      recurringRules,
      recurringOccurrences,
      transactions: safe.transactions,
      invalidTransactionCount: safe.invalid,
    };
  }
  refreshRecurring(today?: string) {
    return refreshRecurring(this.db, today);
  }
  saveRecurring(id: string, input: RecurringInput, expected: number) {
    return saveRecurring(this.db, id, input, expected);
  }
  setRecurringStatus(
    id: string,
    expected: number,
    status: RecurringRule['status'],
    resumeDate?: string,
  ) {
    return setRecurringStatus(this.db, id, expected, status, resumeDate);
  }
  resolveOccurrence(
    ruleId: string,
    date: string,
    action: 'confirm' | 'skip',
    input?: TransactionInput,
  ) {
    return resolveOccurrence(this.db, ruleId, date, action, input);
  }
  exportBackup() {
    return exportBackup(this.db);
  }
  backupData() {
    return readBackupData(this.db);
  }
  restoreBackup(
    incoming: LedgerBackup,
    mode: 'merge' | 'replace',
    choices: RestoreChoices,
    expected: string,
    confirmation?: string,
  ) {
    return restoreBackup(this.db, incoming, mode, choices, expected, confirmation);
  }
  safetyBackups() {
    return safetyBackups(this.db);
  }
  async historyRange(start: string, end: string) {
    if (!isDateKey(start) || !isDateKey(end) || start > end) throw new Error('账单日期范围无效。');
    const tx = this.db.transaction(['transactions', 'ledgerEntries'], 'readonly');
    void tx.done.catch(() => undefined);
    const range = IDBKeyRange.bound(start, end);
    const [values, entries] = await Promise.all([
      tx.objectStore('transactions').index('businessDate').getAll(range),
      tx.objectStore('ledgerEntries').index('businessDate').getAll(range),
    ]);
    await tx.done;
    const safe = readStoredTransactions(values);
    return {
      transactions: safe.transactions.filter((item) => !item.deletedAt),
      adjustments: entries.filter((item) => item.kind === 'balance_adjustment' && !item.deletedAt),
      invalid: safe.invalid,
    };
  }
  saveBudget(input: BudgetInput, expected: number) {
    return saveBudget(this.db, input, expected);
  }
  ensureReport(month: string) {
    return ensureReport(this.db, month);
  }
  saveTransaction(
    id: string,
    input: TransactionInput,
    expectedVersion?: number,
    syncAssetRate = false,
  ) {
    return saveTransaction(this.db, id, input, expectedVersion, syncAssetRate);
  }
  deleteTransaction(id: string, expectedVersion: number) {
    return deleteTransaction(this.db, id, expectedVersion);
  }
  async create(id: string, input: AccountInput): Promise<string> {
    const values = validateAccount(input);
    return atomic(this.db, async (tx) => {
      const existing = await tx.objectStore('accounts').get(id);
      if (existing) {
        if (
          existing.name !== values.name ||
          existing.currency !== input.currency ||
          existing.type !== input.type ||
          existing.openingBalance !== values.openingBalance ||
          existing.openingBalanceDate !== values.openingBalanceDate
        )
          throw new Error('该操作已保存，但内容发生变化，请重新打开账户。');
        return id;
      }
      const all = await tx.objectStore('accounts').getAll();
      const now = new Date().toISOString();
      const openingId = values.openingBalanceKnown ? newId() : null;
      const account: Account = {
        id,
        ...values,
        type: input.type,
        currency: input.currency,
        openingEntryId: openingId,
        status: 'active',
        sortOrder: all.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
        lastReconciledAt: null,
        createdAt: now,
        updatedAt: now,
        version: 1,
        deletedAt: null,
      };
      await tx.objectStore('accounts').add(account);
      if (openingId)
        await tx.objectStore('ledgerEntries').add({
          ...entryBase(openingId, account, now),
          amountMinor: values.openingBalance!,
          businessDate: values.openingBalanceDate!,
          note: '建立初始余额基准',
        });
      return id;
    });
  }
  async update(id: string, expected: number, input: AccountInput): Promise<void> {
    const values = validateAccount(input);
    return atomic(this.db, async (tx) => {
      const account = await tx.objectStore('accounts').get(id);
      checkVersion(account, expected);
      const entries = await tx.objectStore('ledgerEntries').index('accountId').getAll(id);
      if (input.currency !== account.currency && entries.length)
        throw new Error('账户已有账本流水，不能更改币种。');
      if (account.openingBalanceKnown && !values.openingBalanceKnown)
        throw new Error('已建立的余额基准不能清空，请填写明确金额（可为 0）。');
      if (
        values.openingBalanceDate &&
        values.openingBalanceDate !== account.openingBalanceDate &&
        entries.some(
          (entry) =>
            entry.kind !== 'opening_balance' &&
            !entry.deletedAt &&
            entry.businessDate < values.openingBalanceDate!,
        )
      )
        throw new Error('新生效日期会排除已有流水，请选择不晚于首笔流水的日期。');
      const now = new Date().toISOString();
      let openingId = account.openingEntryId;
      if (
        values.openingBalanceKnown &&
        (values.openingBalance !== account.openingBalance ||
          values.openingBalanceDate !== account.openingBalanceDate)
      ) {
        openingId = newId();
        await tx.objectStore('ledgerEntries').add({
          ...entryBase(openingId, { ...account, currency: input.currency }, now),
          amountMinor: values.openingBalance!,
          businessDate: values.openingBalanceDate!,
          supersedesId: account.openingEntryId,
          note: account.openingBalanceKnown ? '修改初始余额基准（保留原记录）' : '补设初始余额基准',
        });
      }
      await tx.objectStore('accounts').put({
        ...account,
        ...values,
        type: input.type,
        currency: input.currency,
        openingEntryId: openingId,
        updatedAt: now,
        version: account.version + 1,
      });
    });
  }
  async reconcile(
    id: string,
    expected: number,
    amount: string,
    note: string,
    operationId: string,
  ): Promise<void> {
    const actual = parseMoney(amount);
    if (note.length > 500) throw new Error('备注不能超过 500 个字符。');
    return atomic(this.db, async (tx) => {
      const duplicate = await tx.objectStore('ledgerEntries').index('operationId').get(operationId);
      if (duplicate) {
        if (duplicate.accountId !== id || duplicate.actualBalanceMinor !== actual)
          throw new Error('该核对操作已保存，请重新打开账户查看。');
        return;
      }
      const account = await tx.objectStore('accounts').get(id);
      checkVersion(account, expected);
      const entries = await tx.objectStore('ledgerEntries').index('accountId').getAll(id);
      const balance = accountBalance(account, entries);
      if (!balance.known) throw new Error('余额基准未知，请先设置初始余额，再核对差额。');
      const now = new Date().toISOString();
      await tx.objectStore('ledgerEntries').add({
        ...entryBase(operationId, account, now),
        kind: 'balance_adjustment',
        amountMinor: (BigInt(actual) - BigInt(balance.minor!)).toString(),
        previousBalanceMinor: balance.minor,
        actualBalanceMinor: actual,
        note: note.trim() || '手动核对余额',
      });
      await tx
        .objectStore('accounts')
        .put({ ...account, lastReconciledAt: now, updatedAt: now, version: account.version + 1 });
    });
  }
  async setStatus(
    id: string,
    expected: number,
    status: AccountStatus,
    confirmed = false,
  ): Promise<void> {
    if (!['active', 'hidden', 'archived'].includes(status)) throw new Error('账户状态无效。');
    return atomic(this.db, async (tx) => {
      const account = await tx.objectStore('accounts').get(id);
      checkVersion(account, expected);
      if (status === 'archived' && account.status !== 'archived') {
        const entries = await tx.objectStore('ledgerEntries').index('accountId').getAll(id);
        const balance = accountBalance(account, entries);
        if ((!balance.known || BigInt(balance.minor!) !== 0n) && !confirmed)
          throw new Error('账户仍有余额或余额未知，请确认后再归档。');
      }
      await tx.objectStore('accounts').put({
        ...account,
        status,
        version: account.version + 1,
        updatedAt: new Date().toISOString(),
      });
    });
  }
  async move(id: string, expected: number, direction: -1 | 1): Promise<void> {
    return atomic(this.db, async (tx) => {
      const account = await tx.objectStore('accounts').get(id);
      checkVersion(account, expected);
      const list = (await tx.objectStore('accounts').getAll())
        .filter((item) => item.status === account.status && !item.deletedAt)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
      const index = list.findIndex((item) => item.id === id);
      const other = list[index + direction];
      if (!other) return;
      [list[index], list[index + direction]] = [other, account];
      const now = new Date().toISOString();
      for (let position = 0; position < list.length; position++) {
        const item = list[position];
        await tx
          .objectStore('accounts')
          .put({ ...item, sortOrder: position, updatedAt: now, version: item.version + 1 });
      }
    });
  }
  async refreshMonthlyRates(today = localToday()): Promise<void> {
    const month = today.slice(0, 7);
    if (!validRateMonth(month)) return;
    const [meta, current, previous] = await Promise.all([
      this.db.get('syncMeta', 'state'),
      this.db.get('monthlyRates', month),
      this.db.get('monthlyRates', moveMonth(month, -1)),
    ]);
    if (meta?.monthlyRatesInitialized && (current || !previous)) return;
    await writeLedger(this.db, async (tx) => {
      const meta = (await tx.objectStore('syncMeta').get('state'))!;
      const rows = await tx.objectStore('transactions').getAll();
      const settings = await tx.objectStore('appSettings').get('preferences');
      const now = new Date().toISOString();
      if (!meta.monthlyRatesInitialized && rows.length) {
        for (const rate of initialMonthlyRates(rows, settings?.assetRate ?? null, now))
          if (!(await tx.objectStore('monthlyRates').get(rate.month)))
            await tx.objectStore('monthlyRates').add(rate);
        await tx.objectStore('syncMeta').put({ ...meta, monthlyRatesInitialized: true });
      }
      const previous = await tx.objectStore('monthlyRates').get(moveMonth(month, -1));
      if (!(await tx.objectStore('monthlyRates').get(month)) && previous && !previous.deletedAt)
        await tx.objectStore('monthlyRates').add({
          id: month,
          month,
          rate: previous.rate,
          source: 'carried',
          createdAt: now,
          updatedAt: now,
          version: 1,
          deletedAt: null,
        });
    });
  }
  async saveMonthlyRate(month: string, value: string, expectedVersion: number): Promise<void> {
    if (!validRateMonth(month)) throw new Error('月份无效。');
    const rate = normalizeRate(value);
    await writeLedger(this.db, async (tx) => {
      const current = await tx.objectStore('monthlyRates').get(month);
      if ((current?.version ?? 0) !== expectedVersion)
        throw new Error('该月汇率已在其他页面修改，请关闭表单并重新打开。');
      const now = new Date().toISOString();
      await tx.objectStore('monthlyRates').put({
        id: month,
        month,
        rate,
        source: 'manual',
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
        version: expectedVersion + 1,
        deletedAt: null,
      });
    });
  }
  async settings(patch: {
    defaultCurrency?: Currency;
    hideAmounts?: boolean;
    themeMode?: ThemeMode;
    statisticsBasis?: StatisticsBasis;
    assetRate?: string;
  }): Promise<void> {
    if (patch.defaultCurrency !== undefined && !currencies.includes(patch.defaultCurrency))
      throw new Error('统计币种无效。');
    if (patch.hideAmounts !== undefined && typeof patch.hideAmounts !== 'boolean')
      throw new Error('隐私设置无效。');
    if (patch.themeMode !== undefined && !themeModes.includes(patch.themeMode))
      throw new Error('外观模式无效。');
    if (
      patch.statisticsBasis !== undefined &&
      !['reference', 'historical'].includes(patch.statisticsBasis)
    )
      throw new Error('统计口径无效。');
    const rate = patch.assetRate === undefined ? undefined : normalizeRate(patch.assetRate);
    await writeLedger(this.db, async (tx) => {
      const current = await tx.objectStore('appSettings').get('preferences');
      if (!current) throw new Error('设置记录缺失，请重新读取数据库。');
      const now = new Date().toISOString();
      const next: AppSettings = {
        ...current,
        ...(patch.defaultCurrency === undefined ? {} : { defaultCurrency: patch.defaultCurrency }),
        ...(patch.hideAmounts === undefined ? {} : { hideAmounts: patch.hideAmounts }),
        ...(patch.themeMode === undefined ? {} : { themeMode: patch.themeMode }),
        ...(patch.statisticsBasis === undefined ? {} : { statisticsBasis: patch.statisticsBasis }),
        ...(rate === undefined ? {} : { assetRate: rate, rateConfirmedAt: now }),
        updatedAt: now,
        version: current.version + 1,
      };
      await tx.objectStore('appSettings').put(next);
    });
  }
}
