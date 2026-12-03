import { useMemo } from 'react';
import { useLedger } from '../../app/LedgerProvider';
import type { Currency } from '../../domain/models';
import { statisticsIndex } from '../../domain/analytics';

export function useAnalytics(unit?: Currency) {
  const { snapshot } = useLedger();
  const currency = unit ?? snapshot.settings.defaultCurrency;
  const { assetRate, statisticsBasis } = snapshot.settings;
  return useMemo(
    () =>
      statisticsIndex(
        snapshot.transactions,
        currency,
        snapshot.settings,
        snapshot.monthlyRates ?? [],
      ),
    [snapshot.transactions, currency, assetRate, statisticsBasis, snapshot.monthlyRates],
  );
}
