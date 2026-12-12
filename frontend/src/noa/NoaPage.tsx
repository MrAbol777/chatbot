import { useEffect, useState } from 'react';
import Icon from '../components/Icon';
import { Button } from '../design-system/components';
import NoaWalletPanel from './NoaWalletPanel';
import { fetchNoaPublicConfig } from './noa.service';
import type { NoaPricingConfig, NoaWallet } from './noa.types';

type Props = {
  wallet: NoaWallet | null;
  walletLoading: boolean;
  walletError: string;
  onRefreshWallet: () => Promise<NoaWallet | null>;
  /** Refreshes the wallet and the receipt list together. */
  onRefreshAll: () => void;
  refreshVersion: number;
  onBack: () => void;
};

/** The /noa page: top bar plus the wallet. */
export default function NoaPage({ wallet, walletLoading, walletError, onRefreshWallet, onRefreshAll, refreshVersion, onBack }: Props) {
  const [prices, setPrices] = useState<NoaPricingConfig[]>([]);

  // Read-only public prices for the "what can I make" cards. Optional: on failure they stay hidden.
  useEffect(() => {
    let active = true;
    fetchNoaPublicConfig()
      .then((config) => { if (active) setPrices(config.pricingConfigs); })
      .catch(() => { if (active) setPrices([]); });
    return () => { active = false; };
  }, [refreshVersion]);

  return (
    <main className="noa-page">
      <div className="noa-page__shell">
        <header className="noa-page__header">
          <button className="noa-page__back" type="button" onClick={onBack} aria-label="بازگشت به گفتگوها" title="بازگشت">
            <Icon name="chevron-right" size={20} aria-hidden="true" />
          </button>
          <h1>کیف پول نوآ</h1>
          <Button
            className="noa-page__refresh"
            aria-label="بروزرسانی کیف پول و رسیدها"
            title="بروزرسانی"
            type="button"
            variant="secondary"
            iconOnly
            onClick={onRefreshAll}
            disabled={walletLoading}
            startIcon={<Icon name="retry" size={18} className={walletLoading ? 'noa-spinner' : undefined} aria-hidden="true" />}
          />
        </header>
        <NoaWalletPanel
          wallet={wallet}
          walletLoading={walletLoading}
          walletError={walletError}
          onRefreshWallet={onRefreshWallet}
          refreshVersion={refreshVersion}
          prices={prices}
        />
      </div>
    </main>
  );
}
