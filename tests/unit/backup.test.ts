import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ledgerFixture, completeFixture, expense } from './stage6-helpers';
import type { Database } from '../../src/infrastructure/storage/database';
import { LedgerRepository } from '../../src/infrastructure/storage/repository';
import {
  canonical,
  createBackup,
  mergePreview,
  parseBackup,
  validateBackupData,
} from '../../src/domain/backup';
import { accountBalance } from '../../src/domain/accounts';
import { statisticsIndex, monthlyReport } from '../../src/domain/analytics';
import { csvCell, transactionsCsv } from '../../src/domain/csv';
let db: Database, repo: LedgerRepository;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2024-10-24T08:00:00Z'));
  ({ db, repo } = await ledgerFixture());
  await completeFixture(repo);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  db.close();
});
async function restore(
  incoming: Awaited<ReturnType<LedgerRepository['exportBackup']>>,
  mode: 'merge' | 'replace' = 'merge',
  choices = {},
) {
  return repo.restoreBackup(
    incoming,
    mode,
    choices,
    canonical(await repo.backupData()),
    mode === 'replace' ? '替换当前账本' : '',
  );
}
describe('完整 JSON 备份与关系验证', () => {
  it('导入预览保留备份实际生成时间，缺少账本元信息拒绝', async () => {
    const backup = await repo.exportBackup();
    backup.createdAt = '2023-01-01T00:00:00.000Z';
    expect(parseBackup(JSON.stringify(backup)).createdAt).toBe(backup.createdAt);
    expect(() => parseBackup(JSON.stringify({ ...backup, ledger: null }))).toThrow('元信息');
  });
  it('周期确认尝试被篡改时拒绝，超大文件先拒绝而非部分恢复', async () => {
    const backup = await repo.exportBackup();
    backup.data.recurringOccurrences[0].paymentAttempt = 0;
    expect(() => validateBackupData(backup.data)).toThrow('序号');
    expect(() => parseBackup(' '.repeat(20 * 1024 * 1024 + 1))).toThrow('20 MiB');
  });
  it('完整导出账户/基准/调整、转移双端金额、退款、预算、周期、汇率且可校验', async () => {
    const backup = await repo.exportBackup();
    expect(backup).toMatchObject({ format: 'qingji-ledger', formatVersion: 2, schemaVersion: 7 });
    expect(backup.data.accounts).toHaveLength(3);
    expect(backup.data.ledgerEntries.some((e) => e.kind === 'balance_adjustment')).toBe(true);
    expect(backup.data.transactions.find((t) => t.type === 'exchange')).toMatchObject({
      amountMinor: '10000',
      receivedMinor: '5000',
      currency: 'CNY',
      toCurrency: 'MYR',
    });
    expect(backup.data.transactions.find((t) => t.type === 'refund')!.refundOfTransactionId).toBe(
      'expense',
    );
    expect(backup.data.budgets[0].totalBudget).toBe('30000');
    expect(backup.data.recurringOccurrences[0].status).toBe('confirmed');
    expect(backup.data.appSettings[0].assetRate).toBe('1.7');
    expect(() => validateBackupData(backup.data)).not.toThrow();
    expect(parseBackup(JSON.stringify(backup)).data).toEqual(backup.data);
  });
  it('字段白名单不导出密码、令牌、会话或私钥扩展', async () => {
    const data = await repo.backupData();
    Object.assign(data.appSettings[0], {
      password: 'SENSITIVE',
      access_token: 'SENSITIVE',
      session: { refreshToken: 'SENSITIVE' },
      privateKey: 'SENSITIVE',
    });
    Object.assign(data.accounts[0], { adminKey: 'SENSITIVE' });
    Object.assign(data.transactions.find((t) => t.fee)!.fee!, { token: 'SENSITIVE' });
    expect(JSON.stringify(createBackup(data))).not.toContain('SENSITIVE');
    expect(JSON.stringify(createBackup(data))).not.toContain('safetyBackups');
  });
  it('已编辑/删除交易审计链及关联周期删除记录仍完整导出与恢复校验', async () => {
    const first = (await repo.snapshot()).transactions.find((t) => t.id.startsWith('recurring:'))!;
    await repo.saveTransaction(
      first.id,
      expense({ amount: '20', categoryId: 'expense-8' }),
      first.version,
    );
    await repo.deleteTransaction(first.id, first.version + 1);
    const backup = await repo.exportBackup();
    expect(() => validateBackupData(backup.data)).not.toThrow();
    expect(backup.data.transactions.find((t) => t.id === first.id)!.deletedAt).toBeTruthy();
    expect(backup.data.recurringOccurrences[0]).toMatchObject({
      status: 'pending',
      previousTransactionIds: [first.id],
    });
  });
  it('旧 v1 交换格式迁移缺省周期表，未知新版本和损坏 JSON 拒绝', async () => {
    const backup = await repo.exportBackup();
    const old = structuredClone(backup) as unknown as Record<string, unknown>;
    old.formatVersion = 1;
    old.schemaVersion = 5;
    const data = old.data as Record<string, unknown>;
    delete data.recurringRules;
    delete data.recurringOccurrences;
    expect(parseBackup(JSON.stringify(old)).data.recurringRules).toEqual([]);
    expect(() => parseBackup('{broken')).toThrow('JSON');
    expect(() => parseBackup(JSON.stringify({ ...backup, formatVersion: 3 }))).toThrow('版本');
    expect(() => parseBackup(JSON.stringify({ ...backup, schemaVersion: 8 }))).toThrow('版本');
  });
  it.each([
    'missing-account',
    'missing-entry',
    'wrong-amount',
    'refund-over',
    'missing-category',
    'missing-rule',
    'missing-link',
    'duplicate-id',
    'bad-rate',
    'bad-baseline',
    'bad-adjustment',
    'different-currency',
    'orphan-entry',
    'missing-settings',
  ] as const)('严重关系错误 %s 拒绝且原账本不变', async (kind) => {
    const backup = await repo.exportBackup(),
      before = await repo.backupData();
    const data = backup.data;
    if (kind === 'missing-account') data.accounts.pop();
    if (kind === 'missing-entry')
      data.ledgerEntries = data.ledgerEntries.filter((e) => e.transactionId !== 'exchange');
    if (kind === 'wrong-amount')
      data.ledgerEntries.find((e) => e.transactionId === 'expense' && !e.deletedAt)!.amountMinor =
        '-999';
    if (kind === 'refund-over')
      data.transactions.find((t) => t.type === 'refund')!.refundSourceMinor = '999999';
    if (kind === 'missing-category')
      data.categories = data.categories.filter((c) => c.id !== 'expense-0');
    if (kind === 'missing-rule') data.recurringRules = [];
    if (kind === 'missing-link') data.recurringOccurrences[0].linkedTransactionId = 'missing';
    if (kind === 'duplicate-id') data.transactions.push(data.transactions[0]);
    if (kind === 'bad-rate') data.appSettings[0].assetRate = '0';
    if (kind === 'bad-baseline') data.accounts[0].openingBalance = '90000';
    if (kind === 'bad-adjustment')
      data.ledgerEntries.find((e) => e.kind === 'balance_adjustment')!.amountMinor = '999';
    if (kind === 'different-currency') data.accounts[0].currency = 'CNY';
    if (kind === 'orphan-entry')
      data.ledgerEntries.find((e) => e.transactionId === 'expense')!.transactionId = 'missing';
    if (kind === 'missing-settings') data.appSettings = [];
    await expect(restore(backup)).rejects.toThrow();
    expect(await repo.backupData()).toEqual(before);
  });
});
describe('合并去重、冲突及事务性完整替换', () => {
  it('当前账本严重损坏时拒绝伪安全替换，原始导出仍保留所有记录', async () => {
    const valid = await repo.exportBackup();
    const entry = (await db.getAll('ledgerEntries')).find((e) => e.transactionId === 'expense')!;
    await db.delete('ledgerEntries', entry.id);
    const damaged = await repo.backupData();
    await expect(restore(valid, 'replace')).rejects.toThrow('无法建立可验证恢复的安全副本');
    expect(await repo.backupData()).toEqual(damaged);
    expect((await repo.exportBackup()).data).toEqual(damaged);
    expect(await repo.safetyBackups()).toHaveLength(0);
  });
  it('空白新库可以合并完整账本，明确采用备份偏好后汇率和余额一致', async () => {
    const { openLedgerDatabase } = await import('../../src/infrastructure/storage/database');
    const empty = await openLedgerDatabase(`blank-${crypto.randomUUID()}`);
    const target = new LedgerRepository(empty);
    try {
      const backup = await repo.exportBackup();
      const initial = await target.backupData();
      const preview = mergePreview(initial, backup.data, { settings: 'import' });
      expect(preview.error).toBe('');
      expect(preview.added).toBeGreaterThan(0);
      await target.restoreBackup(backup, 'merge', { settings: 'import' }, canonical(initial));
      expect(await target.backupData()).toEqual(backup.data);
    } finally {
      empty.close();
    }
  });
  it('空账本恢复完整备份，余额/预算/月报与源账本一致', async () => {
    const backup = await repo.exportBackup(),
      target = await ledgerFixture();
    try {
      // Use explicit replacement to remove the fixture's unrelated generated opening IDs.
      await target.repo.restoreBackup(
        backup,
        'replace',
        {},
        canonical(await target.repo.backupData()),
        '替换当前账本',
      );
      expect(await target.repo.backupData()).toEqual(backup.data);
      const source = await repo.snapshot(),
        state = await target.repo.snapshot();
      for (const a of source.accounts)
        expect(
          accountBalance(
            state.accounts.find((b) => b.id === a.id)!,
            state.entries,
          ),
        ).toEqual(accountBalance(a, source.entries));
      const a = statisticsIndex(source.transactions, 'MYR', source.settings),
        b = statisticsIndex(state.transactions, 'MYR', state.settings);
      expect(monthlyReport(b, '2024-10', state.budgets![0], b)).toEqual(
        monthlyReport(a, '2024-10', source.budgets![0], a),
      );
      expect(await target.repo.safetyBackups()).toHaveLength(1);
    } finally {
      target.db.close();
    }
  });
  it('相同备份两次合并不重复；同日同额不同 ID 保留为两笔真实交易', async () => {
    await repo.saveTransaction('same-amount-other-id', expense());
    const backup = await repo.exportBackup(),
      before = await repo.backupData();
    await restore(backup);
    await restore(backup);
    expect(await repo.backupData()).toEqual(before);
    expect(
      (await repo.snapshot()).transactions.filter(
        (t) => t.amountMinor === '10000' && t.type === 'expense',
      ),
    ).toHaveLength(2);
    const preview = mergePreview(before, backup.data);
    expect(preview.added).toBe(0);
    expect(preview.conflicts).toHaveLength(0);
  });
  it('同 ID 交易变更按整组识别，默认保留现有或明确采用导入，流水一致', async () => {
    const backup = await repo.exportBackup();
    await repo.saveTransaction(
      'income',
      expense({ type: 'income', categoryId: 'income-0', amount: '700' }),
      1,
    );
    const local = await repo.backupData(),
      preview = mergePreview(local, backup.data);
    expect(preview.conflicts.some((c) => c.key === 'transaction:income')).toBe(true);
    expect(preview.candidate.transactions.find((t) => t.id === 'income')!.amountMinor).toBe(
      '70000',
    );
    await restore(backup);
    expect((await repo.snapshot()).transactions.find((t) => t.id === 'income')!.amountMinor).toBe(
      '70000',
    );
    const choices = Object.fromEntries(
      mergePreview(await repo.backupData(), backup.data).conflicts.map((c) => [
        c.key,
        'import' as const,
      ]),
    );
    await restore(backup, 'merge', choices);
    expect(await repo.backupData()).toEqual(backup.data);
  });
  it('不兼容的关联组选法阻止执行，没有孤立退款或重复流水', async () => {
    const backup = await repo.exportBackup();
    const refund = (await repo.snapshot()).transactions.find((t) => t.type === 'refund')!;
    await repo.deleteTransaction(refund.id, refund.version);
    await repo.deleteTransaction('expense', 1);
    const local = await repo.backupData(),
      choices = { 'transaction:refund': 'import' as const };
    const preview = mergePreview(local, backup.data, choices);
    expect(preview.error).toBeTruthy();
    await expect(restore(backup, 'merge', choices)).rejects.toThrow();
    expect(await repo.backupData()).toEqual(local);
  });
  it('完整替换需要精确二次确认，替换前安全副本可下载恢复', async () => {
    const backup = await repo.exportBackup();
    await repo.saveTransaction('extra', expense({ type: 'income', categoryId: 'income-0' }));
    const before = await repo.backupData(),
      token = canonical(before);
    await expect(repo.restoreBackup(backup, 'replace', {}, token)).rejects.toThrow('二次确认');
    expect(await repo.backupData()).toEqual(before);
    await repo.restoreBackup(backup, 'replace', {}, token, '替换当前账本');
    expect((await repo.snapshot()).transactions.some((t) => t.id === 'extra')).toBe(false);
    const safety = await repo.safetyBackups();
    expect(safety).toHaveLength(1);
    const original = parseBackup(safety[0].json);
    expect(original.data).toEqual(before);
    await restore(original, 'replace');
    expect(await repo.backupData()).toEqual(before);
    expect(await repo.safetyBackups()).toHaveLength(2);
  });
  it('预览后本机/其他页面写入时拒绝陈旧恢复，避免覆盖未完成操作', async () => {
    const backup = await repo.exportBackup(),
      token = canonical(await repo.backupData());
    await repo.saveTransaction(
      'new-after-preview',
      expense({ type: 'income', categoryId: 'income-0' }),
    );
    const current = await repo.backupData();
    await expect(repo.restoreBackup(backup, 'replace', {}, token, '替换当前账本')).rejects.toThrow(
      '预览后发生变化',
    );
    expect(await repo.backupData()).toEqual(current);
    expect(await repo.safetyBackups()).toHaveLength(0);
  });
  it.each(['transactions', 'recurringOccurrences', 'safetyBackups'])(
    '恢复中 %s 写入失败整库与安全副本回滚',
    async (store) => {
      const backup = await repo.exportBackup();
      await repo.saveTransaction('extra', expense({ type: 'income', categoryId: 'income-0' }));
      const before = await repo.backupData();
      const originalPut = IDBObjectStore.prototype.put,
        originalAdd = IDBObjectStore.prototype.add;
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<IDBObjectStore['put']>
      ) {
        if (this.name === store) throw new Error('injected restore failure');
        return originalPut.apply(this, args);
      });
      vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<IDBObjectStore['add']>
      ) {
        if (this.name === store) throw new Error('injected restore failure');
        return originalAdd.apply(this, args);
      });
      await expect(restore(backup, 'replace')).rejects.toThrow('injected');
      expect(await repo.backupData()).toEqual(before);
      expect(await repo.safetyBackups()).toHaveLength(0);
      vi.restoreAllMocks();
      await restore(backup, 'replace');
      expect(await repo.backupData()).toEqual(backup.data);
    },
  );
});
describe('Excel CSV 字段、转义、公式注入和范围', () => {
  it('BOM、中文、多币种双方金额、手续费、换汇方向及退款关联完整', async () => {
    const state = await repo.snapshot(),
      csv = transactionsCsv(state.transactions, state.accounts);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('交易ID');
    expect(csv).toContain('换汇');
    expect(csv).toContain('退款');
    expect(csv).toContain('"100.00","CNY","50.00","MYR"');
    expect(csv).toContain('1 MYR = 2.0000 CNY');
    expect(csv).toContain('"expense","20.00","MYR"');
    expect(csv).toContain('另行扣除');
    expect(csv).toContain('已含到账');
  });
  it.each([
    '=SUM(A1:A2)',
    '+cmd',
    '-cmd',
    '@formula',
    '  =formula',
    '\t=command',
    '\r=command',
    '\n=command',
  ])('公式文本安全处理 %s', (value) => {
    expect(csvCell(value)).toBe(`"'${value}"`);
  });
  it('逗号、引号、换行完整转义，按 ID 集合导出且不受50条渲染分页限制', async () => {
    await repo.saveTransaction('csv', expense({ note: '中文, "引号"\n第二行' }));
    const state = await repo.snapshot(),
      csv = transactionsCsv(state.transactions, state.accounts, new Set(['csv', 'transfer']));
    expect(csv).toContain('"中文, ""引号""\n第二行"');
    expect(csv).toContain('"transfer"');
    expect(csv).not.toContain('"exchange"');
    expect(transactionsCsv(state.transactions, state.accounts, new Set())).not.toContain('"csv"');
  });
});
