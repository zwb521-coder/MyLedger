import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDB } from 'idb';
import {
  accountBalance,
  assetSummary,
  cashflowEffect,
  localToday,
  newId,
} from '../../src/domain/accounts';
import { defaultSettings } from '../../src/domain/models';
import type { Account, AccountInput, LedgerEntry } from '../../src/domain/models';
import { openLedgerDatabase, SCHEMA_VERSION } from '../../src/infrastructure/storage/database';
import type { Database } from '../../src/infrastructure/storage/database';
import { LedgerRepository } from '../../src/infrastructure/storage/repository';

const input = (patch: Partial<AccountInput> = {}): AccountInput => ({
  name: '测试账户',
  type: 'bank',
  currency: 'MYR',
  openingAmount: '1250',
  openingDate: '2000-01-01',
  ...patch,
});
let db: Database;
let repository: LedgerRepository;
let name: string;
beforeEach(async () => {
  name = `qingji-unit-${newId()}`;
  db = await openLedgerDatabase(name);
  repository = new LedgerRepository(db);
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});
async function one(id = 'account') {
  const state = await repository.snapshot();
  return { ...state, account: state.accounts.find((account) => account.id === id)! };
}

describe('真实 IndexedDB 仓储契约（隔离内存数据库）', () => {
  it('创建 MYR 和 CNY，同名账户 ID 独立', async () => {
    await repository.create('myr', input());
    await repository.create('cny', input({ currency: 'CNY', openingAmount: '1700' }));
    const state = await repository.snapshot();
    expect(state.accounts).toHaveLength(2);
    expect(state.entries).toHaveLength(2);
    expect(assetSummary(state.accounts, state.entries)).toEqual({
      myr: '125000',
      cny: '170000',
      unknown: 0,
    });
  });
  it('未知初始余额与确认零余额有不同数据和可靠性', async () => {
    await repository.create('unknown', input({ openingAmount: '' }));
    await repository.create('zero', input({ openingAmount: '0' }));
    const state = await repository.snapshot();
    expect(state.accounts[0].openingBalance).toBeNull();
    expect(state.accounts[1].openingBalance).toBe('0');
    expect(state.entries).toHaveLength(1);
    expect(assetSummary(state.accounts, state.entries).unknown).toBe(1);
    await expect(repository.reconcile('unknown', 1, '10', '', 'check')).rejects.toThrow(
      '余额基准未知',
    );
  });
  it('空名称、非法币种、类型、日期和金额均不能写入', async () => {
    for (const patch of [
      { name: '' },
      { currency: 'USD' },
      { type: 'invalid' },
      { openingAmount: 'NaN' },
      { openingDate: '2024-02-30' },
      { openingDate: '9999-01-01' },
    ]) {
      await expect(
        repository.create(newId(), input(patch as Partial<AccountInput>)),
      ).rejects.toThrow();
    }
    expect((await repository.snapshot()).accounts).toHaveLength(0);
  });
  it('重复提交创建事务只建立一个账户与一条初始流水', async () => {
    await Promise.all([
      repository.create('account', input()),
      repository.create('account', input()),
    ]);
    const state = await repository.snapshot();
    expect(state.accounts).toHaveLength(1);
    expect(state.entries).toHaveLength(1);
  });
  it('修改名称、类型后关闭并重开数据库仍保留数据', async () => {
    await repository.create('account', input());
    await repository.update('account', 1, input({ name: '改名', type: 'wallet' }));
    db.close();
    db = await openLedgerDatabase(name);
    repository = new LedgerRepository(db);
    const { account } = await one();
    expect(account.name).toBe('改名');
    expect(account.type).toBe('wallet');
    expect(account.version).toBe(2);
  });
  it('负余额精确保存，已有流水禁止更改币种', async () => {
    await repository.create('account', input({ openingAmount: '-0.01' }));
    const { account, entries } = await one();
    expect(accountBalance(account, entries).minor).toBe('-1');
    await expect(repository.update('account', 1, input({ currency: 'CNY' }))).rejects.toThrow(
      '不能更改币种',
    );
  });
  it('无流水的未知余额账户可改币种并建立基准', async () => {
    await repository.create('account', input({ openingAmount: '' }));
    await repository.update('account', 1, input({ currency: 'CNY', openingAmount: '0' }));
    const { account, entries } = await one();
    expect(account.currency).toBe('CNY');
    expect(entries[0].currency).toBe('CNY');
    expect(accountBalance(account, entries).minor).toBe('0');
  });
  it('修改初始余额追加基准，旧记录保留且不重复相加', async () => {
    await repository.create('account', input());
    const original = (await one()).entries[0];
    await repository.reconcile('account', 1, '1230', '差额', 'check');
    await repository.update('account', 2, input({ openingAmount: '1500' }));
    const state = await one();
    expect(state.entries).toHaveLength(3);
    expect(state.entries.find((entry) => entry.id === original.id)).toEqual(original);
    expect(state.entries.find((entry) => entry.supersedesId === original.id)?.amountMinor).toBe(
      '150000',
    );
    expect(accountBalance(state.account, state.entries).minor).toBe('148000');
    await expect(repository.update('account', 3, input({ openingAmount: '' }))).rejects.toThrow(
      '不能清空',
    );
  });
  it('余额核对产生 −20 调整，更新核对时间且不计收入消费', async () => {
    await repository.create('account', input());
    await repository.reconcile('account', 1, '1230', '银行核对', 'check');
    const { account, entries } = await one();
    const adjustment = entries.find((entry) => entry.kind === 'balance_adjustment')!;
    expect(adjustment.amountMinor).toBe('-2000');
    expect(adjustment.previousBalanceMinor).toBe('125000');
    expect(adjustment.actualBalanceMinor).toBe('123000');
    expect(accountBalance(account, entries).minor).toBe('123000');
    expect(account.lastReconciledAt).toBeTruthy();
    expect(entries.map(cashflowEffect)).toEqual([null, null]);
  });
  it('核对重复请求幂等，零差额也保留核对记录', async () => {
    await repository.create('account', input());
    await Promise.all([
      repository.reconcile('account', 1, '1250', '', 'check'),
      repository.reconcile('account', 1, '1250', '', 'check'),
    ]);
    const { account, entries } = await one();
    expect(account.version).toBe(2);
    expect(entries).toHaveLength(2);
    expect(entries.find((entry) => entry.kind === 'balance_adjustment')?.amountMinor).toBe('0');
  });
  it('两个窗口使用旧版本写入时拒绝静默覆盖', async () => {
    await repository.create('account', input());
    await repository.update('account', 1, input({ name: '新版本' }));
    await expect(repository.update('account', 1, input({ name: '旧版本' }))).rejects.toThrow(
      '其他页面修改',
    );
    await expect(repository.reconcile('account', 1, '1000', '', 'check')).rejects.toThrow(
      '其他页面修改',
    );
    expect((await one()).account.name).toBe('新版本');
    expect((await one()).entries).toHaveLength(1);
  });
  it('隐藏、归档仍计入资产；非零归档必须确认并能恢复', async () => {
    await repository.create('account', input());
    await repository.setStatus('account', 1, 'hidden');
    let state = await one();
    expect(assetSummary(state.accounts, state.entries).myr).toBe('125000');
    await expect(repository.setStatus('account', 2, 'archived')).rejects.toThrow('确认');
    await repository.setStatus('account', 2, 'archived', true);
    state = await one();
    expect(state.account.status).toBe('archived');
    expect(assetSummary(state.accounts, state.entries).myr).toBe('125000');
    await repository.setStatus('account', 3, 'active');
    expect((await one()).account.status).toBe('active');
  });
  it('排序持久保存，且状态分组内排序', async () => {
    await repository.create('first', input());
    await repository.create('second', input());
    await repository.move('second', 1, -1);
    expect((await repository.snapshot()).accounts.map((account) => account.id)).toEqual([
      'second',
      'first',
    ]);
  });
  it('汇率、币种、隐藏金额及外观持久保存，偏好修改不改原始金额', async () => {
    await repository.create('account', input());
    const original = await one();
    expect(original.settings.assetRate).toBeNull();
    await repository.settings({ assetRate: '1.70' });
    await repository.settings({ assetRate: '1.8' });
    await Promise.all([
      repository.settings({ defaultCurrency: 'CNY' }),
      repository.settings({ hideAmounts: true }),
      repository.settings({ themeMode: 'dark' }),
    ]);
    db.close();
    db = await openLedgerDatabase(name);
    repository = new LedgerRepository(db);
    const state = await one();
    expect(state.settings).toMatchObject({
      defaultCurrency: 'CNY',
      hideAmounts: true,
      themeMode: 'dark',
      assetRate: '1.8',
    });
    expect(state.settings.rateConfirmedAt).toBeTruthy();
    expect(state.accounts).toEqual(original.accounts);
    expect(state.entries).toEqual(original.entries);
  });
  it('第二张表写入失败时账户与初始流水全部回滚', async () => {
    const original = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['add']>
    ) {
      if (this.name === 'ledgerEntries')
        throw new DOMException('Injected quota failure', 'QuotaExceededError');
      return original.apply(this, args);
    });
    await expect(repository.create('account', input())).rejects.toMatchObject({
      name: 'QuotaExceededError',
    });
    const state = await repository.snapshot();
    expect(state.accounts).toHaveLength(0);
    expect(state.entries).toHaveLength(0);
  });
  it('余额调整写入失败时不更新账户版本或核对日期', async () => {
    await repository.create('account', input());
    const originalAccount = (await one()).account;
    const original = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['add']>
    ) {
      if (this.name === 'ledgerEntries')
        throw new DOMException('Injected failure', 'QuotaExceededError');
      return original.apply(this, args);
    });
    await expect(repository.reconcile('account', 1, '1230', '', 'check')).rejects.toThrow();
    expect((await one()).account).toEqual(originalAccount);
    expect((await one()).entries).toHaveLength(1);
  });
  it('改生效日期不能排除既有调整；更早的导入流水不重复计算', async () => {
    await repository.create('account', input());
    await repository.reconcile('account', 1, '1230', '', 'check');
    const { entries } = await one();
    const adjustment = entries.find((entry) => entry.kind === 'balance_adjustment')!;
    await db.put('ledgerEntries', { ...adjustment, businessDate: '2000-02-01' });
    await expect(
      repository.update('account', 2, input({ openingDate: '2000-03-01' })),
    ).rejects.toThrow('排除已有流水');
    const state = await one();
    expect(
      accountBalance(state.account, [
        ...state.entries,
        {
          ...adjustment,
          id: 'old-import',
          operationId: 'old-import',
          businessDate: '1999-01-01',
          amountMinor: '999',
        },
      ]).minor,
    ).toBe('123000');
    expect(localToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it('v1 → v4 迁移保留真实账户、余额流水、汇率和隐私设置', async () => {
    const migrationName = `qingji-migration-${newId()}`;
    const oldDb = await openDB(migrationName, 1, {
      upgrade(old) {
        old.createObjectStore('accounts', { keyPath: 'id' }).createIndex('sortOrder', 'sortOrder');
        old
          .createObjectStore('ledgerEntries', { keyPath: 'id' })
          .createIndex('accountId', 'accountId');
        old.createObjectStore('appSettings', { keyPath: 'key' });
      },
    });
    const fixtureAccount: Account = {
      id: 'preserved',
      name: '迁移保留',
      type: 'bank',
      currency: 'CNY',
      openingBalance: '120050',
      openingBalanceDate: '2000-01-01',
      openingBalanceKnown: true,
      openingEntryId: 'opening',
      status: 'hidden',
      sortOrder: 0,
      lastReconciledAt: null,
      createdAt: '2000-01-01T00:00:00.000Z',
      updatedAt: '2000-01-01T00:00:00.000Z',
      version: 1,
      deletedAt: null,
    };
    const fixtureEntry: LedgerEntry = {
      id: 'opening',
      accountId: 'preserved',
      groupId: 'group',
      operationId: 'opening',
      kind: 'opening_balance',
      currency: 'CNY',
      amountMinor: '120050',
      businessDate: '2000-01-01',
      occurredAt: fixtureAccount.createdAt,
      timeZone: 'Asia/Shanghai',
      utcOffsetMinutes: 480,
      note: '迁移前流水',
      supersedesId: null,
      actualBalanceMinor: null,
      previousBalanceMinor: null,
      createdAt: fixtureAccount.createdAt,
      updatedAt: fixtureAccount.createdAt,
      version: 1,
      deletedAt: null,
    };
    const settings = {
      ...defaultSettings(),
      hideAmounts: true,
      assetRate: '1.7',
      rateConfirmedAt: fixtureAccount.createdAt,
    };
    await oldDb.put('accounts', fixtureAccount);
    await oldDb.put('ledgerEntries', fixtureEntry);
    await oldDb.put('appSettings', settings);
    oldDb.close();
    const upgraded = await openLedgerDatabase(migrationName);
    try {
      const state = await new LedgerRepository(upgraded).snapshot();
      expect(upgraded.version).toBe(SCHEMA_VERSION);
      expect(state.accounts[0]).toEqual(fixtureAccount);
      expect(state.entries[0]).toEqual(fixtureEntry);
      expect(state.settings).toEqual(settings);
      expect(accountBalance(state.accounts[0], state.entries).minor).toBe('120050');
      expect(upgraded.transaction('ledgerEntries').store.indexNames.contains('operationId')).toBe(
        true,
      );
    } finally {
      upgraded.close();
    }
  });
});
