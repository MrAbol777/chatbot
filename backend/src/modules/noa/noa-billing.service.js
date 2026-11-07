'use strict';

const { randomUUID } = require('crypto');
const {
  DAILY_FREE_MAX_NOA,
  NOA_ACTION_KEYS,
  NOA_ACTIONS,
  NOA_CURRENCY,
  NOA_FIAT_CURRENCY,
  NOA_FREE_ELIGIBLE_ACTIONS,
  NOA_FREE_TIMEZONE,
  NOA_SCALE,
  NOA_SETTING_KEYS
} = require('./noa.constants');
const {
  addFixed,
  formatFixed,
  multiplyFixed,
  parseFixed
} = require('./fixed-point');
const {
  digestValue,
  hashIdempotencyKey,
  normalizeMetadata,
  requireText,
  safeEqual
} = require('./noa.crypto');
const { noaError } = require('./noa.errors');
const { PAYMENT_GATEWAY_ENABLED } = require('./payment-gateway');
const { computeTokenNoa } = require('./token-pricing');

// Bounds on what a caller may claim for one chat turn's token estimate.
const MAX_TOKEN_ESTIMATE = 2_000_000;
// Usage snapshots keep at most this many model calls.
const MAX_USAGE_ENTRIES = 40;

const tokenCount = (value, field) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > MAX_TOKEN_ESTIMATE) {
    throw noaError('NOA_INVALID_TOKEN_ESTIMATE', `${field} معتبر نیست.`, 400, { field });
  }
  return number;
};

// A token reservation is sized between the cost of a minimal reply and the
// cost of the longest possible turn.
function normalizeTokenEstimate(value) {
  if (!value || typeof value !== 'object') return null;
  const model = requireText(String(value.model ?? ''), 'tokenEstimate.model');
  const estimate = {
    model,
    ceilingInputTokens: tokenCount(value.ceilingInputTokens, 'ceilingInputTokens'),
    ceilingOutputTokens: tokenCount(value.ceilingOutputTokens, 'ceilingOutputTokens'),
    minimumInputTokens: tokenCount(value.minimumInputTokens, 'minimumInputTokens'),
    minimumOutputTokens: tokenCount(value.minimumOutputTokens, 'minimumOutputTokens')
  };
  if (
    estimate.minimumInputTokens > estimate.ceilingInputTokens ||
    estimate.minimumOutputTokens > estimate.ceilingOutputTokens ||
    estimate.ceilingInputTokens + estimate.ceilingOutputTokens === 0
  ) {
    throw noaError('NOA_INVALID_TOKEN_ESTIMATE', 'برآورد توکن معتبر نیست.', 400);
  }
  return estimate;
}

function normalizeUsageEntries(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 500).map((entry) => ({
    model: String(entry?.model || 'unknown').slice(0, 191),
    inputTokens: Math.max(0, Math.min(MAX_TOKEN_ESTIMATE, Math.floor(Number(entry?.inputTokens) || 0))),
    outputTokens: Math.max(0, Math.min(MAX_TOKEN_ESTIMATE, Math.floor(Number(entry?.outputTokens) || 0))),
    thinkingTokens: Math.max(0, Math.floor(Number(entry?.thinkingTokens) || 0)),
    estimated: Boolean(entry?.estimated),
    source: entry?.source ? String(entry.source).slice(0, 32) : null
  }));
}

// Totals per model plus the prices used, so a settlement can be audited later
// without the meter that produced it.
function usageSnapshot(entries, costFor, extras) {
  const prices = {};
  for (const entry of entries) {
    if (prices[entry.model]) continue;
    const cost = costFor(entry.model);
    prices[entry.model] = {
      inputUsdPerMillion: cost.inputUsdPerMillion,
      outputUsdPerMillion: cost.outputUsdPerMillion,
      priced: cost.priced !== false
    };
  }
  return JSON.stringify({
    version: 1,
    calls: entries.length,
    estimatedCalls: entries.filter((entry) => entry.estimated).length,
    inputTokens: entries.reduce((sum, entry) => sum + entry.inputTokens, 0),
    outputTokens: entries.reduce((sum, entry) => sum + entry.outputTokens, 0),
    entries: entries.slice(0, MAX_USAGE_ENTRIES),
    prices,
    ...extras
  });
}

const ACTOR_TYPES = new Set(['user', 'admin', 'system', 'gateway']);
const RESERVATION_STATUSES = new Set(['reserved', 'captured', 'released']);

const decimal = (value, field, options = {}) =>
  parseFixed(value, {
    scale: NOA_SCALE,
    fieldName: field,
    maxIntegerDigits: 18,
    ...options
  });

function booleanFromDb(value) {
  return value === true || value === 1 || value === '1';
}

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: NOA_FREE_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

// YYYY-MM-DD of the current day in the free-allowance timezone.
function freeUsageDate(now = new Date()) {
  return dayFormatter.format(now);
}

// ISO instant of the next midnight in the free-allowance timezone (UTC+03:30).
function nextFreeResetAt(now = new Date()) {
  const [year, month, day] = freeUsageDate(now).split('-').map(Number);
  const tehranOffsetMs = (3 * 60 + 30) * 60 * 1000;
  return new Date(Date.UTC(year, month - 1, day + 1) - tehranOffsetMs).toISOString();
}

const isFreeEligible = (actionKey) => NOA_FREE_ELIGIBLE_ACTIONS.includes(actionKey);

// A missing or deactivated setting means "no free allowance" (fail closed).
const settingUnits = (row) => (
  row && booleanFromDb(row.is_active)
    ? decimal(String(row.decimal_value), 'dailyFreeSetting').units
    : 0n
);

function normalizeActionKey(value) {
  const actionKey = requireText(value, 'actionKey', 64);
  if (!NOA_ACTION_KEYS.includes(actionKey)) {
    throw noaError('NOA_UNKNOWN_ACTION', 'عملیات Noa پشتیبانی نمی‌شود.', 400, {
      actionKey
    });
  }
  return actionKey;
}

function normalizeActor(value, fallback = 'system') {
  const actorType = value === undefined ? fallback : String(value).trim().toLowerCase();
  if (!ACTOR_TYPES.has(actorType)) {
    throw noaError('NOA_INVALID_ACTOR', 'نوع عامل تراکنش معتبر نیست.', 400);
  }
  return actorType;
}

function normalizeQuantity(actionKey, value) {
  const quantity = decimal(value ?? '1', 'quantity', { allowZero: false });
  const one = decimal('1', 'quantity');

  if (
    (actionKey === NOA_ACTIONS.TEXT_CHAT || actionKey === NOA_ACTIONS.IMAGE_GENERATION || actionKey === NOA_ACTIONS.IMAGE_TO_IMAGE) &&
    quantity.units !== one.units
  ) {
    throw noaError(
      'NOA_INVALID_QUANTITY',
      'هزینهٔ پیام و تصویر فقط برای یک عملیات کامل محاسبه می‌شود.',
      400,
      { actionKey }
    );
  }

  if (
    actionKey === NOA_ACTIONS.VIDEO_GENERATION &&
    quantity.units % (10n ** BigInt(NOA_SCALE)) !== 0n
  ) {
    throw noaError(
      'NOA_INVALID_VIDEO_DURATION',
      'مدت ویدئو باید تعداد صحیحی از ثانیه‌ها باشد.',
      400
    );
  }
  if (
    actionKey === NOA_ACTIONS.IMAGE_UNDERSTANDING &&
    quantity.units % (10n ** BigInt(NOA_SCALE)) !== 0n
  ) {
    throw noaError(
      'NOA_INVALID_IMAGE_COUNT',
      'تعداد تصاویر برای تحلیل باید عدد صحیح باشد.',
      400
    );
  }
  return quantity;
}

function normalizeExpiry(value) {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw noaError('NOA_INVALID_EXPIRY', 'زمان انقضای رزرو معتبر نیست.', 400);
  }
  return date;
}

function walletDto(row) {
  const available = decimal(String(row.available_balance), 'availableBalance', {
    allowNegative: true
  });
  const reserved = decimal(String(row.reserved_balance), 'reservedBalance', {
    allowNegative: false
  });
  const total = addFixed(available, reserved);
  return {
    walletId: String(row.wallet_id),
    userId: String(row.user_id),
    currency: NOA_CURRENCY,
    balanceNoa: available.value,
    availableNoa: available.value,
    availableBalanceNoa: available.value,
    reservedNoa: reserved.value,
    reservedBalanceNoa: reserved.value,
    totalNoa: total.value,
    version: Number(row.version || 0),
    updatedAt: row.updated_at || null
  };
}

