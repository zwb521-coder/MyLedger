import { useEffect, useMemo, useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import { getRepository } from '../../infrastructure/storage/client';
import { Card, SectionHeading } from '../../shared/ui';
import { Modal } from '../../shared/finance-ui';
import { FileDialog } from '../../shared/file-export';
import type { ExportFile } from '../../shared/file-export';
import { canonical, MAX_BACKUP_BYTES, mergePreview, parseBackup } from '../../domain/backup';
import type { BackupData, LedgerBackup, RestoreChoices } from '../../domain/backup';
import { transactionsCsv } from '../../domain/csv';
import { localToday } from '../../domain/accounts';
import { useSync } from '../../app/SyncProvider';

export function DataPage() {
  const sync = useSync();
  const { snapshot, run, busy } = useLedger();
  const [error, setError] = useState(''),
    [reading, setReading] = useState(false),
    [file, setFile] = useState<ExportFile | null>(null);
  const [preview, setPreview] = useState<{
    incoming: LedgerBackup;
    local: BackupData;
    token: string;
  } | null>(null);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge'),
    [choices, setChoices] = useState<RestoreChoices>({}),
    [confirm, setConfirm] = useState(false),
    [phrase, setPhrase] = useState('');
  const [safety, setSafety] = useState<{ id: string; createdAt: string; json: string }[]>([]);
  const merged = useMemo(
    () => (preview ? mergePreview(preview.local, preview.incoming.data, choices) : null),
    [preview, choices],
  );
  async function readSafety() {
    try {
      setSafety(await (await getRepository()).safetyBackups());
    } catch (failure) {
      setError((failure as Error).message);
    }
  }
  useEffect(() => {
    void readSafety();
  }, []);
  async function prepare(text: string) {
    const incoming = parseBackup(text);
    const local = await (await getRepository()).backupData();
    setPreview({ incoming, local, token: canonical(local) });
    setChoices({});
    setMode('merge');
    setPhrase('');
  }
  return (
    <div className="page-stack stage6-page">
      <a className="text-link" href="#/settings">
        返回设置
      </a>
      <h2>数据管理</h2>
      <Card label="账本文件导出">
        <SectionHeading title="导出账本" />
        <p className="field-help">
          完整 JSON 可恢复账本；CSV 用于 Excel
          分析。文件包含真实金额，即使界面隐藏金额也不做删减，请妥善保存。
        </p>
        <div className="stage6-actions">
          <button
            className="button button-primary"
            disabled={busy || reading}
            onClick={async () => {
              setReading(true);
              setError('');
              try {
                const backup = await (await getRepository()).exportBackup();
                setFile({
                  filename: `ledger-backup-${localToday()}.json`,
                  content: JSON.stringify(backup, null, 2),
                  type: 'application/json;charset=utf-8',
                });
              } catch (failure) {
                setError((failure as Error).message);
              } finally {
                setReading(false);
              }
            }}
          >
            导出完整备份
          </button>
          <button
            className="button button-secondary"
            disabled={busy || !!snapshot.invalidTransactionCount}
            onClick={() =>
              setFile({
                filename: `ledger-transactions-${localToday()}.csv`,
                content: transactionsCsv(snapshot.transactions, snapshot.accounts),
                type: 'text/csv;charset=utf-8',
              })
            }
          >
            导出全部交易 CSV
          </button>
        </div>
        <p className="field-help">
          JSON
          包含账户、基准/核对历史、全部交易及墓碑/流水、分类、预算、周期规则和每期状态、确认汇率及应用偏好。月报可重新计算。不会导出登录会话或认证密钥。
        </p>
      </Card>
      <Card label="导入或恢复账本">
        <SectionHeading title="导入或恢复账本" />
        <p className="field-help">
          选择文件后只校验和预览，默认合并并按稳定 ID 去重。恢复前请完成正在提交的操作；单文件最多
          20 MiB。
        </p>
        <label className="stage6-file">
          选择 JSON 备份
          <input
            aria-label="选择 JSON 备份"
            type="file"
            accept=".json,application/json"
            disabled={busy || reading}
            onChange={async (e) => {
              const selected = e.target.files?.[0];
              e.target.value = '';
              if (!selected) return;
              setError('');
              setPreview(null);
              setReading(true);
              try {
                if (selected.size > MAX_BACKUP_BYTES)
                  throw new Error('备份超过 20 MiB，请在桌面处理或缩小账本。');
                await prepare(await selected.text());
              } catch (failure) {
                setError((failure as Error).message);
              } finally {
                setReading(false);
              }
            }}
          />
        </label>
        {reading && <p role="status">正在读取和校验文件…</p>}
      </Card>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {preview && merged && (
        <Card label="恢复预览">
          <SectionHeading title="恢复预览" />
          <p>备份生成于 {new Date(preview.incoming.createdAt).toLocaleString('zh-CN')}</p>
          <div className="restore-counts">
            <span>账户 {preview.incoming.data.accounts.length}</span>
            <span>交易 {preview.incoming.data.transactions.length}</span>
            <span>流水 {preview.incoming.data.ledgerEntries.length}</span>
            <span>预算 {preview.incoming.data.budgets.length}</span>
            <span>周期规则 {preview.incoming.data.recurringRules.length}</span>
            <span>周期记录 {preview.incoming.data.recurringOccurrences.length}</span>
          </div>
          <label className="stage6-select">
            恢复方式
            <select
              aria-label="恢复方式"
              value={mode}
              disabled={busy}
              onChange={(e) => {
                setMode(e.target.value as 'merge' | 'replace');
                setPhrase('');
              }}
            >
              <option value="merge">合并并去重（默认）</option>
              <option value="replace" disabled={!!sync.meta?.ledgerId}>
                高级：完整替换当前账本{sync.meta?.ledgerId ? '（云账本已禁用）' : ''}
              </option>
            </select>
          </label>
          {!!sync.meta?.ledgerId && (
            <p className="field-help">
              当前账本已绑定云同步，完整替换已禁用，避免删除云端数据。合并恢复会进入真实同步队列。
            </p>
          )}
          {mode === 'merge' ? (
            <>
              <p data-testid="restore-counts">
                新增 {merged.added} 组 · 重复 {merged.duplicate} 组 · 冲突 {merged.conflicts.length}{' '}
                组
              </p>
              <p className="field-help">
                账户及其基准/调整、交易及全部流水、周期规则及每期记录各为一个关联组。相同 ID
                内容不同时默认保留现有；不同 ID 的同额同日交易不会去重。
              </p>
              {!!merged.conflicts.length && (
                <>
                  <div className="stage6-actions">
                    <button className="button button-secondary" onClick={() => setChoices({})}>
                      全部保留现有
                    </button>
                    <button
                      className="button button-secondary"
                      onClick={() =>
                        setChoices(
                          Object.fromEntries(
                            merged.conflicts.map((c) => [c.key, 'import' as const]),
                          ),
                        )
                      }
                    >
                      全部采用导入
                    </button>
                  </div>
                  <div className="restore-conflicts">
                    {merged.conflicts.map((c) => (
                      <label key={c.key}>
                        {c.label}
                        <select
                          aria-label={`冲突 ${c.label}`}
                          value={choices[c.key] ?? 'keep'}
                          onChange={(e) =>
                            setChoices((v) => ({
                              ...v,
                              [c.key]: e.target.value as 'keep' | 'import',
                            }))
                          }
                        >
                          <option value="keep">保留现有 / 跳过导入此组</option>
                          <option value="import">采用导入版本（整组）</option>
                        </select>
                      </label>
                    ))}
                  </div>
                </>
              )}
              {merged.error && (
                <p className="form-error" role="alert">
                  {merged.error}
                  。当前选择的关联不一致；请调整相关冲突选择，或取消导入。现有账本未修改。
                </p>
              )}
            </>
          ) : (
            <p className="form-error">
              完整替换将移除当前主账本中备份没有的记录，并采用备份全部内容。系统会在同一事务中先建立可下载恢复的安全副本；保存失败则整笔回滚。安全副本仍在本浏览器，建议另存文件。
            </p>
          )}
          <div className="stage6-actions">
            <button
              className="button button-primary"
              disabled={busy || (mode === 'merge' && !!merged.error)}
              onClick={() => {
                setPhrase('');
                setConfirm(true);
              }}
            >
              检查完毕，继续恢复
            </button>
            <button
              className="button button-secondary"
              disabled={busy}
              onClick={() => setPreview(null)}
            >
              取消导入
            </button>
          </div>
        </Card>
      )}
      <Card label="恢复前安全副本">
        <SectionHeading title="恢复前安全副本" />
        <p className="field-help">
          每次恢复都保留原账本副本，失败时不会留下半个账本。副本不随完整替换删除；可下载 JSON
          后通过上面的预览流程恢复。副本也受浏览器清理影响。
        </p>
        {!safety.length && <p className="budget-empty">尚无恢复前安全副本。</p>}
        {safety.map((s) => (
          <div className="stage6-row" key={s.id}>
            <span>{new Date(s.createdAt).toLocaleString('zh-CN')}</span>
            <div className="stage6-actions">
              <button
                className="button button-secondary"
                onClick={() =>
                  setFile({
                    filename: `ledger-safety-${s.id}.json`,
                    content: s.json,
                    type: 'application/json;charset=utf-8',
                  })
                }
              >
                下载安全副本
              </button>
              <button
                className="button button-secondary"
                disabled={busy || reading}
                onClick={async () => {
                  setError('');
                  setReading(true);
                  try {
                    await prepare(s.json);
                  } catch (failure) {
                    setError((failure as Error).message);
                  } finally {
                    setReading(false);
                  }
                }}
              >
                预览此副本
              </button>
            </div>
          </div>
        ))}
      </Card>
      {file && <FileDialog file={file} onClose={() => setFile(null)} />}
      {confirm && preview && (
        <Modal
          title={mode === 'replace' ? '二次确认完整替换' : '确认合并恢复'}
          onClose={() => setConfirm(false)}
          busy={busy}
        >
          <p>
            {mode === 'replace'
              ? '完整替换当前账本，已确认将采用备份中的全部内容。'
              : '按预览的关联组选择合并，不按金额或日期误删重复消费。'}
            恢复前自动保存安全副本；事务失败原账本保持不变。
          </p>
          {mode === 'replace' && (
            <label className="stage6-fields">
              输入“替换当前账本”
              <input
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                autoComplete="off"
              />
            </label>
          )}
          <button
            className="button button-primary"
            disabled={busy || (mode === 'replace' && phrase !== '替换当前账本')}
            onClick={async () => {
              if (busy) return;
              setError('');
              try {
                await run(
                  (repo) =>
                    repo.restoreBackup(preview.incoming, mode, choices, preview.token, phrase),
                  '恢复已完成；余额、预算与统计已重新计算',
                );
                setPreview(null);
                setConfirm(false);
                await readSafety();
              } catch (failure) {
                setError((failure as Error).message);
                setConfirm(false);
              }
            }}
          >
            {mode === 'replace' ? '确认完整替换' : '确认合并恢复'}
          </button>
        </Modal>
      )}
    </div>
  );
}
