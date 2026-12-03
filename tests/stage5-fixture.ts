import type { Page } from '@playwright/test';
import type {
  Account,
  LedgerEntry,
  LedgerTransaction,
  TransactionInput,
} from '../src/domain/models';
import { defaultSettings } from '../src/domain/models';
import { normalizeTransaction, transactionEntries } from '../src/domain/transactions';

export async function seedStage5(page: Page, rate: string | null = '1.7') {
  await page.clock.setFixedTime(new Date('2024-11-02T04:00:00Z'));
  const timestamp = '2000-01-01T00:00:00.000Z';
  const accounts: Account[] = [
    ['a', 'Maybank', 'MYR'],
    ['b', "Touch 'n Go", 'MYR'],
    ['c', '人民币银行卡', 'CNY'],
  ].map(([id, name, currency]) => ({
    id,
    name,
    currency: currency as Account['currency'],
    type: 'bank',
    status: 'active',
    sortOrder: 0,
    openingBalance: '100000',
    openingBalanceDate: '2000-01-01',
    openingBalanceKnown: true,
    openingEntryId: `opening-${id}`,
    lastReconciledAt: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    version: 1,
    deletedAt: null,
  }));
  const transactions: LedgerTransaction[] = [];
  const entries: LedgerEntry[] = accounts.map((account) => ({
    id: account.openingEntryId!,
    accountId: account.id,
    groupId: account.openingEntryId!,
    operationId: account.openingEntryId!,
    kind: 'opening_balance',
    currency: account.currency,
    amountMinor: '100000',
    businessDate: '2000-01-01',
    occurredAt: timestamp,
    timeZone: 'Asia/Shanghai',
    utcOffsetMinutes: 480,
    note: '隔离验收基准',
    supersedesId: null,
    previousBalanceMinor: null,
    actualBalanceMinor: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    version: 1,
    deletedAt: null,
  }));
  const add = (id: string, patch: Partial<TransactionInput>) => {
    const input: TransactionInput = {
      type: 'expense',
      accountId: 'a',
      toAccountId: '',
      amount: '100',
      receivedAmount: '',
      categoryId: 'expense-0',
      localDateTime: '2024-10-05T12:00',
      note: '隔离测试餐饮',
      statisticsRate: '1.7',
      feeMode: 'none',
      feeAmount: '',
      feeAccountId: '',
      refundOfTransactionId: '',
      refundSourceAmount: '',
      ...patch,
    };
    const transaction = normalizeTransaction(id, input, accounts, transactions);
    transactions.push(transaction);
    entries.push(...transactionEntries(transaction));
  };
  add('expense-sep', { localDateTime: '2024-09-01T12:00', note: '上月原消费' });
  add('expense-oct', {});
  add('cny-oct', { accountId: 'c', amount: '170', categoryId: 'expense-1', note: '双币购物' });
  add('income-oct', { type: 'income', amount: '500', categoryId: 'income-0', note: '工资' });
  add('transfer-oct', {
    type: 'transfer',
    toAccountId: 'b',
    amount: '500',
    categoryId: '',
    feeMode: 'separate',
    feeAmount: '2',
    feeAccountId: 'a',
    localDateTime: '2024-10-06T12:00',
    note: '钱包充值',
  });
  add('exchange-oct', {
    type: 'exchange',
    accountId: 'c',
    toAccountId: 'a',
    amount: '1000',
    receivedAmount: '580',
    categoryId: '',
    feeMode: 'included',
    feeAmount: '5',
    feeAccountId: 'a',
    localDateTime: '2024-10-07T12:00',
    note: '换汇',
  });
  add('refund-oct', {
    type: 'refund',
    accountId: 'b',
    amount: '40',
    refundOfTransactionId: 'expense-sep',
    refundSourceAmount: '40',
    localDateTime: '2024-10-10T12:00',
    note: '跨月退款',
  });
  await page.goto('/favicon.svg');
  await page.evaluate(
    async (data) => {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('qingji-ledger', 4);
        open.onupgradeneeded = () => {
          const db = open.result;
          const accountStore = db.createObjectStore('accounts', { keyPath: 'id' });
          accountStore.createIndex('sortOrder', 'sortOrder');
          accountStore.createIndex('status', 'status');
          const entryStore = db.createObjectStore('ledgerEntries', { keyPath: 'id' });
          for (const name of [
            'accountId',
            'groupId',
            'operationId',
            'transactionId',
            'businessDate',
          ])
            entryStore.createIndex(name, name, { unique: name === 'operationId' });
          const txStore = db.createObjectStore('transactions', { keyPath: 'id' });
          for (const name of ['businessDate', 'type', 'refundOfTransactionId'])
            txStore.createIndex(name, name);
          const settingsStore = db.createObjectStore('appSettings', { keyPath: 'key' });
          data.accounts.forEach((item) => accountStore.add(item));
          data.entries.forEach((item) => entryStore.add(item));
          data.transactions.forEach((item) => txStore.add(item));
          settingsStore.add(data.settings);
        };
        open.onsuccess = () => {
          open.result.close();
          resolve();
        };
        open.onerror = () => reject(open.error);
      });
    },
    {
      accounts,
      entries,
      transactions,
      settings: {
        ...defaultSettings(),
        assetRate: rate,
        rateConfirmedAt: rate ? '2024-10-01T00:00:00Z' : null,
      },
    },
  );
  await page.goto('/#/statistics?tab=analysis&period=month&date=2024-10-01');
  await page.getByTestId('analytics-ready').waitFor();
}