function pricingDto(row) {
  return {
    actionKey: String(row.action_key),
    unit: String(row.unit),
    unitPriceNoa: decimal(String(row.unit_price), 'unitPriceNoa', {
      allowZero: false
    }).value,
    isActive: booleanFromDb(row.is_active),
    version: Number(row.version),
    updatedByAdminId: row.updated_by_admin_id || null,
    updatedAt: row.updated_at || null
  };
}

function bankTransferAccountDto(row) {
  if (!row) return null;
  return {
    cardNumber: String(row.card_number),
    cardHolderName: String(row.card_holder_name),
    version: Number(row.version),
    updatedByAdminId: row.updated_by_admin_id || null,
    updatedAt: row.updated_at || null
  };
}

function normalizeCardNumber(value) {
  const normalized = String(value ?? '')
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[\s\-٬,]/g, '');
  if (!/^\d{16}$/.test(normalized)) {
    throw noaError('NOA_INVALID_BANK_CARD_NUMBER', 'شماره کارت باید دقیقاً ۱۶ رقم باشد.', 400);
  }
  return normalized;
}

function reservationDto(row, extras = {}) {
  // `amount` is the wallet-charged part; `free_amount` was covered by the
  // daily free allowance. Together they equal quantity * unit price.
  const wallet = decimal(String(row.amount), 'amountNoa', { allowZero: true });
  const free = decimal(String(row.free_amount ?? '0'), 'freeNoa', { allowZero: true });
  const optional = (value, field) => (value === null || value === undefined
    ? null
    : decimal(String(value), field, { allowZero: true }).value);
  return {
    reservationId: String(row.reservation_id),
    userId: String(row.user_id),
    actionKey: String(row.action_key),
    unit: String(row.unit),
    quantity: decimal(String(row.quantity), 'quantity', { allowZero: false }).value,
    unitPriceNoa: decimal(String(row.unit_price_snapshot), 'unitPriceNoa', {
      allowZero: false
    }).value,
    pricingVersion: Number(row.pricing_version),
    amountNoa: wallet.value,
    freeNoa: free.value,
    totalNoa: addFixed(wallet, free).value,
    status: RESERVATION_STATUSES.has(row.status) ? row.status : String(row.status),
    referenceType: String(row.reference_type),
    referenceId: String(row.reference_id),
    expiresAt: row.expires_at || null,
    capturedAt: row.captured_at || null,
    releasedAt: row.released_at || null,
    releaseReason: row.release_reason || null,
    pricingMode: row.pricing_mode ? String(row.pricing_mode) : 'unit',
    ceilingNoa: optional(row.ceiling_amount, 'ceilingNoa'),
    settledTotalNoa: optional(row.settled_total, 'settledTotalNoa'),
    settledAmountNoa: optional(row.settled_amount, 'settledAmountNoa'),
    settledFreeNoa: optional(row.settled_free_amount, 'settledFreeNoa'),
    uncollectedNoa: optional(row.uncollected_amount, 'uncollectedNoa'),
    shadowTokenNoa: optional(row.shadow_token_amount, 'shadowTokenNoa'),
    ...extras
  };
}

function parseExpectedVersion(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw noaError('NOA_INVALID_VERSION', 'نسخهٔ تنظیم معتبر نیست.', 400);
  }
  return parsed;
}

