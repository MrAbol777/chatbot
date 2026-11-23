export { ViewOnly } from '../ui/ViewOnly';

// The Noa finance page is split into focused views instead of one long scroll.
export const NOA_VIEWS = ['overview', 'receipts', 'wallets', 'rate', 'models', 'prices', 'settings'] as const;
export type NoaView = (typeof NOA_VIEWS)[number];

export const NOA_VIEW_LABELS: Record<NoaView, string> = {
  overview: 'نمای کلی',
  receipts: 'رسیدها',
  wallets: 'کیف پول کاربران',
  rate: 'نرخ دلار و سود',
  models: 'هزینهٔ مدل‌ها',
  prices: 'قیمت عملیات',
  settings: 'تنظیمات'
};
