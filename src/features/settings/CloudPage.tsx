import { useEffect, useMemo, useState } from 'react';
import { AuthForm, useAuth } from '../../app/AuthProvider';
import { useSync } from '../../app/SyncProvider';
import { useLedger } from '../../app/LedgerProvider';
import { canonical, createBackup, mergePreview } from '../../domain/backup';
import type { BackupData, RestoreChoices } from '../../domain/backup';
import type { CloudLedger, CloudRecord } from '../../infrastructure/sync/models';
import { recordsData } from '../../infrastructure/sync/codec';
import { cloudChoiceKeys } from '../../infrastructure/sync/conflicts';
import {
  claimLegacy,
  clearOwnedCache,
  logoutArchive,
  hasBusiness,
  legacySources,
} from '../../infrastructure/sync/migration';
import type { LegacySource } from '../../infrastructure/sync/migration';
import { Card, SectionHeading } from '../../shared/ui';
import { FileActions } from '../../shared/file-export';
import type { ExportFile } from '../../shared/file-export';
import { Modal, PrivacyButton } from '../../shared/finance-ui';
import { displayRate, formatMoney } from '../../domain/money';

type Preview = {
  kind: 'initialize' | 'conflict';
  local: BackupData;
  token: string;
  ledger: CloudLedger;
  remote: CloudRecord[];
  groups?: string[][];
  wanted?: Map<string, import('../../infrastructure/sync/models').SyncRecord>;
};
function Counts({ data }: { data: BackupData }) {
  return (
    <p className="restore-counts">
      <span>账户 {data.accounts.length}</span>
      <span>交易 {data.transactions.length}</span>
      <span>预算 {data.budgets.length}</span>
      <span>周期 {data.recurringRules.length}</span>
    </p>
  );
}
function Choices({
  conflicts,
  choices,
  onChange,
}: {
  conflicts: { key: string; label: string }[];
  choices: RestoreChoices;
  onChange: (next: RestoreChoices) => void;
}) {
  return (
    <div className="restore-conflicts">
      {conflicts.map((c) => (
        <label key={c.key}>
          {c.label}
          <select
            aria-label={`迁移选择 ${c.label}`}
            value={choices[c.key] ?? 'keep'}
            onChange={(e) => onChange({ ...choices, [c.key]: e.target.value as 'keep' | 'import' })}
          >
            <option value="keep">保留当前本机版本</option>
            <option value="import">采用待合并版本（整组）</option>
          </select>
        </label>
      ))}
    </div>
  );
}
export function CloudPage() {
  const auth = useAuth(),
    sync = useSync(),
    { snapshot, run, reload } = useLedger();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [sources, setSources] = useState<LegacySource[]>([]),
    [source, setSource] = useState<LegacySource | null>(null),
    [sourceLocal, setSourceLocal] = useState<BackupData | null>(null),
    [choices, setChoices] = useState<RestoreChoices>({}),
    [preview, setPreview] = useState<Preview | null>(null),
    [resolutions, setResolutions] = useState<Record<string, 'local' | 'cloud'>>({}),
    [logout, setLogout] = useState(false),
    [clear, setClear] = useState(false),
    [phrase, setPhrase] = useState(''),
    [file, setFile] = useState<ExportFile | null>(null),
    [downloaded, setDownloaded] = useState(false),
    [archive, setArchive] = useState<Awaited<ReturnType<typeof logoutArchive>> | null>(null);
  const remoteData = useMemo(
    () =>
      preview?.remote.length ? recordsData(preview.remote, preview.local.appSettings[0]) : null,
    [preview],
  );
  const merge = useMemo(
    () =>
      source && sourceLocal
        ? mergePreview(
            sourceLocal,
            {
              ...source.data,
              appSettings: source.data.appSettings.map((s) => ({
                ...s,
                hideAmounts: sourceLocal.appSettings[0].hideAmounts,
                themeMode: sourceLocal.appSettings[0].themeMode,
              })),
            },
            choices,
          )
        : preview && remoteData
          ? mergePreview(preview.local, remoteData, choices)
          : null,
    [source, sourceLocal, preview, remoteData, choices],
  );
  useEffect(() => {
    let live = true;
    if (sync.service && auth.session)
      void legacySources(auth.session.user.id, sync.service.store.db)
        .then((s) => {
          if (live) setSources(s);
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    return () => {
      live = false;
    };
  }, [sync.service, auth.session?.user.id]);
  async function action(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (failure) {
      setError((failure as Error).message);
      if (sync.service?.stopped) {
        sync.service.stopped = false;
        await reload();
      }
    } finally {
      setBusy(false);
    }
  }
  async function inspect() {
    if (!sync.service) return;
    const remote = await sync.service.snapshot(),
      local = await sync.service.store.data(),
      state = await sync.service.store.state();
    const conflicts = state.meta.conflict
      ? cloudChoiceKeys(
          remote.records,
          await sync.service.store.db.getAll('syncShadow'),
          state.flight ? [state.flight] : [],
          state.queue,
        )
      : null;
    setPreview({
      kind: conflicts ? 'conflict' : 'initialize',
      local,
      token: canonical(local),
      ledger: remote.ledger,
      remote: remote.records,
      groups: conflicts?.groups.filter((g) => g.some((k) => conflicts.dropped.has(k))),
      wanted: conflicts?.wanted,
    });
    setChoices({});
    setResolutions({});
  }
  async function latest(p: Preview) {
    const fresh = await sync.service!.snapshot();
    if (
      fresh.ledger.id !== p.ledger.id ||
      fresh.ledger.revision !== p.ledger.revision ||
      canonical(fresh.records) !== canonical(p.remote)
    )
      throw new Error('预览后云端账本发生变化，请重新读取预览，再作选择。');
  }
  return (
    <div className="page-stack cloud-page">
      <a className="text-link" href="#/settings">
        返回设置
      </a>
      <h2>登录与云同步</h2>
      {auth.error && (
        <p className="form-error" role="alert">
          {auth.error}
        </p>
      )}
      {!auth.session ? (
        <>
          <p>当前数据仅保存在本设备，尚未同步到云端。</p>
          <AuthForm />
        </>
      ) : (
        <>
          <Card label="真实同步状态">
            <SectionHeading title={sync.label}>
              <PrivacyButton />
            </SectionHeading>
            <p className="cloud-account">当前账号：{auth.session.user.email}</p>
            <p>
              待上传操作：{sync.pending} · 待处理冲突：{sync.meta?.conflict ? 1 : 0} 批
            </p>
            <p className="field-help">
              最近成功同步：
              {sync.meta?.lastSyncedAt
                ? new Date(sync.meta.lastSyncedAt).toLocaleString('zh-CN')
                : '尚无'}
              {!sync.meta?.ledgerId && ' · 尚未绑定云账本'}
            </p>
            {sync.error && (
              <p role="alert" className="form-error">
                {sync.error}
              </p>
            )}
            <div className="stage6-actions">
              {!sync.meta?.ledgerId ? (
                <button
                  className="button button-primary"
                  disabled={busy || !sync.service}
                  onClick={() => void action(inspect)}
                >
                  预览首次同步
                </button>
              ) : sync.meta.conflict ? (
                <button
                  className="button button-primary"
                  disabled={busy}
                  onClick={() => void action(inspect)}
                >
                  查看并处理冲突
                </button>
              ) : (
                <button
                  className="button button-primary"
                  disabled={busy || sync.phase === 'syncing'}
                  onClick={() => void action(sync.sync)}
                >
                  手动同步 / 重试
                </button>
              )}
              <button
                className="button button-secondary"
                disabled={busy || sync.phase === 'syncing'}
                onClick={() => {
                  setLogout(true);
                  setFile(null);
                  setDownloaded(false);
                  setClear(false);
                  setPhrase('');
                }}
              >
                退出登录
              </button>
            </div>
            <p className="field-help">
              先写入本地，再等待服务端确认。金额隐藏与外观仅保存在当前设备；新账号设备默认隐藏金额。
            </p>
          </Card>
          {!!sources.length && (
            <Card label="原本机账本迁移">
              <h2>发现原本机账本</h2>
              <p>
                未自动上传或覆盖。原始数据会保留，并在确认迁移后归属当前账号；其他账号不能导入这份缓存。
              </p>
              {sources.map((s) => (
                <div className="cloud-source" key={s.name}>
                  <Counts data={s.data} />
                  <button
                    className="button button-secondary"
                    disabled={busy}
                    onClick={() =>
                      void action(async () => {
                        const local = await sync.service!.store.data();
                        setSource(s);
                        setSourceLocal(local);
                        setPreview(null);
                        setChoices({});
                      })
                    }
                  >
                    预览迁移{s.name.endsWith('-guest') ? '访客' : '原本机'}账本
                  </button>
                </div>
              ))}
            </Card>
          )}
          {source && sourceLocal && merge && (
            <Card label="原本机迁移预览">
              <h2>迁移预览</h2>
              <Counts data={source.data} />
              <p>
                新增 {merge.added} 组 · 相同 {merge.duplicate} 组 · 冲突 {merge.conflicts.length}{' '}
                组。未选择的冲突保留当前账号本机版本。
              </p>
              <Choices conflicts={merge.conflicts} choices={choices} onChange={setChoices} />
              {merge.error && <p className="form-error">{merge.error}</p>}
              <div className="stage6-actions">
                <button
                  className="button button-primary"
                  disabled={busy || !!merge.error}
                  onClick={() =>
                    void action(async () => {
                      await claimLegacy(
                        sync.service!.store.db,
                        auth.session!.user.id,
                        source,
                        canonical(sourceLocal),
                        choices,
                      );
                      setSources((v) => v.filter((s) => s.name !== source.name));
                      setSource(null);
                      setSourceLocal(null);
                      await reload();
                      await sync.refresh();
                      if (sync.meta?.ledgerId) await sync.sync();
                    })
                  }
                >
                  确认迁移到当前账号本机账本
                </button>
                <button className="button button-secondary" onClick={() => setSource(null)}>
                  取消迁移
                </button>
              </div>
            </Card>
          )}
          {preview && (
            <Card label={preview.kind === 'conflict' ? '同步冲突预览' : '首次同步预览'}>
              <h2>{preview.kind === 'conflict' ? '选择冲突版本' : '首次同步预览'}</h2>
              <p>本机账本</p>
              <Counts data={preview.local} />
              <p>云端账本 · 版本 {preview.ledger.revision}</p>
              {remoteData ? <Counts data={remoteData} /> : <p>云端为空；不会用空账本覆盖本机。</p>}
              {preview.kind === 'initialize' ? (
                <>
                  <p>
                    {hasBusiness(preview.local) && remoteData && hasBusiness(remoteData)
                      ? '两端均有数据：按稳定 ID 合并，冲突需明确审阅，未选择时保留本机。'
                      : remoteData && hasBusiness(remoteData)
                        ? '下载云账本并校验关联与余额。'
                        : '确认后上传当前本机账本，完整账本得到云端确认后才显示已同步。'}
                  </p>
                  {merge && hasBusiness(preview.local) && remoteData && hasBusiness(remoteData) && (
                    <>
                      <p>
                        新增 {merge.added} 组 · 重复 {merge.duplicate} 组 · 冲突{' '}
                        {merge.conflicts.length} 组
                      </p>
                      <Choices
                        conflicts={merge.conflicts}
                        choices={choices}
                        onChange={setChoices}
                      />
                      {merge.error && <p className="form-error">{merge.error}</p>}
                    </>
                  )}
                  <button
                    className="button button-primary"
                    disabled={busy || !!(hasBusiness(preview.local) && merge?.error)}
                    onClick={() =>
                      void action(async () => {
                        await latest(preview);
                        if ((await sync.service!.store.localToken()) !== preview.token)
                          throw new Error('预览后本机账本发生变化，请重新预览。');
                        const both =
                          !!remoteData && hasBusiness(remoteData) && hasBusiness(preview.local);
                        if (both)
                          await run(
                            (repo) =>
                              repo.restoreBackup(
                                createBackup(remoteData!),
                                'merge',
                                choices,
                                preview.token,
                              ),
                            '已合并到本机，等待云端确认',
                          );
                        const data = await sync.service!.store.data();
                        await sync.service!.store.initialize(
                          preview.ledger,
                          preview.remote,
                          both ? canonical(data) : preview.token,
                          both ||
                            hasBusiness(preview.local) ||
                            !remoteData ||
                            !hasBusiness(remoteData),
                        );
                        setPreview(null);
                        await reload();
                        await sync.sync();
                      })
                    }
                  >
                    确认首次同步
                  </button>
                </>
              ) : (
                <>
                  <p>
                    按完整关联组选择版本；独立的新交易会继续上传。处理前建立本机安全副本，选择不一致时会阻止提交。
                  </p>
                  {preview.groups?.map((group) => (
                    <div className="cloud-conflict" key={group[0]}>
                      <label>
                        关联组（{group.length} 项）
                        <select
                          aria-label={`同步冲突 ${group[0]}`}
                          value={resolutions[group[0]] ?? ''}
                          onChange={(e) =>
                            setResolutions((v) => ({
                              ...v,
                              [group[0]]: e.target.value as 'local' | 'cloud',
                            }))
                          }
                        >
                          <option value="">请选择保留版本</option>
                          <option value="local">保留本机版本（整组）</option>
                          <option value="cloud">保留云端版本（整组）</option>
                        </select>
                      </label>
                      {group.map((key) => {
                        const local = preview.wanted?.get(key),
                          remote = preview.remote.find((r) => r.key === key);
                        return (
                          <div key={key}>
                            <p className="cloud-key">{key}</p>
                            <RecordComparison
                              local={local?.body}
                              remote={remote?.body}
                              hidden={snapshot.settings.hideAmounts}
                              localData={preview.local}
                              remoteData={remoteData}
                            />
                          </div>
                        );
                      })}
                    </div>
                  ))}
                  <button
                    className="button button-primary"
                    disabled={busy || !preview.groups?.every((g) => resolutions[g[0]])}
                    onClick={() =>
                      void action(async () => {
                        await latest(preview);
                        await sync.service!.store.resolve(
                          preview.remote,
                          preview.ledger.revision,
                          resolutions,
                          preview.token,
                        );
                        setPreview(null);
                        await reload();
                        await sync.sync();
                      })
                    }
                  >
                    确认所选版本并继续同步
                  </button>
                </>
              )}
              <div className="stage6-actions">
                <button
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => void action(inspect)}
                >
                  重新读取预览
                </button>
                <button
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => setPreview(null)}
                >
                  {preview.kind === 'conflict' ? '暂不处理' : '取消'}
                </button>
              </div>
            </Card>
          )}
        </>
      )}
      {busy && <p role="status">正在校验或同步，请稍候…</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {logout && (
        <Modal
          title="安全退出登录"
          onClose={() => {
            if (!busy) setLogout(false);
          }}
        >
          <p>
            待上传 {sync.pending}{' '}
            项。未同步修改保存在本机，退出后不会自动上传；重新登录所属账号可以继续。
          </p>
          <p className="field-help">
            保留缓存仅在应用界面锁定，没有加密；能访问此浏览器存储的人仍可能读取数据。公共电脑建议先下载备份，再清理当前账号缓存。
          </p>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={clear}
              disabled={busy}
              onChange={(e) => setClear(e.target.checked)}
            />
            退出并清理当前账号在本设备的账本缓存及原迁移来源
          </label>
          {clear && (
            <>
              <button
                className="button button-secondary"
                disabled={busy}
                onClick={() =>
                  void action(async () => {
                    const archive = await logoutArchive(
                      sync.service!.store.db,
                      auth.session!.user.id,
                    );
                    setArchive(archive);
                    setFile({
                      filename: 'qingji-before-logout.json',
                      content: JSON.stringify(archive.output, null, 2),
                      type: 'application/json',
                    });
                    setDownloaded(false);
                  })
                }
              >
                生成退出前完整备份
              </button>
              {file && <FileActions file={file} />}
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={downloaded}
                  disabled={!file || busy}
                  onChange={(e) => setDownloaded(e.target.checked)}
                />
                我已下载并妥善保存以上备份
              </label>
              <label>
                输入“清理当前账号缓存”确认
                <input value={phrase} disabled={busy} onChange={(e) => setPhrase(e.target.value)} />
              </label>
            </>
          )}
          <div className="stage6-actions">
            <button
              className="button button-primary"
              disabled={busy || (clear && (!downloaded || phrase !== '清理当前账号缓存'))}
              onClick={() =>
                void action(async () => {
                  await sync.pause();
                  if (clear)
                    await clearOwnedCache(sync.service!.store.db, auth.session!.user.id, archive!);
                  await auth.signOut();
                })
              }
            >
              {clear ? '清理并退出' : '保留缓存并退出'}
            </button>
            <button
              className="button button-secondary"
              disabled={busy}
              onClick={() => setLogout(false)}
            >
              取消
            </button>
          </div>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
        </Modal>
      )}
    </div>
  );
}

function RecordComparison({
  local,
  remote,
  hidden,
  localData,
  remoteData,
}: {
  local: unknown;
  remote: unknown;
  hidden: boolean;
  localData: BackupData;
  remoteData: BackupData | null;
}) {
  const fields = (value: unknown, prefix = ''): Record<string, string> => {
    if (value === null || typeof value !== 'object') return { [prefix]: String(value ?? '缺失') };
    return Object.assign(
      {},
      ...Object.entries(value).map(([key, v]) => fields(v, prefix ? `${prefix}.${key}` : key)),
    );
  };
  const a = fields(local),
    b = fields(remote),
    keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  if (hidden)
    return (
      <p className="field-help">
        金额已隐藏。请通过上方隐私按钮显示金额后查看版本字段；选择始终作用于完整关联组。
      </p>
    );
  return (
    <>
      <div className="cloud-version-grid">
        <VersionSummary title="本机版本" body={local} data={localData} />
        <VersionSummary title="云端版本" body={remote} data={remoteData} />
      </div>
      <details>
        <summary>查看本机 / 云端及修改字段差异</summary>
        <div className="cloud-diff" role="region" aria-label="版本字段对比">
          <table>
            <thead>
              <tr>
                <th>字段</th>
                <th>本机版本</th>
                <th>云端版本</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr className={a[k] !== b[k] ? 'cloud-changed' : ''} key={k}>
                  <th>{k}</th>
                  <td>{a[k] ?? '缺失'}</td>
                  <td>{b[k] ?? '缺失'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

function VersionSummary({
  title,
  body,
  data,
}: {
  title: string;
  body: unknown;
  data: BackupData | null;
}) {
  const value = body as Partial<BackupData> | undefined,
    t = value?.transactions?.[0],
    a = value?.accounts?.[0],
    budget = value?.budgets?.[0],
    rule = value?.recurringRules?.[0],
    rate = value?.monthlyRates?.[0];
  const row = t ?? a ?? budget ?? rule ?? rate;
  return (
    <div className="cloud-version">
      <h3>{title}</h3>
      {!value ? (
        <p>此端没有该记录</p>
      ) : (
        <>
          <p>
            {t
              ? formatMoney(t.amountMinor, t.currency)
              : a
                ? a.name
                : budget
                  ? budget.month + ' 预算'
                  : rule
                    ? rule.name
                    : rate
                      ? `${rate.month} 月度汇率：1 MYR = ${displayRate(rate.rate)} CNY`
                      : '账本设置 / 分类'}
          </p>
          {t && (
            <>
              <p>
                账户：{data?.accounts.find((a) => a.id === t.accountId)?.name ?? t.accountId}
                {t.toAccountId
                  ? ' → ' +
                    (data?.accounts.find((a) => a.id === t.toAccountId)?.name ?? t.toAccountId)
                  : ''}
              </p>
              <p>
                分类：{data?.categories.find((c) => c.id === t.categoryId)?.name ?? t.type} · 日期{' '}
                {t.businessDate}
              </p>
              <p>
                备注：{t.note || '无'} · {t.deletedAt ? '已删除' : '有效'}
              </p>
              {t.toCurrency && t.receivedMinor && (
                <p>到账 {formatMoney(t.receivedMinor, t.toCurrency)}</p>
              )}
            </>
          )}
          {row && (
            <p className="field-help">修改于 {new Date(row.updatedAt).toLocaleString('zh-CN')}</p>
          )}
        </>
      )}
    </div>
  );
}
