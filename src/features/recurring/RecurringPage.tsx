import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useLedger } from '../../app/LedgerProvider';
import { Card, SectionHeading } from '../../shared/ui';
import { Modal, Money } from '../../shared/finance-ui';
import type { RecurringOccurrence, RecurringRule } from '../../domain/models';
import { localToday } from '../../domain/accounts';
import { categoryName } from '../../domain/categories';
import { makeOccurrence } from '../../domain/recurring';
import { RuleEditor, Payment } from './RecurringForms';
const frequencies = { weekly: '周', monthly: '月', yearly: '年' };
const statuses = { active: '进行中', paused: '已暂停', cancelled: '已取消' };
export function RecurringPage() {
  const { snapshot, run, busy } = useLedger();
  const [tab, setTab] = useState('pending'),
    [editing, setEditing] = useState<RecurringRule | 'new' | null>(null),
    [paying, setPaying] = useState<RecurringOccurrence | null>(null),
    [error, setError] = useState('');
  const [statusTarget, setStatusTarget] = useState<{
      rule: RecurringRule;
      status: RecurringRule['status'];
    } | null>(null),
    [resumeDate, setResumeDate] = useState(localToday());
  const rules = snapshot.recurringRules ?? [],
    occurrences = snapshot.recurringOccurrences ?? [];
  const pending = occurrences
    .filter((o) => !o.deletedAt && o.status === 'pending' && o.scheduledDate <= localToday())
    .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || a.id.localeCompare(b.id));
  async function action(work: Parameters<typeof run>[0], message: string) {
    setError('');
    try {
      await run(work, message);
    } catch (failure) {
      setError((failure as Error).message);
    }
  }
  return (
    <div className="page-stack stage6-page">
      <a className="text-link" href="#/settings">
        返回设置
      </a>
      <div className="section-heading">
        <h2>周期账单</h2>
        <button className="button button-primary" disabled={busy} onClick={() => setEditing('new')}>
          <Plus size={18} />
          创建周期账单
        </button>
      </div>
      <p className="field-help">
        仅 App
        内提醒，不自动扣款。暂停/取消保留已有待办与历史付款；恢复从指定日期继续，不补暂停期间。
      </p>
      <div className="history-period" role="group" aria-label="周期账单视图">
        {[
          ['pending', `待确认 ${pending.length}`],
          ['rules', '计划与管理'],
          ['history', '处理记录'],
        ].map(([key, label]) => (
          <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {tab === 'pending' && (
        <Card label="周期待确认列表">
          <SectionHeading title="到期待确认" />
          {pending.length === 0 && <p className="budget-empty">没有到期待确认账单。</p>}
          {pending.map((o) => (
            <div className="stage6-row" key={o.id}>
              <div>
                <h3>{o.name}</h3>
                <p>
                  计划 {o.scheduledDate} · {categoryName(o.categoryId)}
                </p>
                <Money minor={o.expectedAmount} currency={o.currency} />
                {o.resolutionNote && <p>{o.resolutionNote}</p>}
              </div>
              <div className="stage6-actions">
                <button
                  className="button button-primary"
                  disabled={busy}
                  onClick={() => setPaying(o)}
                >
                  确认付款
                </button>
                <button
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() =>
                    void action(
                      (repo) => repo.resolveOccurrence(o.ruleId, o.scheduledDate, 'skip'),
                      '本期已跳过，没有扣款',
                    )
                  }
                >
                  跳过本期
                </button>
              </div>
            </div>
          ))}
        </Card>
      )}
      {tab === 'rules' && (
        <Card label="周期规则列表">
          {rules.length === 0 && <p className="budget-empty">尚未创建周期规则。</p>}
          {rules.map((r) => (
            <div className="stage6-row" key={r.id}>
              <div>
                <h3>
                  {r.name} <small>{statuses[r.status]}</small>
                </h3>
                <p>
                  每 {r.interval} {frequencies[r.frequency]} ·{' '}
                  <Money minor={r.expectedAmount} currency={r.currency} />
                </p>
                <p>
                  下一计划 {r.nextDueDate ?? '已结束'} ·{' '}
                  {snapshot.accounts.find((a) => a.id === r.accountId)?.name ?? '账户不可用'}
                </p>
              </div>
              <div className="stage6-actions">
                {r.status !== 'cancelled' && (
                  <>
                    <button
                      className="button button-secondary"
                      disabled={busy}
                      onClick={() => setEditing(r)}
                    >
                      编辑规则
                    </button>
                    <button
                      className="button button-secondary"
                      disabled={busy}
                      onClick={() => {
                        setResumeDate(localToday());
                        setStatusTarget({
                          rule: r,
                          status: r.status === 'active' ? 'paused' : 'active',
                        });
                      }}
                    >
                      {r.status === 'active' ? '暂停' : '恢复'}
                    </button>
                    <button
                      className="button button-secondary"
                      disabled={busy}
                      onClick={() => setStatusTarget({ rule: r, status: 'cancelled' })}
                    >
                      取消未来周期
                    </button>
                  </>
                )}
                {r.status === 'active' &&
                  r.nextDueDate &&
                  r.nextDueDate > localToday() &&
                  !occurrences.some(
                    (o) =>
                      o.ruleId === r.id &&
                      o.scheduledDate === r.nextDueDate &&
                      o.status !== 'pending',
                  ) && (
                    <button
                      className="button button-primary"
                      disabled={busy}
                      onClick={() => setPaying(makeOccurrence(r, r.nextDueDate!))}
                    >
                      提前支付
                    </button>
                  )}
                {r.nextDueDate &&
                  occurrences.some(
                    (o) =>
                      o.ruleId === r.id &&
                      o.scheduledDate === r.nextDueDate &&
                      o.status !== 'pending',
                  ) && <p className="field-help">该计划已提前处理，可在处理记录查看。</p>}
              </div>
            </div>
          ))}
        </Card>
      )}
      {tab === 'history' && (
        <Card label="周期处理记录">
          {occurrences.filter((o) => o.status !== 'pending').length === 0 && (
            <p className="budget-empty">没有已处理记录。</p>
          )}
          {occurrences
            .filter((o) => o.status !== 'pending')
            .sort((a, b) => b.scheduledDate.localeCompare(a.scheduledDate))
            .map((o) => (
              <div className="stage6-row" key={o.id}>
                <div>
                  <h3>
                    {o.name} · {o.status === 'confirmed' ? '已支付' : '已跳过'}
                  </h3>
                  <p>
                    计划 {o.scheduledDate}
                    {o.actualPaymentDate ? ` · 实付 ${o.actualPaymentDate}` : ''}
                  </p>
                  {o.actualAmount && <Money minor={o.actualAmount} currency={o.actualCurrency!} />}
                  {o.resolutionNote && <p>{o.resolutionNote}</p>}
                </div>
                {o.linkedTransactionId && (
                  <a className="text-link" href={`#/bills/${o.linkedTransactionId}`}>
                    查看正式交易
                  </a>
                )}
              </div>
            ))}
        </Card>
      )}
      {editing && (
        <RuleEditor
          rule={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {paying && <Payment item={paying} onClose={() => setPaying(null)} />}
      {statusTarget && (
        <Modal
          title={
            statusTarget.status === 'active'
              ? '恢复周期规则'
              : statusTarget.status === 'paused'
                ? '暂停周期规则'
                : '取消未来周期'
          }
          busy={busy}
          onClose={() => setStatusTarget(null)}
        >
          <p>
            已有待确认项与历史付款保留，不撤销正式交易。
            {statusTarget.status === 'active'
              ? '从恢复日期继续原锚点计划，暂停期间不自动补记。'
              : '此后不再生成新周期待办。'}
          </p>
          {statusTarget.status === 'active' && (
            <label className="stage6-fields">
              恢复日期
              <input
                type="date"
                min={localToday()}
                value={resumeDate}
                onChange={(e) => setResumeDate(e.target.value)}
              />
            </label>
          )}
          <button
            className="button button-primary"
            disabled={busy}
            onClick={async () => {
              setError('');
              try {
                await run(
                  (repo) =>
                    repo.setRecurringStatus(
                      statusTarget.rule.id,
                      statusTarget.rule.version,
                      statusTarget.status,
                      resumeDate,
                    ),
                  '周期状态已更新',
                );
                setStatusTarget(null);
              } catch (failure) {
                setError((failure as Error).message);
                setStatusTarget(null);
              }
            }}
          >
            确认
            {statusTarget.status === 'active'
              ? '恢复'
              : statusTarget.status === 'paused'
                ? '暂停'
                : '取消未来周期'}
          </button>
        </Modal>
      )}
    </div>
  );
}
