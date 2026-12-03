import type {
  Account,
  AppSettings,
  LedgerEntry,
  LedgerTransaction,
  MonthlyBudget,
  RecurringOccurrence,
  RecurringRule,
  MonthlyRate,
} from './models';
import { accountBalance } from './accounts';
import { expenseCategories, incomeCategories, feeCategoryId } from './categories';
import { isDateKey, readStoredTransaction } from './stored-transactions';
import { normalizeRate } from './money';
import { transactionEntries } from './transactions';
import { nextScheduled, occurrenceId } from './recurring';
import { validRateMonth } from './monthly-rates';

export interface BackupCategory {
  id: string;
  name: string;
  type: 'expense' | 'income';
}
export interface BackupData {
  monthlyRates: MonthlyRate[];
  accounts: Account[];
  ledgerEntries: LedgerEntry[];
  transactions: LedgerTransaction[];
  appSettings: AppSettings[];
  budgets: MonthlyBudget[];
  recurringRules: RecurringRule[];
  recurringOccurrences: RecurringOccurrence[];
  categories: BackupCategory[];
}
export interface LedgerBackup {
  format: 'qingji-ledger';
  formatVersion: 2;
  schemaVersion: number;
  createdAt: string;
  ledger: { name: string; currencies: ['MYR', 'CNY'] };
  data: BackupData;
  sync?: {
    state: 'local' | 'pending' | 'confirmed';
    pendingOperations: number;
    pendingEntityKeys: string[];
    lastSyncedAt: string | null;
    note: string;
  };
}
export const dataStores = [
  'monthlyRates',
  'accounts',
  'ledgerEntries',
  'transactions',
  'appSettings',
  'budgets',
  'recurringRules',
  'recurringOccurrences',
] as const;
export const categoryCatalog: BackupCategory[] = [
  ...expenseCategories,
  ...incomeCategories,
  { id: feeCategoryId, name: '手续费', type: 'expense' },
];
export const MAX_BACKUP_BYTES = 20 * 1024 * 1024;
const versionKeys = ['id', 'createdAt', 'updatedAt', 'version', 'deletedAt'];
const exportKeys: Record<(typeof dataStores)[number], string[]> = {
  monthlyRates: [...versionKeys, 'month', 'rate', 'source'],
  accounts: [
    ...versionKeys,
    'name',
    'type',
    'currency',
    'openingBalance',
    'openingBalanceDate',
    'openingBalanceKnown',
    'openingEntryId',
    'status',
    'sortOrder',
    'lastReconciledAt',
  ],
  ledgerEntries: [
    ...versionKeys,
    'transactionId',
    'entryRole',
    'categoryId',
    'accountId',
    'groupId',
    'operationId',
    'kind',
    'currency',
    'amountMinor',
    'businessDate',
    'occurredAt',
    'timeZone',
    'utcOffsetMinutes',
    'note',
    'supersedesId',
    'actualBalanceMinor',
    'previousBalanceMinor',
  ],
  transactions: [
    ...versionKeys,
    'type',
    'groupId',
    'accountId',
    'currency',
    'amountMinor',
    'toAccountId',
    'toCurrency',
    'receivedMinor',
    'categoryId',
    'note',
    'businessDate',
    'localDateTime',
    'occurredAt',
    'timeZone',
    'utcOffsetMinutes',
    'statisticsRate',
    'exchangeRate',
    'fee',
    'refundOfTransactionId',
    'refundSourceMinor',
    'refundSourceCurrency',
  ],
  appSettings: [
    'key',
    'defaultCurrency',
    'assetRate',
    'rateConfirmedAt',
    'hideAmounts',
    'themeMode',
    'statisticsBasis',
    'createdAt',
    'updatedAt',
    'version',
    'lastExpenseAccountId',
    'lastIncomeAccountId',
    'lastTransferFromId',
    'lastExchangeAccounts',
  ],
  budgets: [...versionKeys, 'month', 'currency', 'totalBudget', 'categoryBudgets'],
  recurringRules: [
    ...versionKeys,
    'name',
    'transactionType',
    'expectedAmount',
    'currency',
    'categoryId',
    'accountId',
    'frequency',
    'interval',
    'startDate',
    'nextDueDate',
    'endDate',
    'status',
    'note',
  ],
  recurringOccurrences: [
    ...versionKeys,
    'ruleId',
    'scheduledDate',
    'name',
    'expectedAmount',
    'currency',
    'accountId',
    'categoryId',
    'note',
    'actualPaymentDate',
    'actualAmount',
    'actualCurrency',
    'actualAccountId',
    'status',
    'linkedTransactionId',
    'paymentAttempt',
    'previousTransactionIds',
    'resolutionNote',
  ],
};
function pick(value: object, keys: string[]) {
  return Object.fromEntries(
    keys
      .filter((key) => Object.hasOwn(value, key))
      .map((key) => [key, (value as Record<string, unknown>)[key]]),
  );
}
/** Export only application data fields; never serialize browser sessions or unknown auth extensions. */
export function createBackup(data: BackupData): LedgerBackup {
  const cleaned = Object.fromEntries(
    dataStores.map((store) => [
      store,
      data[store].map((value) => {
        const result = pick(value, exportKeys[store]);
        if (result.fee && typeof result.fee === 'object')
          result.fee = pick(result.fee, ['id', 'mode', 'accountId', 'currency', 'amountMinor']);
        if (result.exchangeRate && typeof result.exchangeRate === 'object')
          result.exchangeRate = pick(result.exchangeRate, ['myrMinor', 'cnyMinor']);
        if (result.lastExchangeAccounts && typeof result.lastExchangeAccounts === 'object')
          result.lastExchangeAccounts = pick(result.lastExchangeAccounts, ['from', 'to']);
        return result;
      }),
    ]),
  ) as unknown as BackupData;
  cleaned.categories = data.categories.map((c) => ({ id: c.id, name: c.name, type: c.type }));
  return {
    format: 'qingji-ledger',
    formatVersion: 2,
    schemaVersion: 7,
    createdAt: new Date().toISOString(),
    ledger: { name: '轻记个人账本', currencies: ['MYR', 'CNY'] },
    data: cleaned,
  };
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
function need(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`备份校验失败：${message}`);
}
function str(v: unknown, max = 1000): v is string {
  return typeof v === 'string' && v.length <= max;
}
function id(v: unknown): v is string {
  return str(v) && v.length > 0 && !['__proto__', 'constructor', 'prototype'].includes(v);
}
function minor(v: unknown): v is string {
  return typeof v === 'string' && /^-?(0|[1-9]\d{0,29})$/.test(v) && v !== '-0';
}
function positive(v: unknown) {
  return minor(v) && BigInt(v) > 0n && BigInt(v) < 100000000000000n;
}
function unit(v: unknown) {
  return v === 'MYR' || v === 'CNY';
}
function date(v: unknown): v is string {
  return typeof v === 'string' && isDateKey(v) && v >= '1900-01-01';
}
function stamp(v: unknown): v is string {
  return str(v, 40) && Number.isFinite(Date.parse(v));
}
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function version(v: {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}) {
  need(
    id(v.id) &&
      Number.isInteger(v.version) &&
      v.version > 0 &&
      stamp(v.createdAt) &&
      stamp(v.updatedAt) &&
      (v.deletedAt === null || stamp(v.deletedAt)),
    '记录 ID、版本或时间无效',
  );
}
function unique(values: { id: string }[], label: string) {
  need(new Set(values.map((v) => v.id)).size === values.length, `${label}包含重复 ID`);
}
function categoryExists(data: BackupData, categoryId: string | null, type?: string) {
  return data.categories.some((c) => c.id === categoryId && (!type || c.type === type));
}
const entrySignature = (e: LedgerEntry) =>
  canonical([
    e.groupId,
    e.accountId,
    e.currency,
    e.amountMinor,
    e.kind,
    e.entryRole ?? 'main',
    e.categoryId ?? null,
    e.businessDate,
    e.occurredAt,
  ]);
