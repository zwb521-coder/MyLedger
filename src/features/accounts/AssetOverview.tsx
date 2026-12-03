import { useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import { assetSummary } from '../../domain/accounts';
import type { Currency } from '../../domain/models';
import { convertAssets, displayRate } from '../../domain/money';
import { Card, SectionHeading } from '../../shared/ui';
import { DateTime, Money } from '../../shared/finance-ui';

export function AssetOverview({
  onRate,
  onChangeCurrency,
}: {
  onRate: () => void;
  onChangeCurrency: (currency: Currency) => void;
}) {
  const { snapshot, busy } = useLedger();
  const [assetIds, setAssetIds] = useState<Set<string> | null>(null);
  const included = snapshot.accounts.filter(
    (account) => assetIds === null || assetIds.has(account.id),
  );
  const assets = assetSummary(included, snapshot.entries);
  const settings = snapshot.settings;
  const labels = { active: '正常', hidden: '隐藏', archived: '已归档' };
  const total = settings.assetRate
    ? convertAssets(assets.myr, assets.cny, settings.assetRate, settings.defaultCurrency)
    : null;
  return (
    <Card className="asset-preview" label="真实资产概览">
      <SectionHeading title="资产概览">
        <label className="currency-label">
          <span className="sr-only">总资产显示币种</span>
          <select
            value={settings.defaultCurrency}
            disabled={busy}
            onChange={(event) => onChangeCurrency(event.target.value as Currency)}
          >
            <option value="MYR">MYR</option>
            <option value="CNY">CNY</option>
          </select>
        </label>
      </SectionHeading>
      <div className="balance asset-total">
        <span>{assets.unknown ? '已知账户合计' : assetIds ? '所选账户合计' : '总资产'}</span>
        <strong data-testid="asset-total">
          <Money minor={total} currency={settings.defaultCurrency} placeholder="待确认汇率" />
        </strong>
        {assets.unknown > 0 && (
          <p className="unknown-balance-note">
            {assets.unknown} 个账户余额待设置，尚未计入；此处不是完整真实总资产。
          </p>
        )}
        {assetIds && <p>当前范围包含 {included.length} 个账户。</p>}
      </div>
      <div className="currency-placeholders">
        <span>
          MYR 已知合计{' '}
          <strong data-testid="myr-total">
            <Money minor={assets.myr} currency="MYR" />
          </strong>
        </span>
        <span>
          CNY 已知合计{' '}
          <strong data-testid="cny-total">
            <Money minor={assets.cny} currency="CNY" />
          </strong>
        </span>
      </div>
      <div className="asset-rate-row">
        {settings.assetRate ? (
          <div>
            <p>已确认：1 MYR = {displayRate(settings.assetRate)} CNY</p>
            <p className="field-help">
              确认于 <DateTime value={settings.rateConfirmedAt} />
            </p>
          </div>
        ) : (
          <p className="muted-text">尚未确认估值汇率，暂不进行双币种折算。</p>
        )}
        <button className="button button-secondary" onClick={onRate} disabled={busy}>
          {settings.assetRate ? '修改汇率' : '设置汇率以计算总资产'}
        </button>
      </div>
      <details className="asset-scope">
        <summary>资产范围 · 默认包含隐藏及归档账户</summary>
        <button className="text-link" onClick={() => setAssetIds(null)}>
          包含所有账户
        </button>
        {snapshot.accounts.map((account) => (
          <label className="checkbox-row" key={account.id}>
            <input
              type="checkbox"
              checked={assetIds === null || assetIds.has(account.id)}
              onChange={(event) =>
                setAssetIds((current) => {
                  const next = new Set(current ?? snapshot.accounts.map((item) => item.id));
                  if (event.target.checked) next.add(account.id);
                  else next.delete(account.id);
                  return next;
                })
              }
            />
            <span>
              {account.name} · {account.currency} · {labels[account.status]}
            </span>
          </label>
        ))}
      </details>
    </Card>
  );
}