function createNoaBillingService({ repository, tokenPricing = null }) {
  if (!repository || typeof repository.inTransaction !== 'function') {
    throw new TypeError('Noa billing service requires a Noa repository');
  }

  // Token pricing is optional and fails safe: without an accepted USD rate or a
  // readable policy, chat is charged its fixed unit price.
  async function readTokenRates(actionKey, tokenEstimate, connection) {
    if (actionKey !== NOA_ACTIONS.TEXT_CHAT || !tokenEstimate) return null;
    if (!tokenPricing || typeof tokenPricing.getTokenRates !== 'function') return null;
    try {
      return await tokenPricing.getTokenRates({ connection });
    } catch (_error) {
      return null;
    }
  }

  // True when a turn can be priced by its tokens right now: an accepted USD rate
  // and a priced fallback model exist.
  async function canPriceByTokens(options = {}) {
    return Boolean(await readTokenRates(NOA_ACTIONS.TEXT_CHAT, true, options.connection));
  }

  async function readCostResolver(connection) {
    if (!tokenPricing || typeof tokenPricing.getCostResolver !== 'function') {
      throw noaError('NOA_TOKEN_PRICING_UNAVAILABLE', 'هزینهٔ مدل‌ها برای تسویه در دسترس نیست.', 503);
    }
    return tokenPricing.getCostResolver({ connection });
  }

  async function readActivePricing(actionKey, options = {}) {
    const row = await repository.getPricing(actionKey, options);
    if (!row || !booleanFromDb(row.is_active)) {
      throw noaError(
        'NOA_PRICING_UNAVAILABLE',
        'قیمت این عملیات در پایگاه داده فعال نیست.',
        503,
        { actionKey }
      );
    }
    return row;
  }

  // Locks the user's wallet row. The row is read with FOR UPDATE first and only
  // created when it is missing: running INSERT IGNORE first takes a shared lock
  // on the existing row, and several simultaneous requests from one user then
  // deadlock when each upgrades that shared lock to an exclusive one.
  async function lockUserWallet(userId, connection) {
    const lock = { connection, forUpdate: true };
    let wallet = await repository.getWalletByUser(userId, lock);
    if (!wallet) {
      await repository.ensureWallet(userId, connection);
      wallet = await repository.getWalletByUser(userId, lock);
    }
    if (!wallet) throw noaError('NOA_WALLET_UNAVAILABLE', 'کیف پول پیدا نشد.', 500);
    return wallet;
  }

  async function readFreeLimits(connection) {
    const [dailyRow, capRow] = await Promise.all([
      repository.getSetting(NOA_SETTING_KEYS.DAILY_FREE_NOA, { connection }),
      repository.getSetting(NOA_SETTING_KEYS.DAILY_FREE_GLOBAL_CAP_NOA, { connection })
    ]);
    return { dailyRow, capRow, dailyUnits: settingUnits(dailyRow), capUnits: settingUnits(capRow) };
  }

  // Decides how much of `totalUnits` the user's daily free allowance covers.
  // Must run inside the reserve transaction after the wallet row is locked.
  // It only locks and reads; the caller writes usage once funds are confirmed.
  async function planDailyFree({ connection, userId, actionKey, totalUnits }) {
    const none = { units: 0n, date: null };
    if (!isFreeEligible(actionKey)) return none;
    const { dailyUnits, capUnits } = await readFreeLimits(connection);
    if (dailyUnits <= 0n || capUnits <= 0n) return none;

    const date = freeUsageDate();
    const userUsed = decimal(await repository.lockDailyFreeUsed(userId, date, connection), 'userUsed').units;
    const globalUsed = decimal(await repository.lockDailyFreeGlobalUsed(date, connection), 'globalUsed').units;
    const userRemaining = dailyUnits > userUsed ? dailyUnits - userUsed : 0n;
    const globalRemaining = capUnits > globalUsed ? capUnits - globalUsed : 0n;
    let units = totalUnits;
    if (userRemaining < units) units = userRemaining;
    if (globalRemaining < units) units = globalRemaining;
    return { units, date };
  }

  async function quote(input, options = {}) {
    const actionKey = normalizeActionKey(input?.actionKey);
    const quantity = normalizeQuantity(actionKey, input?.quantity);
    const row = await readActivePricing(actionKey, {
      connection: options.connection,
      forUpdate: Boolean(options.connection)
    });
    const price = decimal(String(row.unit_price), 'unitPriceNoa', { allowZero: false });
    const amount = multiplyFixed(price, quantity, NOA_SCALE);
    if (amount.units <= 0n) {
      throw noaError('NOA_INVALID_PRICE', 'قیمت محاسبه‌شده معتبر نیست.', 503);
    }
    return {
      actionKey,
      unit: String(row.unit),
      quantity: quantity.value,
      unitPriceNoa: price.value,
      amountNoa: amount.value,
      pricingVersion: Number(row.version)
    };
  }

  async function reserve(input, options = {}) {
    const userId = requireText(input?.userId, 'userId');
    const actionKey = normalizeActionKey(input?.actionKey);
    const quantity = normalizeQuantity(actionKey, input?.quantity);
    const idempotencyHash = hashIdempotencyKey(input?.idempotencyKey);
    const payloadHash = digestValue(input?.payloadHash, 'payloadHash');
    const referenceType = requireText(input?.referenceType, 'referenceType', 64);
    const referenceId = requireText(input?.referenceId, 'referenceId');
    const expiresAt = normalizeExpiry(input?.expiresAt);
    const actorType = normalizeActor(input?.actorType, 'user');
    const actorId = input?.actorId
      ? requireText(String(input.actorId), 'actorId')
      : (actorType === 'user' ? userId : null);
    const baseMetadata = normalizeMetadata(input?.metadata);
    const tokenEstimate = actionKey === NOA_ACTIONS.TEXT_CHAT
      ? normalizeTokenEstimate(input?.tokenEstimate)
      : null;
    // A web search turn is always priced by the tokens it uses, whatever mode
    // chat is in, and is paid from the wallet only (never the daily allowance).
    const forceTokenPricing = input?.forceTokenPricing === true;
    const walletOnly = input?.walletOnly === true;

    return repository.inTransaction(options.connection, async (connection) => {
      const wallet = await lockUserWallet(userId, connection);

      const existing = await repository.findReservationByIdempotency(
        wallet.wallet_id,
        idempotencyHash,
        connection
      );
      if (existing) {
        const sameRequest =
          safeEqual(existing.payload_hash, payloadHash) &&
          String(existing.action_key) === actionKey &&
          decimal(String(existing.quantity), 'quantity').units === quantity.units &&
          String(existing.reference_type) === referenceType &&
          String(existing.reference_id) === referenceId;
        if (!sameRequest) {
          throw noaError(
            'NOA_IDEMPOTENCY_CONFLICT',
            'کلید تکرار با درخواست دیگری استفاده شده است.',
            409
          );
        }
        return reservationDto(existing, { replayed: true, changed: false });
      }

      const pricing = await readActivePricing(actionKey, {
        connection,
        forUpdate: true
      });
      const fixedUnitPrice = decimal(String(pricing.unit_price), 'unitPriceNoa', {
        allowZero: false
      });
      const rates = await readTokenRates(actionKey, tokenEstimate, connection);
      if (forceTokenPricing && !rates) {
        throw noaError(
          'NOA_TOKEN_PRICING_UNAVAILABLE',
          'قیمت‌گذاری بر اساس توکن الان در دسترس نیست.',
          503
        );
      }
      const tokenMode = Boolean(rates && (forceTokenPricing || rates.chatPricingMode === 'token'));
      let amount;
      let minimumUnits;
      if (tokenMode) {
        const price = (inputTokens, outputTokens) => decimal(computeTokenNoa({
          entries: [{ model: tokenEstimate.model, inputTokens, outputTokens }],
          costFor: rates.costFor,
          noaPerUsd: rates.noaPerUsd
        }), 'tokenNoa', { allowZero: true });
        amount = price(tokenEstimate.ceilingInputTokens, tokenEstimate.ceilingOutputTokens);
        const minimum = price(tokenEstimate.minimumInputTokens, tokenEstimate.minimumOutputTokens);
        // A reservation must hold something; the smallest reply still costs.
        minimumUnits = minimum.units > 0n ? minimum.units : 1n;
        if (amount.units < minimumUnits) amount = decimal(formatFixed(minimumUnits, NOA_SCALE), 'tokenNoa');
        // A search turn costs far more than a plain reply, and whatever it costs
        // beyond the hold is written off. So it needs the whole ceiling held:
        // a balance that cannot cover it cannot start a search.
        if (forceTokenPricing) minimumUnits = amount.units;
      } else {
        amount = multiplyFixed(fixedUnitPrice, quantity, NOA_SCALE);
        minimumUnits = amount.units;
      }
      const availableBefore = decimal(
        String(wallet.available_balance),
        'availableBalance'
      );
      const reservedBefore = decimal(
        String(wallet.reserved_balance),
        'reservedBalance'
      );

      // Part of the price may be covered by the daily free allowance; only the
      // remainder is held in the wallet.
      const freePlan = walletOnly
        ? { units: 0n, date: null }
        : await planDailyFree({
          connection,
          userId,
          actionKey,
          totalUnits: amount.units
        });
      // A unit price is reserved in full. A token turn needs at least its
      // minimum and holds up to its ceiling, limited by the balance; any cost
      // above what was held is written off at settlement.
      const walletMinimumUnits = minimumUnits > freePlan.units ? minimumUnits - freePlan.units : 0n;
      const spendable = availableBefore.units > 0n ? availableBefore.units : 0n;
      const walletCeilingUnits = amount.units - freePlan.units;
      const walletUnits = tokenMode
        ? (walletCeilingUnits < spendable ? walletCeilingUnits : spendable)
        : walletCeilingUnits;
      const walletAmount = formatFixed(walletUnits, NOA_SCALE);
      const freeAmount = formatFixed(freePlan.units, NOA_SCALE);

      if (availableBefore.units < walletMinimumUnits || walletUnits < walletMinimumUnits) {
        throw noaError(
          'NOA_INSUFFICIENT_FUNDS',
          'موجودی Noa برای انجام این عملیات کافی نیست.',
          402,
          {
            balanceNoa: availableBefore.value,
            requiredNoa: formatFixed(walletMinimumUnits, NOA_SCALE),
            shortfallNoa: formatFixed(walletMinimumUnits - availableBefore.units, NOA_SCALE)
          }
        );
      }
      const heldTotal = formatFixed(walletUnits + freePlan.units, NOA_SCALE);
      const unitPrice = tokenMode ? decimal(heldTotal, 'unitPriceNoa') : fixedUnitPrice;
      // Shadow mode keeps the fixed price but snapshots the rate so settlement
      // can record what the token price would have been.
      const snapshotRates = rates && (tokenMode || rates.chatPricingMode === 'shadow') ? rates : null;

      const reservationId = randomUUID();
      if (walletUnits > 0n) {
        const didReserve = await repository.reserveWallet(
          wallet.wallet_id,
          walletAmount,
          connection
        );
        if (!didReserve) {
          throw noaError(
            'NOA_INSUFFICIENT_FUNDS',
            'موجودی Noa برای انجام این عملیات کافی نیست.',
            402,
            { balanceNoa: availableBefore.value, requiredNoa: walletAmount }
          );
        }
      }
      if (freePlan.units > 0n) {
        await repository.addDailyFreeUsed(userId, freePlan.date, freeAmount, connection);
      }

      await repository.insertReservation({
        reservationId,
        walletId: wallet.wallet_id,
        userId,
        actionKey,
        unit: pricing.unit,
        quantity: quantity.value,
        unitPrice: unitPrice.value,
        pricingVersion: Number(pricing.version),
        amount: walletAmount,
        freeAmount,
        freeUsageDate: freePlan.units > 0n ? freePlan.date : null,
        idempotencyHash,
        payloadHash,
        referenceType,
        referenceId,
        expiresAt,
        pricingMode: tokenMode ? 'token' : 'unit',
        tokenNoaPerUsd: snapshotRates ? snapshotRates.noaPerUsd : null,
        usdRateId: snapshotRates ? snapshotRates.usdRateId : null,
        ceilingAmount: tokenMode ? amount.value : null
      }, connection);

      const availableAfter = formatFixed(
        availableBefore.units - walletUnits,
        NOA_SCALE
      );
      const reservedAfter = formatFixed(
        reservedBefore.units + walletUnits,
        NOA_SCALE
      );
      const metadata = freePlan.units > 0n || tokenMode
        ? normalizeMetadata({
          ...(baseMetadata ? JSON.parse(baseMetadata) : {}),
          ...(freePlan.units > 0n ? { dailyFreeNoa: freeAmount } : {}),
          totalNoa: heldTotal,
          ...(tokenMode ? {
            pricingMode: 'token',
            ceilingNoa: amount.value,
            noaPerUsd: snapshotRates.noaPerUsd,
            usdRateId: snapshotRates.usdRateId,
            model: tokenEstimate.model
          } : {})
        })
        : baseMetadata;
      await repository.insertLog({
        transactionId: randomUUID(),
        walletId: wallet.wallet_id,
        reservationId,
        entryType: 'reserve',
        amount: walletAmount,
        availableDelta: formatFixed(-walletUnits, NOA_SCALE),
        reservedDelta: walletAmount,
        availableBefore: availableBefore.value,
        availableAfter,
        reservedBefore: reservedBefore.value,
        reservedAfter,
        actionKey,
        referenceType,
        referenceId,
        idempotencyHash,
        payloadHash,
        actorType,
        actorId,
        metadata
      }, connection);

      return {
        reservationId,
        userId,
        actionKey,
        unit: String(pricing.unit),
        quantity: quantity.value,
        unitPriceNoa: unitPrice.value,
        pricingVersion: Number(pricing.version),
        amountNoa: walletAmount,
        freeNoa: freeAmount,
        totalNoa: heldTotal,
        status: 'reserved',
        referenceType,
        referenceId,
        expiresAt,
        capturedAt: null,
        releasedAt: null,
        releaseReason: null,
        pricingMode: tokenMode ? 'token' : 'unit',
        ceilingNoa: tokenMode ? amount.value : null,
        settledTotalNoa: null,
        settledAmountNoa: null,
        settledFreeNoa: null,
        uncollectedNoa: null,
        shadowTokenNoa: null,
        replayed: false,
        changed: true
      };
    });
  }

  function normalizeTransitionArgs(reservationOrInput, rawOptions) {
    if (
      reservationOrInput &&
      typeof reservationOrInput === 'object' &&
      !Buffer.isBuffer(reservationOrInput)
    ) {
      return {
        reservationId: requireText(
          reservationOrInput.reservationId,
          'reservationId',
          64
        ),
        options: { ...reservationOrInput, ...rawOptions }
      };
    }
    return {
      reservationId: requireText(reservationOrInput, 'reservationId', 64),
      options: rawOptions || {}
    };
  }

  async function transitionReservation(reservationOrInput, rawOptions, targetStatus) {
    const normalized = normalizeTransitionArgs(reservationOrInput, rawOptions);
    const reservationId = normalized.reservationId;
    const options = normalized.options;
    const actorType = normalizeActor(options.actorType, 'system');
    const actorId = options.actorId
      ? requireText(String(options.actorId), 'actorId')
      : null;
    const metadata = normalizeMetadata(options.metadata);
    const releaseReason = targetStatus === 'released'
      ? requireText(options.reason || 'operation_failed', 'reason', 191)
      : null;

    return repository.inTransaction(options.connection, async (connection) => {
      const locator = await repository.findReservationLocator(reservationId, connection);
      if (!locator) {
        throw noaError('NOA_RESERVATION_NOT_FOUND', 'رزرو Noa پیدا نشد.', 404);
      }

      const wallet = await repository.getWalletById(locator.wallet_id, {
        connection,
        forUpdate: true
      });
      if (!wallet) {
        throw noaError('NOA_WALLET_UNAVAILABLE', 'کیف پول رزرو پیدا نشد.', 500);
      }

      const reservation = await repository.findReservationById(
        reservationId,
        connection,
        true
      );
      if (!reservation) {
        throw noaError('NOA_RESERVATION_NOT_FOUND', 'رزرو Noa پیدا نشد.', 404);
      }
      if (options.userId && String(reservation.user_id) !== String(options.userId)) {
        throw noaError('NOA_RESERVATION_FORBIDDEN', 'دسترسی به این رزرو مجاز نیست.', 403);
      }

      if (reservation.status === targetStatus) {
        return reservationDto(reservation, { replayed: true, changed: false });
      }
      if (reservation.status !== 'reserved') {
        throw noaError(
          'NOA_RESERVATION_FINALIZED',
          `رزرو قبلاً ${reservation.status} شده است.`,
          409,
          { reservationStatus: reservation.status }
        );
      }
      // A token reservation holds a ceiling, not a price; capturing it whole
      // would overcharge. It is finished with settle(), which knows the usage.
      if (targetStatus === 'captured' && String(reservation.pricing_mode || 'unit') === 'token') {
        throw noaError(
          'NOA_TOKEN_RESERVATION_REQUIRES_SETTLE',
          'رزرو توکنی فقط با مصرف واقعی تسویه می‌شود.',
          409
        );
      }

      // Zero when the reservation was fully covered by the daily free allowance.
      const amount = decimal(String(reservation.amount), 'amountNoa', {
        allowZero: true
      });
      const freeAmount = decimal(String(reservation.free_amount ?? '0'), 'freeNoa', {
        allowZero: true
      });
      const availableBefore = decimal(
        String(wallet.available_balance),
        'availableBalance'
      );
      const reservedBefore = decimal(
        String(wallet.reserved_balance),
        'reservedBalance'
      );
      if (reservedBefore.units < amount.units) {
        throw noaError(
          'NOA_LEDGER_INVARIANT_VIOLATION',
          'ماندهٔ رزروشده با دفتر تراکنش سازگار نیست.',
          500
        );
      }

      const walletUpdated = amount.units === 0n
        ? true
        : targetStatus === 'captured'
          ? await repository.captureWallet(wallet.wallet_id, amount.value, connection)
          : await repository.releaseWallet(wallet.wallet_id, amount.value, connection);
      if (!walletUpdated) {
        throw noaError(
          'NOA_LEDGER_INVARIANT_VIOLATION',
          'به‌روزرسانی اتمیک کیف پول انجام نشد.',
          500
        );
      }

      const transitioned = await repository.transitionReservation(
        reservationId,
        'reserved',
        targetStatus,
        releaseReason,
        connection
      );
      if (!transitioned) {
        throw noaError('NOA_RESERVATION_RACE', 'وضعیت رزرو همزمان تغییر کرده است.', 409);
      }

      // A failed or expired operation gives its free allowance back to the day
      // it was taken from. Captured operations keep it spent.
      if (targetStatus === 'released' && freeAmount.units > 0n && reservation.free_usage_date) {
        await repository.refundDailyFreeUsed(
          String(reservation.user_id),
          String(reservation.free_usage_date),
          freeAmount.value,
          connection
        );
      }

      const availableAfterUnits = targetStatus === 'released'
        ? availableBefore.units + amount.units
        : availableBefore.units;
      const reservedAfterUnits = reservedBefore.units - amount.units;
      await repository.insertLog({
        transactionId: randomUUID(),
        walletId: wallet.wallet_id,
        reservationId,
        entryType: targetStatus === 'captured' ? 'capture' : 'release',
        amount: amount.value,
        availableDelta: targetStatus === 'released' ? amount.value : formatFixed(0n, NOA_SCALE),
        reservedDelta: formatFixed(-amount.units, NOA_SCALE),
        availableBefore: availableBefore.value,
        availableAfter: formatFixed(availableAfterUnits, NOA_SCALE),
        reservedBefore: reservedBefore.value,
        reservedAfter: formatFixed(reservedAfterUnits, NOA_SCALE),
        actionKey: reservation.action_key,
        referenceType: reservation.reference_type,
        referenceId: reservation.reference_id,
        idempotencyHash: reservation.idempotency_key_hash,
        payloadHash: reservation.payload_hash,
        actorType,
        actorId,
        metadata
      }, connection);

      return reservationDto({
        ...reservation,
        status: targetStatus,
        captured_at: targetStatus === 'captured' ? new Date() : null,
        released_at: targetStatus === 'released' ? new Date() : null,
        release_reason: releaseReason
      }, { replayed: false, changed: true });
    });
  }

  const capture = (reservationOrInput, options = {}) =>
    transitionReservation(reservationOrInput, options, 'captured');

  const release = (reservationOrInput, options = {}) =>
    transitionReservation(reservationOrInput, options, 'released');

  // Finishes a successful operation from the provider usage it consumed.
  //
  // Token reservations are charged their actual cost (capped at what was held)
  // and the unused part goes back to the wallet and the daily free allowance.
  // Unit reservations are captured at their fixed price; in shadow mode their
  // token price is recorded alongside for comparison.
  async function settle(reservationOrInput, rawOptions = {}) {
    const normalized = normalizeTransitionArgs(reservationOrInput, rawOptions);
    const reservationId = normalized.reservationId;
    const options = normalized.options;
    const usage = normalizeUsageEntries(options.usage);
    const actorType = normalizeActor(options.actorType, 'system');
    const actorId = options.actorId ? requireText(String(options.actorId), 'actorId') : null;
    const baseMetadata = options.metadata && typeof options.metadata === 'object' ? options.metadata : {};

    return repository.inTransaction(options.connection, async (connection) => {
      const locator = await repository.findReservationLocator(reservationId, connection);
      if (!locator) throw noaError('NOA_RESERVATION_NOT_FOUND', 'رزرو Noa پیدا نشد.', 404);
      const wallet = await repository.getWalletById(locator.wallet_id, { connection, forUpdate: true });
      if (!wallet) throw noaError('NOA_WALLET_UNAVAILABLE', 'کیف پول رزرو پیدا نشد.', 500);
      const reservation = await repository.findReservationById(reservationId, connection, true);
      if (!reservation) throw noaError('NOA_RESERVATION_NOT_FOUND', 'رزرو Noa پیدا نشد.', 404);
      if (options.userId && String(reservation.user_id) !== String(options.userId)) {
        throw noaError('NOA_RESERVATION_FORBIDDEN', 'دسترسی به این رزرو مجاز نیست.', 403);
      }
      if (reservation.status === 'captured') {
        return reservationDto(reservation, { replayed: true, changed: false });
      }
      if (reservation.status !== 'reserved') {
        throw noaError('NOA_RESERVATION_FINALIZED', `رزرو قبلاً ${reservation.status} شده است.`, 409, {
          reservationStatus: reservation.status
        });
      }

      if (String(reservation.pricing_mode || 'unit') !== 'token') {
        if (reservation.token_noa_per_usd !== null && reservation.token_noa_per_usd !== undefined && usage.length) {
          try {
            const costFor = await readCostResolver(connection);
            const shadow = computeTokenNoa({ entries: usage, costFor, noaPerUsd: String(reservation.token_noa_per_usd) });
            await repository.setShadowTokenAmount(reservationId, shadow, usageSnapshot(usage, costFor, {
              noaPerUsd: String(reservation.token_noa_per_usd),
              tokenNoa: shadow,
              mode: 'shadow'
            }), connection);
          } catch (_error) {
            // A shadow figure is advisory; it must never block the real charge.
          }
        }
        return transitionReservation(reservationId, {
          ...options,
          connection,
          actorType,
          actorId,
          metadata: baseMetadata
        }, 'captured');
      }

      const costFor = await readCostResolver(connection);
      const noaPerUsd = String(reservation.token_noa_per_usd);
      const finalCost = decimal(computeTokenNoa({ entries: usage, costFor, noaPerUsd }), 'tokenNoa');
      const heldWallet = decimal(String(reservation.amount), 'amountNoa', { allowZero: true });
      const heldFree = decimal(String(reservation.free_amount ?? '0'), 'freeNoa', { allowZero: true });
      const heldTotalUnits = heldWallet.units + heldFree.units;
      if (finalCost.units === 0n) {
        // Nothing billable was produced (for example every call failed before
        // generating); the turn costs nothing.
        return transitionReservation(reservationId, {
          ...options,
          connection,
          actorType,
          actorId,
          reason: 'no_billable_usage',
          metadata: baseMetadata
        }, 'released');
      }
      const chargedUnits = finalCost.units < heldTotalUnits ? finalCost.units : heldTotalUnits;
      const uncollectedUnits = finalCost.units - chargedUnits;
      const freeUsedUnits = heldFree.units < chargedUnits ? heldFree.units : chargedUnits;
      const walletUsedUnits = chargedUnits - freeUsedUnits;
      const walletRefundUnits = heldWallet.units - walletUsedUnits;
      const freeRefundUnits = heldFree.units - freeUsedUnits;

      const availableBefore = decimal(String(wallet.available_balance), 'availableBalance', { allowNegative: true });
      const reservedBefore = decimal(String(wallet.reserved_balance), 'reservedBalance');
      if (reservedBefore.units < heldWallet.units) {
        throw noaError('NOA_LEDGER_INVARIANT_VIOLATION', 'ماندهٔ رزروشده با دفتر تراکنش سازگار نیست.', 500);
      }
      if (heldWallet.units > 0n) {
        const updated = await repository.settleWallet(
          wallet.wallet_id,
          heldWallet.value,
          formatFixed(walletRefundUnits, NOA_SCALE),
          connection
        );
        if (!updated) throw noaError('NOA_LEDGER_INVARIANT_VIOLATION', 'به‌روزرسانی اتمیک کیف پول انجام نشد.', 500);
      }

      const settledTotal = formatFixed(chargedUnits, NOA_SCALE);
      const settledAmount = formatFixed(walletUsedUnits, NOA_SCALE);
      const settledFree = formatFixed(freeUsedUnits, NOA_SCALE);
      const uncollected = formatFixed(uncollectedUnits, NOA_SCALE);
      const snapshot = usageSnapshot(usage, costFor, {
        noaPerUsd,
        tokenNoa: finalCost.value,
        chargedNoa: settledTotal,
        uncollectedNoa: uncollected,
        mode: 'token'
      });
      const settled = await repository.settleReservation(reservationId, {
        settledTotal,
        settledAmount,
        settledFreeAmount: settledFree,
        uncollectedAmount: uncollected,
        usageSnapshot: snapshot
      }, connection);
      if (!settled) throw noaError('NOA_RESERVATION_RACE', 'وضعیت رزرو همزمان تغییر کرده است.', 409);
      if (freeRefundUnits > 0n && reservation.free_usage_date) {
        await repository.refundDailyFreeUsed(
          String(reservation.user_id),
          String(reservation.free_usage_date),
          formatFixed(freeRefundUnits, NOA_SCALE),
          connection
        );
      }

      const logMetadata = normalizeMetadata({
        ...baseMetadata,
        pricingMode: 'token',
        tokenNoa: finalCost.value,
        chargedNoa: settledTotal,
        walletNoa: settledAmount,
        dailyFreeNoa: settledFree,
        uncollectedNoa: uncollected,
        calls: usage.length,
        estimatedCalls: usage.filter((entry) => entry.estimated).length
      });
      // Capture then release keeps each ledger entry a plain reserved→spent or
      // reserved→available move, so balance chains and audits stay unchanged.
      const reservedAfterCapture = reservedBefore.units - walletUsedUnits;
      await repository.insertLog({
        transactionId: randomUUID(),
        walletId: wallet.wallet_id,
        reservationId,
        entryType: 'capture',
        amount: settledAmount,
        availableDelta: formatFixed(0n, NOA_SCALE),
        reservedDelta: formatFixed(-walletUsedUnits, NOA_SCALE),
        availableBefore: availableBefore.value,
        availableAfter: availableBefore.value,
        reservedBefore: reservedBefore.value,
        reservedAfter: formatFixed(reservedAfterCapture, NOA_SCALE),
        actionKey: reservation.action_key,
        referenceType: reservation.reference_type,
        referenceId: reservation.reference_id,
        idempotencyHash: reservation.idempotency_key_hash,
        payloadHash: reservation.payload_hash,
        actorType,
        actorId,
        metadata: logMetadata
      }, connection);
      if (walletRefundUnits > 0n) {
        await repository.insertLog({
          transactionId: randomUUID(),
          walletId: wallet.wallet_id,
          reservationId,
          entryType: 'release',
          amount: formatFixed(walletRefundUnits, NOA_SCALE),
          availableDelta: formatFixed(walletRefundUnits, NOA_SCALE),
          reservedDelta: formatFixed(-walletRefundUnits, NOA_SCALE),
          availableBefore: availableBefore.value,
          availableAfter: formatFixed(availableBefore.units + walletRefundUnits, NOA_SCALE),
          reservedBefore: formatFixed(reservedAfterCapture, NOA_SCALE),
          reservedAfter: formatFixed(reservedAfterCapture - walletRefundUnits, NOA_SCALE),
          actionKey: reservation.action_key,
          referenceType: reservation.reference_type,
          referenceId: reservation.reference_id,
          idempotencyHash: reservation.idempotency_key_hash,
          payloadHash: reservation.payload_hash,
          actorType,
          actorId,
          metadata: normalizeMetadata({ ...baseMetadata, reason: 'unused_token_reservation' })
        }, connection);
      }

      return reservationDto({
        ...reservation,
        status: 'captured',
        captured_at: new Date(),
        settled_total: settledTotal,
        settled_amount: settledAmount,
        settled_free_amount: settledFree,
        uncollected_amount: uncollected,
        usage_snapshot: snapshot
      }, { replayed: false, changed: true });
    });
  }

  // Shadow mode: a unit reservation is captured as soon as output starts, so
  // the full turn's usage is only known later. This records, outside the
  // ledger, what the token price would have been. It never changes a balance.
  async function recordShadowUsage(reservationIdInput, options = {}) {
    const reservationId = requireText(reservationIdInput, 'reservationId', 64);
    const usage = normalizeUsageEntries(options.usage);
    if (!usage.length) return null;
    return repository.inTransaction(options.connection, async (connection) => {
      const reservation = await repository.findReservationById(reservationId, connection, true);
      if (!reservation || String(reservation.pricing_mode || 'unit') !== 'unit') return null;
      if (reservation.token_noa_per_usd === null || reservation.token_noa_per_usd === undefined) return null;
      const costFor = await readCostResolver(connection);
      const noaPerUsd = String(reservation.token_noa_per_usd);
      const shadow = computeTokenNoa({ entries: usage, costFor, noaPerUsd });
      await repository.setShadowTokenAmount(reservationId, shadow, usageSnapshot(usage, costFor, {
        noaPerUsd,
        tokenNoa: shadow,
        mode: 'shadow'
      }), connection);
      return shadow;
    });
  }

  async function getBalance(userIdInput, options = {}) {
    const userId = requireText(
      typeof userIdInput === 'object' ? userIdInput?.userId : userIdInput,
      'userId'
    );
    const connection = options.connection || (
      typeof userIdInput === 'object' ? userIdInput.connection : null
    );
    return repository.inTransaction(connection, async (transaction) => {
      await repository.ensureWallet(userId, transaction);
      const wallet = await repository.getWalletByUser(userId, {
        connection: transaction,
        forUpdate: false
      });
      if (!wallet) throw noaError('NOA_WALLET_UNAVAILABLE', 'کیف پول پیدا نشد.', 500);
      return walletDto(wallet);
    });
  }

  async function getConfig(options = {}) {
    const [rows, rateRow, bankTransferAccount] = await Promise.all([
      repository.listPricing({ connection: options.connection }),
      repository.getSetting(NOA_SETTING_KEYS.TOMAN_PER_NOA, {
        connection: options.connection
      }),
      repository.getBankTransferAccount({ connection: options.connection })
    ]);
    const pricingConfigs = rows.map(pricingDto);
    if (
      !rateRow ||
      !booleanFromDb(rateRow.is_active) ||
      String(rateRow.fiat_currency).toUpperCase() !== NOA_FIAT_CURRENCY
    ) {
      throw noaError(
        'NOA_EXCHANGE_RATE_UNAVAILABLE',
        'نرخ تبدیل تومان به Noa در پایگاه داده فعال نیست.',
        503
      );
    }
    const tomanPerNoa = decimal(String(rateRow.decimal_value), 'tomanPerNoa', {
      allowZero: false
    }).value;
    const prices = Object.fromEntries(
      pricingConfigs.map((item) => [item.actionKey, item.unitPriceNoa])
    );
    return {
      currency: NOA_CURRENCY,
      fiatCurrency: NOA_FIAT_CURRENCY,
      tomanPerNoa,
      exchangeRate: {
        settingKey: NOA_SETTING_KEYS.TOMAN_PER_NOA,
        tomanPerNoa,
        fiatCurrency: NOA_FIAT_CURRENCY,
        version: Number(rateRow.version),
        updatedByAdminId: rateRow.updated_by_admin_id || null,
        updatedAt: rateRow.updated_at || null
      },
      pricingConfigs,
      prices,
      topUpMethods: {
        manualBankTransfer: {
          enabled: Boolean(bankTransferAccount),
          bankTransferAccount: bankTransferAccountDto(bankTransferAccount)
        },
        paymentGateway: { enabled: PAYMENT_GATEWAY_ENABLED }
      },
      bankTransferAccount: bankTransferAccountDto(bankTransferAccount),
      paymentGatewayEnabled: PAYMENT_GATEWAY_ENABLED
    };
  }

  async function updatePricing(input) {
    const actionKey = normalizeActionKey(input?.actionKey);
    const unitPrice = decimal(input?.unitPriceNoa, 'unitPriceNoa', {
      allowZero: false
    });
    const adminId = requireText(input?.adminId, 'adminId');
    const expectedVersion = parseExpectedVersion(input?.expectedVersion);
    return repository.inTransaction(input?.connection, async (connection) => {
      const current = await repository.getPricing(actionKey, {
        connection,
        forUpdate: true
      });
      if (!current) {
        throw noaError('NOA_PRICING_NOT_FOUND', 'تنظیم قیمت پیدا نشد.', 404);
      }
      if (expectedVersion !== null && Number(current.version) !== expectedVersion) {
        throw noaError(
          'NOA_VERSION_CONFLICT',
          'قیمت توسط مدیر دیگری تغییر کرده است؛ صفحه را تازه کنید.',
          409,
          { currentVersion: Number(current.version) }
        );
      }
      const isActive = input.isActive === undefined
        ? booleanFromDb(current.is_active)
        : Boolean(input.isActive);
      const updated = await repository.updatePricing({
        actionKey,
        unitPrice: unitPrice.value,
        adminId,
        currentVersion: Number(current.version),
        isActive
      }, connection);
      if (!updated) throw noaError('NOA_VERSION_CONFLICT', 'قیمت همزمان تغییر کرده است.', 409);
      return pricingDto({
        ...current,
        unit_price: unitPrice.value,
        is_active: isActive ? 1 : 0,
        version: Number(current.version) + 1,
        updated_by_admin_id: adminId,
        updated_at: new Date()
      });
    });
  }

  async function updateTomanRate(input) {
    const rate = decimal(input?.tomanPerNoa, 'tomanPerNoa', { allowZero: false });
    const adminId = requireText(input?.adminId, 'adminId');
    const expectedVersion = parseExpectedVersion(input?.expectedVersion);
    return repository.inTransaction(input?.connection, async (connection) => {
      const current = await repository.getSetting(NOA_SETTING_KEYS.TOMAN_PER_NOA, {
        connection,
        forUpdate: true
      });
      if (!current || !booleanFromDb(current.is_active)) {
        throw noaError('NOA_EXCHANGE_RATE_UNAVAILABLE', 'نرخ تبدیل فعال پیدا نشد.', 503);
      }
      if (expectedVersion !== null && Number(current.version) !== expectedVersion) {
        throw noaError(
          'NOA_VERSION_CONFLICT',
          'نرخ تبدیل توسط مدیر دیگری تغییر کرده است؛ صفحه را تازه کنید.',
          409,
          { currentVersion: Number(current.version) }
        );
      }
      const updated = await repository.updateSetting({
        settingKey: NOA_SETTING_KEYS.TOMAN_PER_NOA,
        decimalValue: rate.value,
        adminId,
        currentVersion: Number(current.version)
      }, connection);
      if (!updated) throw noaError('NOA_VERSION_CONFLICT', 'نرخ تبدیل همزمان تغییر کرده است.', 409);
      return {
        settingKey: NOA_SETTING_KEYS.TOMAN_PER_NOA,
        tomanPerNoa: rate.value,
        fiatCurrency: NOA_FIAT_CURRENCY,
        version: Number(current.version) + 1,
        updatedByAdminId: adminId,
        updatedAt: new Date()
      };
    });
  }

  async function updateBankTransferAccount(input) {
    const cardNumber = normalizeCardNumber(input?.cardNumber);
    const cardHolderName = requireText(input?.cardHolderName, 'cardHolderName', 191);
    const adminId = requireText(input?.adminId, 'adminId');
    const expectedVersion = parseExpectedVersion(input?.expectedVersion);

    return repository.inTransaction(input?.connection, async (connection) => {
      const current = await repository.getBankTransferAccount({ connection, forUpdate: true });
      if (!current) {
        if (expectedVersion !== null) {
          throw noaError('NOA_VERSION_CONFLICT', 'حساب واریز توسط مدیر دیگری ثبت شده است؛ صفحه را تازه کنید.', 409);
        }
        const created = await repository.createBankTransferAccount({ cardNumber, cardHolderName, adminId }, connection);
        if (!created) throw noaError('NOA_VERSION_CONFLICT', 'حساب واریز همزمان ثبت شده است.', 409);
        return bankTransferAccountDto({
          card_number: cardNumber,
          card_holder_name: cardHolderName,
          version: 1,
          updated_by_admin_id: adminId,
          updated_at: new Date()
        });
      }
      if (expectedVersion !== null && Number(current.version) !== expectedVersion) {
        throw noaError('NOA_VERSION_CONFLICT', 'حساب واریز توسط مدیر دیگری تغییر کرده است؛ صفحه را تازه کنید.', 409, {
          currentVersion: Number(current.version)
        });
      }
      const updated = await repository.updateBankTransferAccount({
        cardNumber,
        cardHolderName,
        adminId,
        currentVersion: Number(current.version)
      }, connection);
      if (!updated) throw noaError('NOA_VERSION_CONFLICT', 'حساب واریز همزمان تغییر کرده است.', 409);
      return bankTransferAccountDto({
        ...current,
        card_number: cardNumber,
        card_holder_name: cardHolderName,
        version: Number(current.version) + 1,
        updated_by_admin_id: adminId,
        updated_at: new Date()
      });
    });
  }

  async function credit(input, options = {}) {
    const userId = requireText(input?.userId, 'userId');
    const amount = decimal(input?.amountNoa, 'amountNoa', { allowZero: false });
    const entryType = requireText(input?.entryType || 'credit', 'entryType', 32);
    const referenceType = requireText(input?.referenceType, 'referenceType', 64);
    const referenceId = requireText(input?.referenceId, 'referenceId');
    const idempotencyHash = hashIdempotencyKey(input?.idempotencyKey);
    const payloadHash = digestValue(input?.payloadHash, 'payloadHash');
    const actorType = normalizeActor(input?.actorType, 'system');
    const actorId = input?.actorId
      ? requireText(String(input.actorId), 'actorId')
      : null;
    const metadata = normalizeMetadata(input?.metadata);

    return repository.inTransaction(options.connection || input?.connection, async (connection) => {
      const wallet = await lockUserWallet(userId, connection);
      const existing = await repository.findLogByIdempotency(
        wallet.wallet_id,
        idempotencyHash,
        entryType,
        connection
      );
      if (existing) {
        if (
          !safeEqual(existing.payload_hash, payloadHash) ||
          String(existing.reference_type) !== referenceType ||
          String(existing.reference_id) !== referenceId ||
          decimal(String(existing.amount), 'amountNoa').units !== amount.units
        ) {
          throw noaError(
            'NOA_IDEMPOTENCY_CONFLICT',
            'کلید تکرار با واریز دیگری استفاده شده است.',
            409
          );
        }
        return {
          transactionId: String(existing.transaction_id),
          amountNoa: amount.value,
          replayed: true,
          changed: false,
          wallet: walletDto(wallet)
        };
      }

      const availableBefore = decimal(
        String(wallet.available_balance),
        'availableBalance'
      );
      const reservedBefore = decimal(
        String(wallet.reserved_balance),
        'reservedBalance'
      );
      const didCredit = await repository.creditWallet(
        wallet.wallet_id,
        amount.value,
        connection
      );
      if (!didCredit) {
        throw noaError('NOA_WALLET_UPDATE_FAILED', 'واریز به کیف پول انجام نشد.', 500);
      }
      const transactionId = randomUUID();
      const availableAfter = formatFixed(
        availableBefore.units + amount.units,
        NOA_SCALE
      );
      await repository.insertLog({
        transactionId,
        walletId: wallet.wallet_id,
        reservationId: null,
        entryType,
        amount: amount.value,
        availableDelta: amount.value,
        reservedDelta: formatFixed(0n, NOA_SCALE),
        availableBefore: availableBefore.value,
        availableAfter,
        reservedBefore: reservedBefore.value,
        reservedAfter: reservedBefore.value,
        actionKey: null,
        referenceType,
        referenceId,
        idempotencyHash,
        payloadHash,
        actorType,
        actorId,
        metadata
      }, connection);
      return {
        transactionId,
        amountNoa: amount.value,
        replayed: false,
        changed: true,
        wallet: walletDto({
          ...wallet,
          available_balance: availableAfter,
          version: Number(wallet.version) + 1,
          updated_at: new Date()
        })
      };
    });
  }

  async function adjustByAdmin(input, options = {}) {
    const userId = requireText(input?.userId, 'userId');
    const delta = decimal(input?.deltaNoa, 'deltaNoa', {
      allowNegative: true,
      allowZero: false
    });
    const note = input?.note === undefined || input?.note === null
      ? ''
      : String(input.note).trim();
    if (note.length > 500) {
      throw noaError('NOA_ADMIN_NOTE_TOO_LONG', 'یادداشت حداکثر ۵۰۰ نویسه است.', 400);
    }
    const idempotencyHash = hashIdempotencyKey(input?.idempotencyKey);
    const payloadHash = digestValue(input?.payloadHash, 'payloadHash');
    const referenceId = requireText(input?.referenceId, 'referenceId');
    const actorId = requireText(input?.actorId, 'actorId');
    const amountUnits = delta.units < 0n ? -delta.units : delta.units;
    const amountNoa = formatFixed(amountUnits, NOA_SCALE);
    const reason = input?.reason === undefined || input?.reason === null
      ? null
      : requireText(input.reason, 'reason', 300);
    const metadata = normalizeMetadata({
      note: note || null,
      reason,
      source: 'admin_noa_user_management'
    });

    return repository.inTransaction(options.connection || input?.connection, async (connection) => {
      const wallet = await lockUserWallet(userId, connection);
      const existing = await repository.findLogByIdempotency(
        wallet.wallet_id,
        idempotencyHash,
        'admin_balance_adjustment',
        connection
      );
      if (existing) {
        if (
          !safeEqual(existing.payload_hash, payloadHash) ||
          String(existing.reference_id) !== referenceId ||
          decimal(String(existing.available_delta), 'availableDelta', { allowNegative: true }).units !== delta.units
        ) {
          throw noaError('NOA_IDEMPOTENCY_CONFLICT', 'این کلید با تغییر موجودی دیگری استفاده شده است.', 409);
        }
        return {
          transactionId: String(existing.transaction_id),
          deltaNoa: delta.value,
          amountNoa,
          replayed: true,
          wallet: walletDto(wallet)
        };
      }

      const availableBefore = decimal(String(wallet.available_balance), 'availableBalance', { allowNegative: true });
      const reservedBefore = decimal(String(wallet.reserved_balance), 'reservedBalance');
      const availableAfter = formatFixed(availableBefore.units + delta.units, NOA_SCALE);
      const changed = await repository.adjustAvailableWallet(wallet.wallet_id, delta.value, connection);
      if (!changed) throw noaError('NOA_WALLET_UPDATE_FAILED', 'تغییر موجودی انجام نشد.', 500);

      const transactionId = randomUUID();
      await repository.insertLog({
        transactionId,
        walletId: wallet.wallet_id,
        entryType: 'admin_balance_adjustment',
        amount: amountNoa,
        availableDelta: delta.value,
        reservedDelta: formatFixed(0n, NOA_SCALE),
        availableBefore: availableBefore.value,
        availableAfter,
        reservedBefore: reservedBefore.value,
        reservedAfter: reservedBefore.value,
        referenceType: 'admin_balance_adjustment',
        referenceId,
        idempotencyHash,
        payloadHash,
        actorType: 'admin',
        actorId,
        metadata
      }, connection);

      if (note) {
        await repository.insertUserNotification({
          notificationId: randomUUID(),
          userId,
          transactionId,
          message: note
        }, connection);
      }
      return {
        transactionId,
        deltaNoa: delta.value,
        amountNoa,
        replayed: false,
        wallet: walletDto({
          ...wallet,
          available_balance: availableAfter,
          version: Number(wallet.version) + 1,
          updated_at: new Date()
        })
      };
    });
  }

  const freeSettingDto = (row) => (row ? {
    value: decimal(String(row.decimal_value), 'dailyFreeSetting').value,
    isActive: booleanFromDb(row.is_active),
    version: Number(row.version),
    updatedByAdminId: row.updated_by_admin_id || null,
    updatedAt: row.updated_at || null
  } : null);

  // The signed-in user's view of today's free allowance.
  async function getDailyFreeStatus(userIdInput, options = {}) {
    const userId = requireText(
      typeof userIdInput === 'object' ? userIdInput?.userId : userIdInput,
      'userId'
    );
    const { dailyUnits, capUnits } = await readFreeLimits(options.connection);
    const date = freeUsageDate();
    const used = await repository.readDailyFreeUsed(userId, date, { connection: options.connection });
    const userUsed = decimal(used.userUsed, 'userUsed').units;
    const globalUsed = decimal(used.globalUsed, 'globalUsed').units;
    const enabled = dailyUnits > 0n && capUnits > 0n;
    const userRemaining = dailyUnits > userUsed ? dailyUnits - userUsed : 0n;
    const globalRemaining = capUnits > globalUsed ? capUnits - globalUsed : 0n;
    const remaining = !enabled ? 0n : (userRemaining < globalRemaining ? userRemaining : globalRemaining);
    return {
      enabled,
      date,
      dailyNoa: formatFixed(dailyUnits, NOA_SCALE),
      usedNoa: formatFixed(userUsed > dailyUnits ? dailyUnits : userUsed, NOA_SCALE),
      remainingNoa: formatFixed(remaining, NOA_SCALE),
      globalCapReached: enabled && globalRemaining === 0n,
      eligibleActions: [...NOA_FREE_ELIGIBLE_ACTIONS],
      resetsAt: nextFreeResetAt()
    };
  }

  // The anonymous view for the public landing page: whether a daily allowance exists and its size.
  // It never reveals the global cap or today's consumption.
  async function getPublicDailyFree(options = {}) {
    const { dailyUnits, capUnits } = await readFreeLimits(options.connection);
    const enabled = dailyUnits > 0n && capUnits > 0n;
    return {
      enabled,
      dailyNoa: enabled ? formatFixed(dailyUnits, NOA_SCALE) : '0',
      eligibleActions: enabled ? [...NOA_FREE_ELIGIBLE_ACTIONS] : []
    };
  }

  // The admin view: both editable settings plus today's global consumption.
  async function getDailyFreeConfig(options = {}) {
    const { dailyRow, capRow } = await readFreeLimits(options.connection);
    const date = freeUsageDate();
    const used = await repository.readDailyFreeUsed('', date, { connection: options.connection });
    return {
      date,
      resetsAt: nextFreeResetAt(),
      timezone: NOA_FREE_TIMEZONE,
      eligibleActions: [...NOA_FREE_ELIGIBLE_ACTIONS],
      maxNoa: decimal(DAILY_FREE_MAX_NOA, 'maxNoa').value,
      dailyFree: freeSettingDto(dailyRow),
      globalCap: freeSettingDto(capRow),
      globalUsedTodayNoa: decimal(used.globalUsed, 'globalUsed').value
    };
  }

  async function updateDailyFreeConfig(input) {
    const adminId = requireText(input?.adminId, 'adminId');
    const max = decimal(DAILY_FREE_MAX_NOA, 'maxNoa');
    const changes = [];
    if (input?.dailyFreeNoa !== undefined) {
      changes.push({
        key: NOA_SETTING_KEYS.DAILY_FREE_NOA,
        value: decimal(input.dailyFreeNoa, 'dailyFreeNoa'),
        expectedVersion: parseExpectedVersion(input.expectedVersion)
      });
    }
    if (input?.globalCapNoa !== undefined) {
      changes.push({
        key: NOA_SETTING_KEYS.DAILY_FREE_GLOBAL_CAP_NOA,
        value: decimal(input.globalCapNoa, 'globalCapNoa'),
        expectedVersion: parseExpectedVersion(input.expectedGlobalCapVersion)
      });
    }
    if (changes.length === 0) {
      throw noaError('NOA_DAILY_FREE_NOTHING_TO_UPDATE', 'مقداری برای ذخیره ارسال نشده است.', 400);
    }
    for (const change of changes) {
      if (change.value.units > max.units) {
        throw noaError('NOA_DAILY_FREE_OUT_OF_RANGE', `مقدار نباید بیشتر از ${max.value} باشد.`, 400);
      }
    }

    return repository.inTransaction(input?.connection, async (connection) => {
      for (const change of changes) {
        const current = await repository.getSetting(change.key, { connection, forUpdate: true });
        if (!current || !booleanFromDb(current.is_active)) {
          throw noaError('NOA_DAILY_FREE_SETTING_UNAVAILABLE', 'تنظیم سهمیه رایگان فعال پیدا نشد.', 503);
        }
        if (change.expectedVersion !== null && Number(current.version) !== change.expectedVersion) {
          throw noaError(
            'NOA_VERSION_CONFLICT',
            'تنظیم توسط مدیر دیگری تغییر کرده است؛ صفحه را تازه کنید.',
            409,
            { currentVersion: Number(current.version) }
          );
        }
        const updated = await repository.updateSetting({
          settingKey: change.key,
          decimalValue: change.value.value,
          adminId,
          currentVersion: Number(current.version)
        }, connection);
        if (!updated) {
          throw noaError('NOA_VERSION_CONFLICT', 'تنظیم همزمان تغییر کرده است.', 409);
        }
      }
      return getDailyFreeConfig({ connection });
    });
  }

  async function takeUserNotifications(userIdInput, options = {}) {
    const userId = requireText(userIdInput, 'userId');
    return repository.inTransaction(options.connection, async (connection) => {
      const items = await repository.claimUnreadUserNotifications(userId, { connection, limit: options.limit });
      return items.map((item) => ({
        notificationId: String(item.notification_id),
        message: String(item.message),
        createdAt: item.created_at
      }));
    });
  }

  async function listTransactions(userIdInput, options = {}) {
    const userId = requireText(userIdInput, 'userId');
    const limit = Math.min(100, Math.max(1, Number(options.limit) || 50));
    const rows = await repository.listTransactions(userId, {
      connection: options.connection,
      limit,
      before: options.before
    });
    return rows.map((row) => ({
      transactionId: String(row.transaction_id),
      reservationId: row.reservation_id || null,
      type: String(row.entry_type),
      amountNoa: decimal(String(row.amount), 'amountNoa', { allowZero: true }).value,
      availableDeltaNoa: decimal(String(row.available_delta), 'availableDelta', {
        allowNegative: true
      }).value,
      reservedDeltaNoa: decimal(String(row.reserved_delta), 'reservedDelta', {
        allowNegative: true
      }).value,
      actionKey: row.action_key || null,
      referenceType: row.reference_type,
      referenceId: row.reference_id,
      actorType: row.actor_type,
      metadata: row.metadata || null,
      createdAt: row.created_at
    }));
  }

  async function releaseExpiredReservations(options = {}) {
    const reservationIds = await repository.listExpiredReservationIds({
      limit: options.limit
    });
    const result = { scanned: reservationIds.length, released: 0, skipped: 0 };
    for (const reservationId of reservationIds) {
      try {
        const released = await release(reservationId, {
          reason: 'reservation_expired',
          actorType: 'system',
          actorId: options.actorId || 'noa-expiry-sweeper',
          metadata: { source: 'expiry_sweeper' }
        });
        if (released.status === 'released') result.released += 1;
        else result.skipped += 1;
      } catch (error) {
        if (
          error?.code === 'NOA_RESERVATION_FINALIZED' ||
          error?.code === 'NOA_RESERVATION_NOT_FOUND' ||
          error?.code === 'NOA_RESERVATION_RACE'
        ) {
          result.skipped += 1;
          continue;
        }
        throw error;
      }
    }
    return result;
  }

  return {
    adjustByAdmin,
    capture,
    credit,
    getBalance,
    getConfig,
    getDailyFreeConfig,
    getDailyFreeStatus,
    getPublicDailyFree,
    listTransactions,
    quote,
    recordShadowUsage,
    release,
    releaseExpiredReservations,
    canPriceByTokens,
    reserve,
    settle,
    takeUserNotifications,
    updateDailyFreeConfig,
    updatePricing,
    updateTomanRate,
    updateBankTransferAccount
  };
}

module.exports = {
  createNoaBillingService,
  freeUsageDate,
  nextFreeResetAt,
  normalizeQuantity,
  pricingDto,
  reservationDto,
  walletDto,
  bankTransferAccountDto
};
