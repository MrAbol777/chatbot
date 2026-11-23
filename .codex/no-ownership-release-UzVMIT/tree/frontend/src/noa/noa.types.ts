export type NoaReceiptStatus = 'pending' | 'approved' | 'rejected';

export type NoaExchangeRate = {
  fiatCurrency: 'TOMAN';
  tomanPerNoa: string;
  version: string;
  isActive?: boolean;
  updatedAt?: string | null;
};

export type NoaBankTransferAccount = {
  cardNumber: string;
  cardHolderName: string;
  version: string;
  updatedByAdminId?: string | null;
  updatedAt: string | null;
};

export type NoaDailyFree = {
  enabled: boolean;
  dailyNoa: string;
  usedNoa: string;
  remainingNoa: string;
  globalCapReached: boolean;
  resetsAt: string | null;
};

export type NoaWallet = {
  currency: 'NOA';
  availableBalance: string;
  reservedBalance: string;
  totalBalance: string;
  updatedAt: string | null;
  exchangeRate: NoaExchangeRate;
  bankTransferAccount: NoaBankTransferAccount | null;
  dailyFree: NoaDailyFree | null;
};

export type AdminNoaDailyFreeSetting = {
  value: string;
  version: string;
  updatedAt: string | null;
  updatedByAdminId: string | null;
};

export type AdminNoaDailyFreeConfig = {
  dailyFree: AdminNoaDailyFreeSetting;
  globalCap: AdminNoaDailyFreeSetting;
  globalUsedTodayNoa: string;
  maxNoa: string;
  resetsAt: string | null;
};

export type NoaReceipt = {
  receiptId: string;
  userId?: string;
  declaredToman: string | null;
  verifiedToman: string | null;
  calculatedNoa: string | null;
  approvedNoa: string | null;
  exchangeRateSnapshot: string | null;
  status: NoaReceiptStatus;
  mimeType?: string | null;
  sizeBytes?: number | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  manualOverride?: boolean;
  overrideReason?: string | null;
  imageUrl?: string | null;
  user?: {
    userId: string;
    name?: string | null;
    phone?: string | null;
  };
};

export type NoaPricingConfig = {
  actionKey: string;
  unit: string;
  unitPrice: string;
  isActive: boolean;
  version: string;
  updatedAt: string | null;
  updatedByAdminId?: string | null;
};

export type NoaPublicConfig = {
  exchangeRate: NoaExchangeRate;
  pricingConfigs: NoaPricingConfig[];
  bankTransferAccount: NoaBankTransferAccount | null;
  paymentGatewayEnabled: false;
};

export type AdminIdentity = {
  id?: string;
  username?: string;
  role: string;
};

export type AdminNoaUser = {
  userId: string;
  name: string;
  phone?: string | null;
};

export type AdminNoaUserWallet = {
  user: AdminNoaUser;
  wallet: {
    availableBalance: string;
    reservedBalance: string;
    totalBalance: string;
    updatedAt: string | null;
  };
};

export type AdminNoaWalletAdjustment = {
  transactionId: string;
  deltaNoa: string;
  amountNoa: string;
  replayed: boolean;
  wallet: {
    availableBalance: string;
    reservedBalance: string;
    totalBalance: string;
    updatedAt: string | null;
  };
};

export type NoaChatPricingMode = 'fixed' | 'shadow' | 'token';

export type AdminNoaPricingPolicy = {
  markupPercent: string;
  chatPricingMode: NoaChatPricingMode;
  fallbackModelKey: string;
  rateMinToman: string;
  rateMaxToman: string;
  maxRateJumpPercent: string;
  rateStaleAfterMinutes: number;
  manualRateLocked: boolean;
  version: string;
  updatedAt: string | null;
};

export type AdminNoaUsdRate = {
  rateId: string;
  tomanPerUsd: string;
  source: string;
  status: 'accepted' | 'rejected' | 'pending_review';
  reason: string | null;
  observedAt: string | null;
  createdByAdminId: string | null;
  reviewedByAdminId: string | null;
};

export type AdminNoaCurrentUsdRate = AdminNoaUsdRate & {
  ageMinutes: number;
  stale: boolean;
};

export type AdminNoaModelCost = {
  modelKey: string;
  inputUsdPerMillion: string;
  outputUsdPerMillion: string;
  isActive: boolean;
  note: string | null;
  version: string;
};

export type AdminNoaActionCost = {
  actionKey: string;
  usdUnitCost: string | null;
  autoPrice: boolean;
  note: string | null;
  version: string;
};

export type AdminNoaPricingAlert = {
  code: 'NO_ACCEPTED_RATE' | 'RATE_STALE' | 'RATE_PENDING_REVIEW' | 'UNPRICED_MODELS' | string;
  ageMinutes?: number;
  rateIds?: string[];
  models?: string[];
};

export type AdminNoaCostPricing = {
  policy: AdminNoaPricingPolicy;
  currentRate: AdminNoaCurrentUsdRate | null;
  noaPerUsd: string | null;
  tomanPerNoa: string;
  recentRates: AdminNoaUsdRate[];
  modelCosts: AdminNoaModelCost[];
  actionCosts: AdminNoaActionCost[];
  alerts: AdminNoaPricingAlert[];
};

export type AdminNoaMarginRow = {
  actionKey: string;
  pricingMode: string;
  reservations: number;
  chargedNoa: string;
  freeNoa: string;
  uncollectedNoa: string;
  shadowTokenNoa: string;
  shadowSamples: number;
};

export type AdminNoaMarginReport = {
  days: number;
  since: string;
  rows: AdminNoaMarginRow[];
};

// What one chat turn cost, as reported by the server after the reply.
export type NoaTurnCharge = {
  pricingMode: 'unit' | 'token';
  chargedNoa: string;
  freeNoa: string;
};
