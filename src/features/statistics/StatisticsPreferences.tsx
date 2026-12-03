import { useState } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import { PrivacyButton } from '../../shared/finance-ui';
import type { Currency } from '../../domain/models';
import { useAnalytics } from './useAnalytics';
import { displayRate } from '../../domain/money';

export function StatisticsPreferences() {
  const { snapshot, run, busy } = useLedger();
  const [error, setError] = useState('');
  async function save(patch: { defaultCurrency?: Currency }) {
    setError('');
    try {
      await run((repo) => repo.settings(patch), '统计偏好已保存');
    } catch (failure) {
      setError((failure as Error).message);
    }
  }
  return (
    <>
      <div className="analytics-preferences">
        <label>
          <span className="sr-only">统计币种</span>
          <select
            aria-label="统计币种"
            value={snapshot.settings.defaultCurrency}
            disabled={busy}
            onChange={(event) => void save({ defaultCurrency: event.target.value as Currency })}
          >
            <option>MYR</option>
            <option>CNY</option>
          </select>
        </label>
        <PrivacyButton />
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
export function StatisticsBasisNote({
  missing = 0,
  estimated = 0,
}: {
  missing?: number;
  estimated?: number;
}) {
  const index = useAnalytics();
  return (
    <div className="statistics-basis-note">
      <p>
        {index.basis === 'monthly'
          ? '按交易业务日期所属月份的已保存汇率折算；全年按各月折算金额相加。'
          : index.basis === 'reference'
            ? '按用户确认的当前参考汇率估算；不是交易当日真实汇率。'
            : '可靠历史统计汇率优先；缺失时明确按当前参考汇率估算。'}
        {index.basis !== 'monthly' &&
          (index.rate ? ` 1 MYR = ${displayRate(index.rate)} CNY。` : ' 尚无有效参考汇率。')}
        原币金额与实际成交汇率保持独立。
      </p>
      {index.invalidReference && (
        <p role="alert" className="form-error">
          参考汇率无效，未进行该部分换算，请到账户页重新确认。
        </p>
      )}
      {!!estimated && index.basis === 'historical' && <p>{estimated} 笔异币交易使用参考估算。</p>}
      {!!missing && (
        <p role="note" className="form-error">
          {missing} 笔交易缺少换算依据，当前仅为已折算部分。
          <a href="#/settings/monthly-rates" className="text-link">
            设置月度汇率
          </a>
        </p>
      )}
    </div>
  );
}
