export const expenseCategories = [
  '餐饮',
  '购物',
  '交通',
  '住房',
  '生活',
  '学习',
  '娱乐',
  '医疗',
  '通讯',
  '旅行',
  '订阅',
  '其他',
].map((name, index) => ({ id: `expense-${index}`, name, type: 'expense' as const }));
export const incomeCategories = ['工资', '生活费', '兼职', '奖金', '其他'].map((name, index) => ({
  id: `income-${index}`,
  name,
  type: 'income' as const,
}));
export const feeCategoryId = 'expense-fee';
export function categoryName(id: string | null | undefined) {
  return id === feeCategoryId
    ? '手续费'
    : ([...expenseCategories, ...incomeCategories].find((category) => category.id === id)?.name ??
        '内部资金转移');
}
export const transactionLabels = {
  income: '收入',
  expense: '支出',
  transfer: '转账',
  exchange: '换汇',
  refund: '退款',
} as const;
