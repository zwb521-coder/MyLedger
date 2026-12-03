import { useLedger } from '../../app/LedgerProvider';
import { useCalendarOrigin, useLocationHash, useTransactionId } from '../../app/navigation';
import { Card, EmptyState } from '../../shared/ui';
import { ReceiptText } from 'lucide-react';
import { TransactionDetail } from './TransactionDetail';
import { HistoryPage } from './HistoryPage';
import { AdjustmentDetail } from './AdjustmentDetail';

export function BillsPage() {
  const { snapshot } = useLedger();
  const hash = useLocationHash();
  const id = useTransactionId();
  const calendar = useCalendarOrigin();
  const adjustmentId = /^#\/bills\/adjustment\/([^/]+)$/.exec(hash.split('?')[0])?.[1];
  if (adjustmentId) {
    const entry = snapshot.entries.find(
      (item) => item.id === adjustmentId && item.kind === 'balance_adjustment' && !item.deletedAt,
    );
    if (entry) return <AdjustmentDetail entry={entry} />;
  } else if (!id) return <HistoryPage />;
  const transaction = snapshot.transactions.find((item) => item.id === id);
  if (transaction && !transaction.deletedAt) return <TransactionDetail transaction={transaction} />;
  return (
    <Card>
      <EmptyState
        icon={ReceiptText}
        title={transaction?.deletedAt ? '此交易已删除' : '交易不存在'}
        description="不会自动恢复已删除记录；不完整的旧记录会保留原数据并提示核查。"
      >
        <a
          className="button button-secondary"
          href={calendar ? '#/statistics?tab=calendar' : '#/bills'}
        >
          {calendar ? '返回日历' : '返回账单'}
        </a>
      </EmptyState>
    </Card>
  );
}