export function validateBackupData(data: BackupData): void {
  need(record(data), '缺少数据对象');
  for (const store of [...dataStores, 'categories'] as const) {
    need(
      Array.isArray(data[store]) && data[store].length <= 100000,
      `${store}须为最多十万条的数组`,
    );
    for (const row of data[store]) need(record(row), `${store}含无效记录`);
    if (store !== 'appSettings') unique(data[store] as { id: string }[], store);
  }
  for (const category of data.categories)
    need(
      id(category.id) && str(category.name, 100) && ['expense', 'income'].includes(category.type),
      '分类格式无效',
    );
  const accountMap = new Map(data.accounts.map((a) => [a.id, a]));
  const transactionMap = new Map(data.transactions.map((t) => [t.id, t]));
  const entryMap = new Map(data.ledgerEntries.map((e) => [e.id, e]));
  const rules = new Map(data.recurringRules.map((r) => [r.id, r]));
  const operationIds = new Set<string>();
  for (const account of data.accounts) {
    version(account);
    need(
      str(account.name, 60) &&
        account.name.trim() &&
        ['bank', 'wallet', 'cash', 'other'].includes(account.type) &&
        unit(account.currency) &&
        ['active', 'hidden', 'archived'].includes(account.status) &&
        Number.isInteger(account.sortOrder),
      '账户字段无效',
    );
    need(
      typeof account.openingBalanceKnown === 'boolean' &&
        (account.lastReconciledAt === null || stamp(account.lastReconciledAt)),
      '账户基准或核对时间无效',
    );
    if (account.openingBalanceKnown) {
      const baseline = entryMap.get(account.openingEntryId!);
      need(
        minor(account.openingBalance) &&
          date(account.openingBalanceDate) &&
          baseline &&
          !baseline.deletedAt &&
          baseline.kind === 'opening_balance' &&
          baseline.accountId === account.id &&
          baseline.amountMinor === account.openingBalance &&
          baseline.businessDate === account.openingBalanceDate,
        '账户期初基准关联不完整',
      );
    } else
      need(
        account.openingBalance === null &&
          account.openingBalanceDate === null &&
          account.openingEntryId === null,
        '未知余额不能伪造基准',
      );
  }
  for (const entry of data.ledgerEntries) {
    version(entry);
    const account = accountMap.get(entry.accountId);
    need(
      account &&
        entry.currency === account.currency &&
        minor(entry.amountMinor) &&
        date(entry.businessDate) &&
        stamp(entry.occurredAt) &&
        str(entry.timeZone) &&
        Number.isInteger(entry.utcOffsetMinutes) &&
        str(entry.note, 500),
      '流水金额、账户、日期或币种无效',
    );
    need(
      id(entry.groupId) && id(entry.operationId) && !operationIds.has(entry.operationId),
      '流水操作键重复或无效',
    );
    operationIds.add(entry.operationId);
    need(
      [
        'opening_balance',
        'balance_adjustment',
        'income',
        'expense',
        'transfer',
        'exchange',
        'refund',
      ].includes(entry.kind),
      '流水类型无效',
    );
    if (entry.supersedesId)
      need(entryMap.get(entry.supersedesId)?.accountId === entry.accountId, '期初基准修订关联无效');
    if (entry.kind === 'balance_adjustment')
      need(
        minor(entry.actualBalanceMinor) &&
          minor(entry.previousBalanceMinor) &&
          BigInt(entry.actualBalanceMinor) - BigInt(entry.previousBalanceMinor) ===
            BigInt(entry.amountMinor),
        '核对调整差额不一致',
      );
    if (!['opening_balance', 'balance_adjustment'].includes(entry.kind)) {
      const transaction = transactionMap.get(entry.transactionId!);
      need(transaction && (entry.deletedAt || !transaction.deletedAt), '流水缺少有效逻辑交易');
    } else need(!entry.transactionId, '基准或调整不能伪装交易流水');
  }
  const activeEntries = new Map<string, LedgerEntry[]>();
  for (const e of data.ledgerEntries.filter((e) => !e.deletedAt && e.transactionId)) {
    const list = activeEntries.get(e.transactionId!) ?? [];
    list.push(e);
    activeEntries.set(e.transactionId!, list);
  }
  const refunds = new Map<string, bigint>();
  for (const transaction of data.transactions) {
    version(transaction);
    need(readStoredTransaction(transaction), '交易核心字段损坏');
    need(
      str(transaction.note, 500) &&
        str(transaction.localDateTime, 20) &&
        transaction.localDateTime.slice(0, 10) === transaction.businessDate &&
        str(transaction.timeZone) &&
        Number.isInteger(transaction.utcOffsetMinutes) &&
        transaction.groupId === transaction.id &&
        positive(transaction.amountMinor),
      '交易金额/时间或操作组无效',
    );
    need(
      accountMap.get(transaction.accountId)?.currency === transaction.currency,
      '交易主账户关联无效',
    );
    if (transaction.statisticsRate !== null)
      need(
        normalizeRate(transaction.statisticsRate) === transaction.statisticsRate,
        '历史统计汇率无效',
      );
    if (transaction.type === 'income' || transaction.type === 'expense')
      need(categoryExists(data, transaction.categoryId, transaction.type), '收入/消费分类关联无效');
    if (transaction.type === 'transfer' || transaction.type === 'exchange') {
      need(
        accountMap.get(transaction.toAccountId!)?.currency === transaction.toCurrency &&
          positive(transaction.receivedMinor),
        '资金转移缺少有效转入账户或到账额',
      );
      if (transaction.type === 'exchange')
        need(
          canonical(transaction.exchangeRate) ===
            canonical(
              transaction.currency === 'MYR'
                ? { myrMinor: transaction.amountMinor, cnyMinor: transaction.receivedMinor }
                : { myrMinor: transaction.receivedMinor, cnyMinor: transaction.amountMinor },
            ),
          '换汇成交比值不一致',
        );
      if (transaction.type === 'transfer')
        need(
          BigInt(transaction.amountMinor) ===
            BigInt(transaction.receivedMinor!) +
              (transaction.fee?.mode === 'included' ? BigInt(transaction.fee.amountMinor) : 0n),
          '同币转账金额不守恒',
        );
    } else
      need(
        !transaction.toAccountId &&
          !transaction.toCurrency &&
          !transaction.receivedMinor &&
          !transaction.exchangeRate &&
          !transaction.fee,
        '普通交易含非法资金转移组件',
      );
    if (transaction.fee)
      need(
        id(transaction.fee.id) &&
          positive(transaction.fee.amountMinor) &&
          accountMap.get(transaction.fee.accountId)?.currency === transaction.fee.currency &&
          ['included', 'separate'].includes(transaction.fee.mode) &&
          (transaction.fee.mode !== 'included' ||
            transaction.fee.accountId === transaction.toAccountId),
        '手续费关联无效',
      );
    if (transaction.type === 'refund') {
      const source = transactionMap.get(transaction.refundOfTransactionId!);
      need(
        source &&
          source.type === 'expense' &&
          (transaction.deletedAt || !source.deletedAt) &&
          source.currency === transaction.refundSourceCurrency &&
          source.categoryId === transaction.categoryId &&
          positive(transaction.refundSourceMinor) &&
          source.statisticsRate === transaction.statisticsRate &&
          transaction.occurredAt >= source.occurredAt,
        '退款原消费、分类、日期或汇率关联无效',
      );
      need(
        transaction.currency !== source.currency ||
          transaction.amountMinor === transaction.refundSourceMinor,
        '同币退款到账额不一致',
      );
      if (!transaction.deletedAt)
        refunds.set(
          source.id,
          (refunds.get(source.id) ?? 0n) + BigInt(transaction.refundSourceMinor!),
        );
    } else
      need(
        !transaction.refundOfTransactionId &&
          !transaction.refundSourceMinor &&
          !transaction.refundSourceCurrency,
        '非退款交易含退款关联',
      );
    const expected = transaction.deletedAt
      ? []
      : transactionEntries(transaction).map(entrySignature).sort();
    need(
      canonical((activeEntries.get(transaction.id) ?? []).map(entrySignature).sort()) ===
        canonical(expected),
      `交易 ${transaction.id} 的资金流水不完整或重复`,
    );
  }
  for (const [id, amount] of refunds)
    need(amount <= BigInt(transactionMap.get(id)!.amountMinor), '累计退款超出原消费');
  need(data.appSettings.length === 1, '必须恰有一条应用偏好');
  const settings = data.appSettings[0];
  for (const rate of data.monthlyRates) {
    version(rate);
    need(
      validRateMonth(rate.month) &&
        rate.id === rate.month &&
        rate.deletedAt === null &&
        str(rate.rate, 20) &&
        normalizeRate(rate.rate) === rate.rate &&
        ['initial', 'manual', 'carried', 'exchange'].includes(rate.source),
      '月度汇率格式无效',
    );
  }
  need(
    settings.key === 'preferences' &&
      unit(settings.defaultCurrency) &&
      typeof settings.hideAmounts === 'boolean' &&
      stamp(settings.createdAt) &&
      stamp(settings.updatedAt) &&
      Number.isInteger(settings.version) &&
      settings.version > 0,
    '应用偏好无效',
  );
  need(
    !settings.themeMode || ['system', 'light', 'dark'].includes(settings.themeMode),
    '外观偏好无效',
  );
  need(
    !settings.statisticsBasis || ['reference', 'historical'].includes(settings.statisticsBasis),
    '统计偏好无效',
  );
  if (settings.assetRate !== null)
    need(
      normalizeRate(settings.assetRate) === settings.assetRate && stamp(settings.rateConfirmedAt),
      '参考汇率缺少确认或格式无效',
    );
  for (const key of ['lastExpenseAccountId', 'lastIncomeAccountId', 'lastTransferFromId'] as const)
    if (settings[key]) need(accountMap.has(settings[key]!), '最近账户引用失效');
  if (settings.lastExchangeAccounts)
    need(
      accountMap.has(settings.lastExchangeAccounts.from) &&
        accountMap.has(settings.lastExchangeAccounts.to),
      '最近换汇账户引用失效',
    );
  for (const budget of data.budgets) {
    version(budget);
    need(
      /^\d{4}-(0[1-9]|1[0-2])$/.test(budget.month) &&
        date(`${budget.month}-01`) &&
        budget.id === `budget:${budget.month}` &&
        unit(budget.currency) &&
        (budget.totalBudget === null ||
          (minor(budget.totalBudget) && BigInt(budget.totalBudget) >= 0n)) &&
        record(budget.categoryBudgets),
      '预算格式无效',
    );
    for (const [category, amount] of Object.entries(budget.categoryBudgets))
      need(
        categoryExists(data, category, 'expense') && minor(amount) && BigInt(amount) >= 0n,
        '分类预算关联或金额无效',
      );
  }
  for (const rule of data.recurringRules) {
    version(rule);
    need(
      str(rule.name, 60) &&
        rule.name.trim() &&
        rule.transactionType === 'expense' &&
        positive(rule.expectedAmount) &&
        unit(rule.currency) &&
        accountMap.get(rule.accountId)?.currency === rule.currency &&
        categoryExists(data, rule.categoryId, 'expense') &&
        ['weekly', 'monthly', 'yearly'].includes(rule.frequency) &&
        Number.isInteger(rule.interval) &&
        rule.interval >= 1 &&
        rule.interval <= 120 &&
        date(rule.startDate) &&
        (!rule.endDate || (date(rule.endDate) && rule.endDate >= rule.startDate)) &&
        ['active', 'paused', 'cancelled'].includes(rule.status) &&
        str(rule.note, 500),
      '周期规则字段或关联无效',
    );
    need(
      rule.nextDueDate === null ||
        (date(rule.nextDueDate) && nextScheduled(rule, rule.nextDueDate) === rule.nextDueDate),
      '周期游标不在有效计划日期',
    );
  }
  const linked = new Set<string>();
  for (const item of data.recurringOccurrences) {
    version(item);
    need(
      rules.has(item.ruleId) &&
        date(item.scheduledDate) &&
        item.id === occurrenceId(item.ruleId, item.scheduledDate) &&
        positive(item.expectedAmount) &&
        accountMap.get(item.accountId)?.currency === item.currency &&
        categoryExists(data, item.categoryId, 'expense') &&
        ['pending', 'confirmed', 'skipped'].includes(item.status) &&
        str(item.name, 60) &&
        str(item.note, 500) &&
        str(item.resolutionNote, 500) &&
        Number.isInteger(item.paymentAttempt) &&
        item.paymentAttempt >= 0 &&
        Array.isArray(item.previousTransactionIds),
      '周期每期字段或关联无效',
    );
    need(
      item.paymentAttempt ===
        item.previousTransactionIds.length + (item.status === 'confirmed' ? 1 : 0),
      '周期付款尝试序号与历史不一致',
    );
    for (const [index, id] of item.previousTransactionIds.entries())
      need(
        id === `recurring:${item.id}:payment:${index + 1}` &&
          transactionMap.get(id)?.deletedAt &&
          transactionMap.get(id)?.type === 'expense',
        '周期撤销历史缺少对应的已删除支出',
      );
    if (item.status === 'confirmed') {
      const transaction = transactionMap.get(item.linkedTransactionId!);
      need(
        transaction &&
          transaction.id === `recurring:${item.id}:payment:${item.paymentAttempt}` &&
          !transaction.deletedAt &&
          transaction.type === 'expense' &&
          !linked.has(transaction.id) &&
          item.actualAmount === transaction.amountMinor &&
          item.actualPaymentDate === transaction.businessDate &&
          item.actualAccountId === transaction.accountId &&
          item.actualCurrency === transaction.currency,
        '已确认周期缺少一致的正式支出',
      );
      linked.add(transaction.id);
    } else
      need(
        item.linkedTransactionId === null &&
          item.actualAmount === null &&
          item.actualPaymentDate === null &&
          item.actualCurrency === null &&
          item.actualAccountId === null,
        '未支付周期含实际付款关联',
      );
  }
  for (const account of data.accounts) accountBalance(account, data.ledgerEntries);
}
export function parseBackup(text: string): LedgerBackup {
  need(new TextEncoder().encode(text).length <= MAX_BACKUP_BYTES, '文件超过 20 MiB');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('JSON 文件损坏，现有账本未修改。');
  }
  need(
    record(raw) && raw.format === 'qingji-ledger' && [1, 2].includes(raw.formatVersion as number),
    '不支持的备份格式或版本',
  );
  need(
    Number.isInteger(raw.schemaVersion) &&
      Number(raw.schemaVersion) >= 1 &&
      Number(raw.schemaVersion) <= 7 &&
      stamp(raw.createdAt) &&
      record(raw.data),
    '不支持的数据库版本或备份元信息',
  );
  need(
    record(raw.ledger) &&
      str(raw.ledger.name, 100) &&
      raw.ledger.name.trim() &&
      canonical(raw.ledger.currencies) === canonical(['MYR', 'CNY']),
    '账本元信息或币种目录无效',
  );
  // Documented v1 exchange format used the same field names, before recurring stores existed.
  const data = raw.data as unknown as BackupData;
  if (Number(raw.schemaVersion) <= 6) data.monthlyRates ??= [];
  if (raw.formatVersion === 1) {
    data.recurringRules ??= [];
    data.recurringOccurrences ??= [];
    data.budgets ??= [];
    data.categories ??= structuredClone(categoryCatalog);
  }
  validateBackupData(data);
  const normalized = createBackup(data);
  return {
    ...normalized,
    createdAt: raw.createdAt,
    ledger: { ...normalized.ledger, name: raw.ledger.name },
  };
}

