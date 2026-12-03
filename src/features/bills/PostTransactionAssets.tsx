import type { TransactionAssets } from '../../domain/transaction-assets';
import { Money } from '../../shared/finance-ui';

export function PostTransactionAssets({
  assets,
  hasRate,
}: {
  assets: TransactionAssets;
  hasRate: boolean;
}) {
  const placeholder = !assets.knownAccounts ? '余额基准不足' : '待确认汇率';
  return (
    <div className="post-transaction-assets" data-testid="post-transaction-assets">
      <span>
        {assets.unknownAccounts ? '交易后已知资产（不完整）' : '交易后总资产'} · 按当前估值
      </span>
      <div className="post-transaction-totals">
        <span data-testid="post-assets-cny">
          CNY <Money minor={assets.totalCNY} currency="CNY" placeholder={placeholder} />
        </span>
        <span data-testid="post-assets-myr">
          MYR <Money minor={assets.totalMYR} currency="MYR" placeholder={placeholder} />
        </span>
      </div>
      {assets.unknownAccounts > 0 && (
        <span>{assets.unknownAccounts} 个账户缺少该时点的可靠余额基准，未计入。</span>
      )}
      {!hasRate && (
        <span>
          尚未确认估值汇率，原币余额：
          <Money minor={assets.knownAccounts ? assets.cny : null} currency="CNY" /> ·{' '}
          <Money minor={assets.knownAccounts ? assets.myr : null} currency="MYR" />
        </span>
      )}
    </div>
  );
}
