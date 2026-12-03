import { Clock3, ChevronRight } from 'lucide-react';
import { useLedger } from '../../app/LedgerProvider';
import { Card, SectionHeading } from '../../shared/ui';
import { localToday } from '../../domain/accounts';
export function RecurringCard() {
  const { snapshot } = useLedger();
  const pending = (snapshot.recurringOccurrences ?? []).filter(
    (o) => !o.deletedAt && o.status === 'pending' && o.scheduledDate <= localToday(),
  );
  return (
    <Card className="recurring-card" label="周期账单待办">
      <SectionHeading title="周期账单待办">
        <a className="text-link" href="#/settings/recurring">
          管理
          <ChevronRight size={16} />
        </a>
      </SectionHeading>
      <div className="recurring-body">
        <span className="small-icon">
          <Clock3 size={23} />
        </span>
        <div>
          <h3 data-testid="recurring-count">
            {pending.length ? `${pending.length} 笔周期账单待确认` : '当前没有到期待办'}
          </h3>
          <p>只在你确认实际付款后记入账本。</p>
        </div>
      </div>
      <a className="text-link" href="#/settings/recurring">
        {pending.length ? '查看待办' : '创建周期账单'}
      </a>
    </Card>
  );
}