export interface BackupBundle {
  key: string;
  label: string;
  data: Partial<BackupData>;
}
function bundles(data: BackupData): BackupBundle[] {
  const accountEntries = new Map<string, LedgerEntry[]>(),
    transactionRows = new Map<string, LedgerEntry[]>(),
    ruleRows = new Map<string, RecurringOccurrence[]>();
  for (const entry of data.ledgerEntries) {
    const map = entry.transactionId ? transactionRows : accountEntries;
    const key = entry.transactionId ?? entry.accountId;
    const list = map.get(key) ?? [];
    list.push(entry);
    map.set(key, list);
  }
  for (const item of data.recurringOccurrences) {
    const list = ruleRows.get(item.ruleId) ?? [];
    list.push(item);
    ruleRows.set(item.ruleId, list);
  }
  return [
    ...data.accounts.map((a) => ({
      key: `account:${a.id}`,
      label: `账户「${a.name}」及基准/调整`,
      data: {
        accounts: [a],
        ledgerEntries: accountEntries.get(a.id) ?? [],
      },
    })),
    ...data.transactions.map((t) => ({
      key: `transaction:${t.id}`,
      label: `交易 ${t.businessDate} · ${t.id}`,
      data: {
        transactions: [t],
        ledgerEntries: transactionRows.get(t.id) ?? [],
      },
    })),
    ...data.budgets.map((b) => ({
      key: `budget:${b.id}`,
      label: `${b.month} 预算`,
      data: { budgets: [b] },
    })),
    ...data.recurringRules.map((r) => ({
      key: `rule:${r.id}`,
      label: `周期「${r.name}」及每期状态`,
      data: {
        recurringRules: [r],
        recurringOccurrences: ruleRows.get(r.id) ?? [],
      },
    })),
    ...data.monthlyRates.map((r) => ({
      key: `rate:${r.id}`,
      label: `${r.month} 月度汇率`,
      data: { monthlyRates: [r] },
    })),
    { key: 'settings', label: '应用偏好与确认汇率', data: { appSettings: data.appSettings } },
  ];
}
export interface RestoreChoices {
  [key: string]: 'keep' | 'import';
}
export function mergePreview(
  local: BackupData,
  incoming: BackupData,
  choices: RestoreChoices = {},
) {
  const current = new Map(bundles(local).map((b) => [b.key, b]));
  const conflicts: { key: string; label: string }[] = [];
  let added = 0,
    duplicate = 0;
  for (const bundle of bundles(incoming)) {
    const old = current.get(bundle.key);
    if (!old) {
      current.set(bundle.key, bundle);
      added++;
    } else if (canonical(old.data) === canonical(bundle.data)) duplicate++;
    else {
      conflicts.push({ key: bundle.key, label: bundle.label });
      if (choices[bundle.key] === 'import') current.set(bundle.key, bundle);
    }
  }
  const candidate = Object.fromEntries(dataStores.map((s) => [s, []])) as unknown as BackupData;
  candidate.categories = [
    ...new Map([...incoming.categories, ...local.categories].map((c) => [c.id, c])).values(),
  ];
  for (const bundle of current.values())
    for (const store of dataStores)
      (candidate[store] as object[]).push(...(bundle.data[store] ?? []));
  let error = '';
  try {
    validateBackupData(candidate);
  } catch (failure) {
    error = (failure as Error).message;
  }
  return { candidate, added, duplicate, conflicts, error };
}
