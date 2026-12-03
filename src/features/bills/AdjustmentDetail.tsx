import type { LedgerEntry } from '../../domain/models';
import { useLedger } from '../../app/LedgerProvider';
import { Card, SectionHeading } from '../../shared/ui';
import { DateTime, Money } from '../../shared/finance-ui';
import { useCalendarOrigin } from '../../app/navigation';
export function AdjustmentDetail({ entry }: { entry: LedgerEntry }) {
  const calendar = useCalendarOrigin();
  const { snapshot } = useLedger();
  return (
    <div className="page-stack">
      <a className="text-link" href={calendar ? '#/statistics?tab=calendar' : '#/bills'}>
        {calendar ? '返回日历' : '返回账单'}
      </a>
      <Card label="余额调整详情">
        <SectionHeading title="余额调整" />
        <div className="balance">
          <strong>
            <Money minor={entry.amountMinor} currency={entry.currency} signed />
          </strong>
        </div>
        <p>
          {snapshot.accounts.find((item) => item.id === entry.accountId)?.name ?? '保留账户'} ·{' '}
          {entry.businessDate}
        </p>
        <p className="field-help">
          核对前 <Money minor={entry.previousBalanceMinor} currency={entry.currency} /> → 实际{' '}
          <Money minor={entry.actualBalanceMinor} currency={entry.currency} />
        </p>
        <p>{entry.note || '无备注'}</p>
        <p className="field-help">
          记录于 <DateTime value={entry.occurredAt} />
          。余额调整不计入收入或消费。已提交的核对记录保留审计历史，请到账户页再次核对，不直接修改或删除。
        </p>
        <a className="button button-secondary" href={`#/accounts/${entry.accountId}`}>
          前往账户核对余额
        </a>
      </Card>
    </div>
  );
}
