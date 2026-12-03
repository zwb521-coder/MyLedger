import type { Account, LedgerEntry, LedgerTransaction, TransactionInput } from './models';
import { expenseCategories, incomeCategories } from './categories';
import { localToday, validateDate } from './accounts';
import { minorToInput, normalizeRate, parseMoney, roundDivide } from './money';

export function localNow(): string {
  const now = new Date();
  return `${localToday()}T${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}
export function positiveMoney(value: string): string {
  const result = parseMoney(value);
  if (BigInt(result) <= 0n) throw new Error('交易金额必须大于 0。');
  return result;
}
function transactionTime(value: string, original?: LedgerTransaction) {
  if (original?.localDateTime === value)
    return {
      businessDate: original.businessDate,
      localDateTime: value,
      occurredAt: original.occurredAt,
      timeZone: original.timeZone,
      utcOffsetMinutes: original.utcOffsetMinutes,
    };
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))
    throw new Error('请输入有效的交易日期和时间。');
  validateDate(value.slice(0, 10));
  const [year, month, day, hour, minute] = value.split(/[-T:]/).map(Number);
  const date = new Date(year, month - 1, day, hour, minute);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute ||
    date.getTime() > Date.now() + 60000
  )
    throw new Error('交易时间无效、处于未来或当地不存在的时间。');
  return {
    businessDate: value.slice(0, 10),
    localDateTime: value,
    occurredAt: date.toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    utcOffsetMinutes: -date.getTimezoneOffset(),
  };
}
export function refundUsed(
  originalId: string,
  transactions: LedgerTransaction[],
  exceptId?: string,
): bigint {
  return transactions
    .filter(
      (item) =>
        !item.deletedAt &&
        item.type === 'refund' &&
        item.refundOfTransactionId === originalId &&
        item.id !== exceptId,
    )
    .reduce((sum, item) => sum + BigInt(item.refundSourceMinor!), 0n);
}
export function normalizeTransaction(
  id: string,
  input: TransactionInput,
  accounts: Account[],
  transactions: LedgerTransaction[],
  original?: LedgerTransaction,
): LedgerTransaction {
  if (!['income', 'expense', 'transfer', 'exchange', 'refund'].includes(input.type))
    throw new Error('交易类型无效。');
  if (original && original.type !== input.type)
    throw new Error('编辑不能改变交易类型，请删除后重新记录。');
  if (input.note.length > 500) throw new Error('备注不能超过 500 个字符。');
  const previousAccounts = original
    ? new Set([original.accountId, original.toAccountId, original.fee?.accountId])
    : new Set<string>();
  function accountFor(accountId: string): Account {
    const account = accounts.find((item) => item.id === accountId && !item.deletedAt);
    if (!account) throw new Error('请选择有效账户。');
    if (account.status === 'archived' && !previousAccounts.has(accountId))
      throw new Error('归档账户不能用于新交易，请先恢复账户。');
    return account;
  }
  const account = accountFor(input.accountId);
  const now = new Date().toISOString();
  const normalized: LedgerTransaction = {
    id,
    type: input.type,
    groupId: id,
    accountId: account.id,
    currency: account.currency,
    amountMinor: positiveMoney(input.amount),
    toAccountId: null,
    toCurrency: null,
    receivedMinor: null,
    categoryId: null,
    note: input.note.trim(),
    ...transactionTime(input.localDateTime, original),
    statisticsRate: input.statisticsRate.trim() ? normalizeRate(input.statisticsRate) : null,
    exchangeRate: null,
    fee: null,
    refundOfTransactionId: null,
    refundSourceMinor: null,
    refundSourceCurrency: null,
    createdAt: original?.createdAt ?? now,
    updatedAt: now,
    version: (original?.version ?? 0) + 1,
    deletedAt: null,
  };
  if (input.type === 'income' || input.type === 'expense') {
    const categories = input.type === 'income' ? incomeCategories : expenseCategories;
    if (!categories.some((category) => category.id === input.categoryId))
      throw new Error('请选择对应的收入或支出分类。');
    normalized.categoryId = input.categoryId;
  } else if (input.type === 'transfer' || input.type === 'exchange') {
    const to = accountFor(input.toAccountId);
    if (to.id === account.id) throw new Error('转出和转入账户不能相同。');
    if (input.type === 'transfer' && to.currency !== account.currency)
      throw new Error('账户币种不同，请使用换汇模式。');
    if (input.type === 'exchange' && to.currency === account.currency)
      throw new Error('同币种请使用转账模式。');
    normalized.toAccountId = to.id;
    normalized.toCurrency = to.currency;
    normalized.receivedMinor =
      input.type === 'exchange' || input.feeMode === 'included'
        ? positiveMoney(input.receivedAmount)
        : normalized.amountMinor;
    if (!['none', 'included', 'separate'].includes(input.feeMode))
      throw new Error('手续费方式无效。');
    if (input.feeMode !== 'none') {
      const feeAccount = accountFor(input.feeAccountId);
      if (input.feeMode === 'included' && feeAccount.id !== to.id)
        throw new Error('已含在到账金额中的手续费必须使用转入账户及其币种。');
      normalized.fee = {
        id: `${id}:fee`,
        mode: input.feeMode,
        accountId: feeAccount.id,
        currency: feeAccount.currency,
        amountMinor: positiveMoney(input.feeAmount),
      };
      if (
        input.type === 'transfer' &&
        input.feeMode === 'included' &&
        BigInt(normalized.receivedMinor) + BigInt(normalized.fee.amountMinor) !==
          BigInt(normalized.amountMinor)
      )
        throw new Error('同币种已含手续费时，转出金额须等于实际到账金额加手续费。');
    }
    if (input.type === 'exchange')
      normalized.exchangeRate =
        account.currency === 'MYR'
          ? { myrMinor: normalized.amountMinor, cnyMinor: normalized.receivedMinor }
          : { myrMinor: normalized.receivedMinor, cnyMinor: normalized.amountMinor };
  } else {
    const purchase = transactions.find(
      (item) =>
        item.id === input.refundOfTransactionId && !item.deletedAt && item.type === 'expense',
    );
    if (!purchase) throw new Error('退款必须关联一笔仍存在的原消费。');
    const allocated = positiveMoney(input.refundSourceAmount);
    if (
      refundUsed(purchase.id, transactions, id) + BigInt(allocated) >
      BigInt(purchase.amountMinor)
    )
      throw new Error('累计退款不能超过原始消费金额；额外补偿请另记收入。');
    if (purchase.currency === account.currency && allocated !== normalized.amountMinor)
      throw new Error('同币种退款金额与实际到账金额必须相同。');
    if (normalized.occurredAt < purchase.occurredAt)
      throw new Error('退款到账时间不能早于原消费时间。');
    normalized.refundOfTransactionId = purchase.id;
    normalized.refundSourceMinor = allocated;
    normalized.refundSourceCurrency = purchase.currency;
    normalized.categoryId = purchase.categoryId;
    normalized.statisticsRate = purchase.statisticsRate;
  }
  return normalized;
}
export function transactionEntries(transaction: LedgerTransaction): LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  function add(
    role: 'main' | 'out' | 'in' | 'fee',
    accountId: string,
    currency: LedgerEntry['currency'],
    minor: string,
  ) {
    const id = `${transaction.id}:v${transaction.version}:${role}`;
    entries.push({
      id,
      operationId: id,
      groupId: transaction.groupId,
      transactionId: transaction.id,
      entryRole: role,
      accountId,
      currency,
      amountMinor: minor,
      kind: role === 'fee' ? 'expense' : transaction.type,
      categoryId: role === 'fee' ? 'expense-fee' : transaction.categoryId,
      businessDate: transaction.businessDate,
      occurredAt: transaction.occurredAt,
      timeZone: transaction.timeZone,
      utcOffsetMinutes: transaction.utcOffsetMinutes,
      note: role === 'fee' ? '另行扣除手续费' : transaction.note,
      supersedesId: null,
      actualBalanceMinor: null,
      previousBalanceMinor: null,
      createdAt: transaction.updatedAt,
      updatedAt: transaction.updatedAt,
      version: 1,
      deletedAt: null,
    });
  }
  if (transaction.type === 'transfer' || transaction.type === 'exchange') {
    add(
      'out',
      transaction.accountId,
      transaction.currency,
      (-BigInt(transaction.amountMinor)).toString(),
    );
    add('in', transaction.toAccountId!, transaction.toCurrency!, transaction.receivedMinor!);
  } else
    add(
      'main',
      transaction.accountId,
      transaction.currency,
      transaction.type === 'expense'
        ? (-BigInt(transaction.amountMinor)).toString()
        : transaction.amountMinor,
    );
  if (transaction.fee?.mode === 'separate')
    add(
      'fee',
      transaction.fee.accountId,
      transaction.fee.currency,
      (-BigInt(transaction.fee.amountMinor)).toString(),
    );
  return entries;
}
export function transactionToInput(transaction: LedgerTransaction): TransactionInput {
  return {
    type: transaction.type,
    accountId: transaction.accountId,
    toAccountId: transaction.toAccountId ?? '',
    amount: minorToInput(transaction.amountMinor),
    receivedAmount: transaction.receivedMinor ? minorToInput(transaction.receivedMinor) : '',
    categoryId: transaction.categoryId ?? '',
    localDateTime: transaction.localDateTime,
    note: transaction.note,
    statisticsRate: transaction.statisticsRate ?? '',
    feeMode: transaction.fee?.mode ?? 'none',
    feeAmount: transaction.fee ? minorToInput(transaction.fee.amountMinor) : '',
    feeAccountId: transaction.fee?.accountId ?? '',
    refundOfTransactionId: transaction.refundOfTransactionId ?? '',
    refundSourceAmount: transaction.refundSourceMinor
      ? minorToInput(transaction.refundSourceMinor)
      : '',
  };
}
export function exchangeRateLabel(transaction: LedgerTransaction): string {
  const rate = transaction.exchangeRate;
  if (!rate) return '';
  const units = roundDivide(BigInt(rate.cnyMinor) * 10000n, BigInt(rate.myrMinor));
  return units === 0n
    ? '1 MYR < 0.0001 CNY'
    : `1 MYR = ${units / 10000n}.${(units % 10000n).toString().padStart(4, '0')} CNY`;
}

/** Asset estimates support six decimal places; retain the exact trade ratio separately. */
export function exchangeAssetRate(transaction: LedgerTransaction): string {
  if (transaction.type !== 'exchange' || !transaction.exchangeRate)
    throw new Error('只有换汇交易可以提供成交估值汇率。');
  const { myrMinor, cnyMinor } = transaction.exchangeRate;
  const units = roundDivide(BigInt(cnyMinor) * 1000000n, BigInt(myrMinor));
  if (units <= 0n || units >= 1000000000000n)
    throw new Error('本笔成交汇率超出总资产估值支持范围，请取消同步后保存交易。');
  return normalizeRate(`${units / 1000000n}.${(units % 1000000n).toString().padStart(6, '0')}`);
}
