'use strict';

const { NOA_ACTION_KEYS, NOA_FIAT_CURRENCY, NOA_SCALE, NOA_SETTING_KEYS } = require('./noa.constants');
const { parseFixed } = require('./fixed-point');
const { noaError } = require('./noa.errors');
const { requireText } = require('./noa.crypto');
const { PERCENT_SCALE, TOMAN_SCALE, USD_SCALE, computeNoaPerUsd, computeUnitNoa } = require('./token-pricing');
const { fetchArzdigitalUsdRate } = require('../exchange-rate/arzdigital.source');

const CHAT_PRICING_MODES = new Set(['fixed', 'shadow', 'token']);
const AUTO_PRICING_ACTOR = 'system:auto-pricing';
const MODEL_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,190}$/;

const booleanFromDb = (value) => value === true || value === 1 || value === '1';

const fixed = (value, scale, fieldName, options = {}) => parseFixed(String(value ?? ''), {
  scale,
  fieldName,
  allowZero: true,
  ...options
});

const minutesBetween = (from, to) => Math.max(0, Math.floor((to.getTime() - new Date(from).getTime()) / 60000));

function policyDto(row) {
  return {
    markupPercent: fixed(row.markup_percent, PERCENT_SCALE, 'markupPercent').value,
    chatPricingMode: String(row.chat_pricing_mode),
    fallbackModelKey: String(row.fallback_model_key),
    rateMinToman: fixed(row.rate_min_toman, TOMAN_SCALE, 'rateMinToman').value,
    rateMaxToman: fixed(row.rate_max_toman, TOMAN_SCALE, 'rateMaxToman').value,
    maxRateJumpPercent: fixed(row.max_rate_jump_percent, PERCENT_SCALE, 'maxRateJumpPercent').value,
    rateStaleAfterMinutes: Number(row.rate_stale_after_minutes),
    manualRateLocked: booleanFromDb(row.manual_rate_locked),
    version: Number(row.version),
    updatedByAdminId: row.updated_by_admin_id || null,
    updatedAt: row.updated_at || null
  };
}

function rateDto(row) {
  if (!row) return null;
  let details = row.details ?? null;
  if (typeof details === 'string') {
    try { details = JSON.parse(details); } catch (_error) { details = null; }
  }
  return {
    rateId: String(row.rate_id),
    tomanPerUsd: fixed(row.toman_per_usd, TOMAN_SCALE, 'tomanPerUsd').value,
    source: String(row.source),
    status: String(row.status),
    reason: row.reason || null,
    details,
    observedAt: row.observed_at,
    createdByAdminId: row.created_by_admin_id || null,
    reviewedByAdminId: row.reviewed_by_admin_id || null,
    reviewedAt: row.reviewed_at || null
  };
}

function modelCostDto(row) {
  return {
    modelKey: String(row.model_key),
    inputUsdPerMillion: fixed(row.input_usd_per_million, USD_SCALE, 'inputUsdPerMillion').value,
    outputUsdPerMillion: fixed(row.output_usd_per_million, USD_SCALE, 'outputUsdPerMillion').value,
    isActive: booleanFromDb(row.is_active),
    note: row.note || null,
    version: Number(row.version),
    updatedByAdminId: row.updated_by_admin_id || null,
    updatedAt: row.updated_at || null
  };
}

function actionCostDto(row) {
  return {
    actionKey: String(row.action_key),
    usdUnitCost: row.usd_unit_cost === null || row.usd_unit_cost === undefined
      ? null
      : fixed(row.usd_unit_cost, USD_SCALE, 'usdUnitCost').value,
    autoPrice: booleanFromDb(row.auto_price),
    note: row.note || null,
    version: Number(row.version),
    updatedByAdminId: row.updated_by_admin_id || null,
    updatedAt: row.updated_at || null
  };
}

const parseExpectedVersion = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw noaError('NOA_INVALID_VERSION', 'نسخهٔ تنظیم معتبر نیست.', 400);
  }
  return parsed;
};

function assertVersion(current, expectedVersion, message) {
  if (expectedVersion !== null && Number(current.version) !== expectedVersion) {
    throw noaError('NOA_VERSION_CONFLICT', message, 409, { currentVersion: Number(current.version) });
  }
}

function createNoaPricingService({
  pricingRepository,
  noaRepository,
  billingService = null,
  fetchRate = fetchArzdigitalUsdRate,
  now = () => new Date(),
  logger = console
}) {
  if (!pricingRepository || !noaRepository || typeof noaRepository.inTransaction !== 'function') {
    throw new TypeError('Noa pricing service requires pricing and Noa repositories');
  }
  // Wired after construction: the billing service depends on this service.
  let billing = billingService;
  const attachBillingService = (service) => { billing = service; };

  // Models priced with the fallback because they had no cost row; surfaced to
  // admins so a missing price is fixed instead of silently approximated.
  const unpricedModels = new Map();

  async function readPolicy(options = {}) {
    const row = await pricingRepository.getPolicy(options);
    if (!row) throw noaError('NOA_PRICING_POLICY_UNAVAILABLE', 'سیاست قیمت‌گذاری در پایگاه داده نیست.', 503);
    return row;
  }

  async function readTomanPerNoa(options = {}) {
    const row = await noaRepository.getSetting(NOA_SETTING_KEYS.TOMAN_PER_NOA, options);
    if (!row || !booleanFromDb(row.is_active) || String(row.fiat_currency).toUpperCase() !== NOA_FIAT_CURRENCY) {
      throw noaError('NOA_EXCHANGE_RATE_UNAVAILABLE', 'نرخ تبدیل تومان به Noa در پایگاه داده فعال نیست.', 503);
    }
    return fixed(row.decimal_value, NOA_SCALE, 'tomanPerNoa', { allowZero: false }).value;
  }

  async function getPolicy() {
    return policyDto(await readPolicy());
  }

  async function updatePolicy(input) {
    const adminId = requireText(input?.adminId, 'adminId');
    const expectedVersion = parseExpectedVersion(input?.expectedVersion);
    return noaRepository.inTransaction(input?.connection, async (connection) => {
      const current = policyDto(await readPolicy({ connection, forUpdate: true }));
      assertVersion(current, expectedVersion, 'سیاست قیمت‌گذاری توسط مدیر دیگری تغییر کرده است؛ صفحه را تازه کنید.');
      const next = {
        markupPercent: input.markupPercent ?? current.markupPercent,
        chatPricingMode: input.chatPricingMode ?? current.chatPricingMode,
        fallbackModelKey: input.fallbackModelKey ?? current.fallbackModelKey,
        rateMinToman: input.rateMinToman ?? current.rateMinToman,
        rateMaxToman: input.rateMaxToman ?? current.rateMaxToman,
        maxRateJumpPercent: input.maxRateJumpPercent ?? current.maxRateJumpPercent,
        rateStaleAfterMinutes: input.rateStaleAfterMinutes ?? current.rateStaleAfterMinutes,
        manualRateLocked: input.manualRateLocked ?? current.manualRateLocked
      };
      const markup = fixed(next.markupPercent, PERCENT_SCALE, 'markupPercent');
      if (markup.units < 0n || markup.units > 500n * 10n ** BigInt(PERCENT_SCALE)) {
        throw noaError('NOA_PRICING_POLICY_INVALID', 'درصد سود باید بین ۰ و ۵۰۰ باشد.', 400, { field: 'markupPercent' });
      }
      if (!CHAT_PRICING_MODES.has(String(next.chatPricingMode))) {
        throw noaError('NOA_PRICING_POLICY_INVALID', 'حالت قیمت‌گذاری چت معتبر نیست.', 400, { field: 'chatPricingMode' });
      }
      const fallbackModelKey = String(next.fallbackModelKey || '').trim();
      if (!MODEL_KEY_PATTERN.test(fallbackModelKey) || !(await pricingRepository.getModelCost(fallbackModelKey, { connection }))) {
        throw noaError('NOA_PRICING_POLICY_INVALID', 'مدل جایگزین باید در جدول هزینهٔ مدل‌ها باشد.', 400, { field: 'fallbackModelKey' });
      }
      const rateMin = fixed(next.rateMinToman, TOMAN_SCALE, 'rateMinToman', { allowZero: false });
      const rateMax = fixed(next.rateMaxToman, TOMAN_SCALE, 'rateMaxToman', { allowZero: false });
      if (rateMax.units <= rateMin.units) {
        throw noaError('NOA_PRICING_POLICY_INVALID', 'سقف نرخ دلار باید بیشتر از کف آن باشد.', 400, { field: 'rateMaxToman' });
      }
      const jump = fixed(next.maxRateJumpPercent, PERCENT_SCALE, 'maxRateJumpPercent', { allowZero: false });
      if (jump.units > 100n * 10n ** BigInt(PERCENT_SCALE)) {
        throw noaError('NOA_PRICING_POLICY_INVALID', 'حداکثر پرش نرخ باید حداکثر ۱۰۰٪ باشد.', 400, { field: 'maxRateJumpPercent' });
      }
      const staleMinutes = Number(next.rateStaleAfterMinutes);
      if (!Number.isSafeInteger(staleMinutes) || staleMinutes < 15 || staleMinutes > 10080) {
        throw noaError('NOA_PRICING_POLICY_INVALID', 'مهلت کهنه‌شدن نرخ باید بین ۱۵ دقیقه و ۷ روز باشد.', 400, { field: 'rateStaleAfterMinutes' });
      }
      const updated = await pricingRepository.updatePolicy({
        markupPercent: markup.value,
        chatPricingMode: String(next.chatPricingMode),
        fallbackModelKey,
        rateMinToman: rateMin.value,
        rateMaxToman: rateMax.value,
        maxRateJumpPercent: jump.value,
        rateStaleAfterMinutes: staleMinutes,
        manualRateLocked: Boolean(next.manualRateLocked)
      }, { adminId, currentVersion: current.version }, connection);
      if (!updated) throw noaError('NOA_VERSION_CONFLICT', 'سیاست قیمت‌گذاری همزمان تغییر کرده است.', 409);
      return policyDto(await readPolicy({ connection }));
    }).then(async (policy) => {
      // A markup change moves every cost-based unit price.
      await autoPriceActions().catch((error) => logger.error?.('[NOA_PRICING] auto pricing failed', error.message));
      return policy;
    });
  }

  // Decides what to do with a newly observed rate.
  function classifyRate(tomanPerUsd, policy, lastAccepted) {
    const rate = fixed(tomanPerUsd, TOMAN_SCALE, 'tomanPerUsd', { allowZero: false });
    const min = fixed(policy.rateMinToman, TOMAN_SCALE, 'rateMinToman');
    const max = fixed(policy.rateMaxToman, TOMAN_SCALE, 'rateMaxToman');
    if (rate.units < min.units || rate.units > max.units) {
      return { status: 'rejected', reason: 'out_of_bounds' };
    }
    if (lastAccepted) {
      const previous = fixed(lastAccepted.toman_per_usd, TOMAN_SCALE, 'previousRate').units;
      const delta = rate.units > previous ? rate.units - previous : previous - rate.units;
      const jump = fixed(policy.maxRateJumpPercent, PERCENT_SCALE, 'maxRateJumpPercent').units;
      // delta / previous > jump / 100  ⇔  delta × 100 × 10^4 > jump × previous
      if (delta * 100n * 10n ** BigInt(PERCENT_SCALE) > jump * previous) {
        return { status: 'pending_review', reason: 'jump_exceeds_limit' };
      }
    }
    return { status: 'accepted', reason: null };
  }

  async function getCurrentRate(options = {}) {
    const [row, policyRow] = await Promise.all([
      pricingRepository.getLatestAcceptedRate(options),
      readPolicy(options)
    ]);
    if (!row) return null;
    const policy = policyDto(policyRow);
    const ageMinutes = minutesBetween(row.observed_at, now());
    return { ...rateDto(row), ageMinutes, stale: ageMinutes > policy.rateStaleAfterMinutes };
  }

  // Fetches the source rate and records it. Never throws for source problems:
  // a failure is recorded as a rejected observation and the last accepted rate
  // stays in force.
  async function refreshRate() {
    const policy = policyDto(await readPolicy());
    if (policy.manualRateLocked) return { status: 'skipped', reason: 'manual_rate_locked' };
    let observation;
    try {
      observation = await fetchRate();
    } catch (error) {
      const code = String(error?.code || 'RATE_SOURCE_FAILED');
      logger.warn?.('[NOA_PRICING] USD rate fetch failed', code);
      return { status: 'failed', reason: code, details: error?.details || null };
    }
    const tomanPerUsd = String(Math.round(Number(observation.tomanPerUsd)));
    const lastAccepted = await pricingRepository.getLatestAcceptedRate();
    const decision = classifyRate(tomanPerUsd, policy, lastAccepted);
    const rateId = await pricingRepository.insertRate({
      tomanPerUsd,
      source: observation.source || 'arzdigital',
      status: decision.status,
      reason: decision.reason,
      details: { readings: observation.readings || null, previousRateId: lastAccepted ? String(lastAccepted.rate_id) : null }
    });
    if (decision.status === 'accepted') {
      await autoPriceActions().catch((error) => logger.error?.('[NOA_PRICING] auto pricing failed', error.message));
    } else {
      logger.warn?.('[NOA_PRICING] USD rate held', { rateId, tomanPerUsd, status: decision.status, reason: decision.reason });
    }
    return { status: decision.status, reason: decision.reason, rateId: String(rateId), tomanPerUsd };
  }

  // An admin-entered rate is accepted immediately; locking it stops automatic
  // refreshes until it is unlocked.
  async function setManualRate(input) {
    const adminId = requireText(input?.adminId, 'adminId');
    const rate = fixed(input?.tomanPerUsd, TOMAN_SCALE, 'tomanPerUsd', { allowZero: false });
    const policy = policyDto(await readPolicy());
    const min = fixed(policy.rateMinToman, TOMAN_SCALE, 'rateMinToman');
    const max = fixed(policy.rateMaxToman, TOMAN_SCALE, 'rateMaxToman');
    if (rate.units < min.units || rate.units > max.units) {
      throw noaError('NOA_USD_RATE_OUT_OF_BOUNDS', `نرخ دلار باید بین ${policy.rateMinToman} و ${policy.rateMaxToman} تومان باشد.`, 400);
    }
    const rateId = await pricingRepository.insertRate({
      tomanPerUsd: rate.value,
      source: 'manual',
      status: 'accepted',
      reason: input?.note ? String(input.note).slice(0, 191) : 'manual_entry',
      createdByAdminId: adminId
    });
    if (input?.lock !== undefined && Boolean(input.lock) !== policy.manualRateLocked) {
      await updatePolicy({ adminId, manualRateLocked: Boolean(input.lock), expectedVersion: policy.version });
    } else {
      await autoPriceActions().catch((error) => logger.error?.('[NOA_PRICING] auto pricing failed', error.message));
    }
    return rateDto(await pricingRepository.getRate(rateId));
  }

  async function reviewRate(input) {
    const adminId = requireText(input?.adminId, 'adminId');
    const decision = input?.decision === 'accept' ? 'accepted' : input?.decision === 'reject' ? 'rejected' : null;
    if (!decision) throw noaError('NOA_USD_RATE_REVIEW_INVALID', 'تصمیم بررسی نرخ معتبر نیست.', 400);
    const rateId = requireText(String(input?.rateId ?? ''), 'rateId', 32);
    const reviewed = await noaRepository.inTransaction(null, async (connection) => {
      const row = await pricingRepository.getRate(rateId, { connection, forUpdate: true });
      if (!row) throw noaError('NOA_USD_RATE_NOT_FOUND', 'نرخ پیدا نشد.', 404);
      if (row.status !== 'pending_review') {
        throw noaError('NOA_USD_RATE_ALREADY_REVIEWED', 'این نرخ در انتظار بررسی نیست.', 409);
      }
      if (!(await pricingRepository.reviewRate(rateId, { status: decision, adminId }, connection))) {
        throw noaError('NOA_USD_RATE_ALREADY_REVIEWED', 'این نرخ همزمان بررسی شده است.', 409);
      }
      return rateDto(await pricingRepository.getRate(rateId, { connection }));
    });
    if (decision === 'accepted') {
      await autoPriceActions().catch((error) => logger.error?.('[NOA_PRICING] auto pricing failed', error.message));
    }
    return reviewed;
  }

  async function listRates(options = {}) {
    return (await pricingRepository.listRates(options)).map(rateDto);
  }

  async function listModelCosts() {
    return (await pricingRepository.listModelCosts()).map(modelCostDto);
  }

  async function upsertModelCost(input) {
    const adminId = requireText(input?.adminId, 'adminId');
    const modelKey = String(input?.modelKey || '').trim();
    if (!MODEL_KEY_PATTERN.test(modelKey)) {
      throw noaError('NOA_MODEL_COST_INVALID', 'شناسهٔ مدل معتبر نیست.', 400, { field: 'modelKey' });
    }
    const inputCost = fixed(input?.inputUsdPerMillion, USD_SCALE, 'inputUsdPerMillion');
    const outputCost = fixed(input?.outputUsdPerMillion, USD_SCALE, 'outputUsdPerMillion');
    const note = input?.note === undefined || input?.note === null ? null : String(input.note).trim().slice(0, 255) || null;
    const expectedVersion = parseExpectedVersion(input?.expectedVersion);
    const isActive = input?.isActive === undefined ? true : Boolean(input.isActive);
    return noaRepository.inTransaction(input?.connection, async (connection) => {
      const current = await pricingRepository.getModelCost(modelKey, { connection, forUpdate: true });
      if (!current) {
        if (expectedVersion !== null) {
          throw noaError('NOA_VERSION_CONFLICT', 'این مدل توسط مدیر دیگری حذف یا تغییر کرده است؛ صفحه را تازه کنید.', 409);
        }
        if (!(await pricingRepository.insertModelCost({
          modelKey, inputUsdPerMillion: inputCost.value, outputUsdPerMillion: outputCost.value, isActive, note, adminId
        }, connection))) {
          throw noaError('NOA_VERSION_CONFLICT', 'این مدل همزمان ثبت شده است.', 409);
        }
      } else {
        assertVersion(current, expectedVersion, 'هزینهٔ مدل توسط مدیر دیگری تغییر کرده است؛ صفحه را تازه کنید.');
        if (!(await pricingRepository.updateModelCost({
          modelKey, inputUsdPerMillion: inputCost.value, outputUsdPerMillion: outputCost.value, isActive, note,
          adminId, currentVersion: Number(current.version)
        }, connection))) {
          throw noaError('NOA_VERSION_CONFLICT', 'هزینهٔ مدل همزمان تغییر کرده است.', 409);
        }
      }
      unpricedModels.delete(modelKey);
      return modelCostDto(await pricingRepository.getModelCost(modelKey, { connection }));
    });
  }

  async function listActionCosts() {
    return (await pricingRepository.listActionCosts()).map(actionCostDto);
  }

  async function updateActionCost(input) {
    const adminId = requireText(input?.adminId, 'adminId');
    const actionKey = requireText(input?.actionKey, 'actionKey', 64);
    if (!NOA_ACTION_KEYS.includes(actionKey)) {
      throw noaError('NOA_UNKNOWN_ACTION', 'عملیات Noa پشتیبانی نمی‌شود.', 400, { actionKey });
    }
    const usdUnitCost = input?.usdUnitCost === null || input?.usdUnitCost === ''
      ? null
      : fixed(input?.usdUnitCost, USD_SCALE, 'usdUnitCost', { allowZero: false }).value;
    const autoPrice = Boolean(input?.autoPrice);
    if (autoPrice && usdUnitCost === null) {
      throw noaError('NOA_ACTION_COST_INVALID', 'برای قیمت‌گذاری خودکار، هزینهٔ دلاری لازم است.', 400, { field: 'usdUnitCost' });
    }
    const note = input?.note === undefined || input?.note === null ? null : String(input.note).trim().slice(0, 255) || null;
    const expectedVersion = parseExpectedVersion(input?.expectedVersion);
    const updated = await noaRepository.inTransaction(input?.connection, async (connection) => {
      const current = await pricingRepository.getActionCost(actionKey, { connection, forUpdate: true });
      if (!current) throw noaError('NOA_ACTION_COST_NOT_FOUND', 'هزینهٔ این عملیات تعریف نشده است.', 404);
      assertVersion(current, expectedVersion, 'هزینهٔ عملیات توسط مدیر دیگری تغییر کرده است؛ صفحه را تازه کنید.');
      if (!(await pricingRepository.updateActionCost({
        actionKey, usdUnitCost, autoPrice, note, adminId, currentVersion: Number(current.version)
      }, connection))) {
        throw noaError('NOA_VERSION_CONFLICT', 'هزینهٔ عملیات همزمان تغییر کرده است.', 409);
      }
      return actionCostDto(await pricingRepository.getActionCost(actionKey, { connection }));
    });
    await autoPriceActions().catch((error) => logger.error?.('[NOA_PRICING] auto pricing failed', error.message));
    return updated;
  }

  // Returns costFor(model): the model's USD cost per million tokens, or the
  // fallback model's cost (marked priced: false) for a model without a row.
  async function buildCostResolver(policy, options = {}) {
    const costRows = await pricingRepository.listModelCosts(options);
    const costs = new Map(costRows
      .filter((row) => booleanFromDb(row.is_active))
      .map((row) => [String(row.model_key), modelCostDto(row)]));
    const fallback = costs.get(policy.fallbackModelKey) || null;
    if (!fallback) return null;
    return (modelKey) => {
      const key = String(modelKey || '');
      const known = costs.get(key);
      if (known) return { ...known, priced: true };
      unpricedModels.set(key || 'unknown', { lastSeenAt: now().toISOString() });
      return { ...fallback, modelKey: key || 'unknown', priced: false };
    };
  }

  // Used at settlement: the Noa-per-dollar rate comes from the reservation, so
  // only the model costs are needed here.
  async function getCostResolver(options = {}) {
    const costFor = await buildCostResolver(policyDto(await readPolicy(options)), options);
    if (!costFor) {
      throw noaError('NOA_TOKEN_PRICING_UNAVAILABLE', 'هزینهٔ مدل جایگزین تعریف نشده است.', 503);
    }
    return costFor;
  }

  // Everything billing needs to price a token-based reservation. Returns null
  // when there is no accepted USD rate yet; callers then use the fixed price.
  async function getTokenRates(options = {}) {
    const [policyRow, rateRow, tomanPerNoa] = await Promise.all([
      readPolicy(options),
      pricingRepository.getLatestAcceptedRate(options),
      readTomanPerNoa(options)
    ]);
    if (!rateRow) return null;
    const policy = policyDto(policyRow);
    const costFor = await buildCostResolver(policy, options);
    if (!costFor) return null;
    const tomanPerUsd = fixed(rateRow.toman_per_usd, TOMAN_SCALE, 'tomanPerUsd').value;
    const ageMinutes = minutesBetween(rateRow.observed_at, now());
    return {
      chatPricingMode: policy.chatPricingMode,
      markupPercent: policy.markupPercent,
      tomanPerUsd,
      tomanPerNoa,
      usdRateId: String(rateRow.rate_id),
      rateStale: ageMinutes > policy.rateStaleAfterMinutes,
      noaPerUsd: computeNoaPerUsd({ tomanPerUsd, markupPercent: policy.markupPercent, tomanPerNoa }),
      fallbackModelKey: policy.fallbackModelKey,
      costFor
    };
  }

  // Recomputes the Noa unit price of every action whose USD cost is known and
  // automatic pricing is on. Skips unchanged prices to keep the version history
  // meaningful.
  async function autoPriceActions() {
    if (!billing || typeof billing.updatePricing !== 'function' || typeof billing.getConfig !== 'function') {
      return { updated: [], skipped: 'billing_unavailable' };
    }
    const rates = await getTokenRates();
    if (!rates) return { updated: [], skipped: 'no_accepted_rate' };
    const [actionRows, config] = await Promise.all([pricingRepository.listActionCosts(), billing.getConfig()]);
    const pricing = new Map(config.pricingConfigs.map((item) => [item.actionKey, item]));
    const updated = [];
    for (const row of actionRows.map(actionCostDto)) {
      if (!row.autoPrice || !row.usdUnitCost) continue;
      const current = pricing.get(row.actionKey);
      if (!current) continue;
      const unitPriceNoa = computeUnitNoa({ usdUnitCost: row.usdUnitCost, noaPerUsd: rates.noaPerUsd });
      if (unitPriceNoa === current.unitPriceNoa) continue;
      await billing.updatePricing({
        actionKey: row.actionKey,
        unitPriceNoa,
        adminId: AUTO_PRICING_ACTOR,
        expectedVersion: current.version
      });
      updated.push({ actionKey: row.actionKey, from: current.unitPriceNoa, to: unitPriceNoa });
    }
    if (updated.length) logger.log?.('[NOA_PRICING] unit prices updated', updated);
    return { updated };
  }

  async function getOverview() {
    const [policy, currentRate, recentRates, modelCosts, actionCosts, tomanPerNoa] = await Promise.all([
      getPolicy(),
      getCurrentRate(),
      listRates({ limit: 20 }),
      listModelCosts(),
      listActionCosts(),
      readTomanPerNoa()
    ]);
    const alerts = [];
    if (!currentRate) alerts.push({ code: 'NO_ACCEPTED_RATE' });
    else if (currentRate.stale) alerts.push({ code: 'RATE_STALE', ageMinutes: currentRate.ageMinutes });
    const pending = recentRates.filter((rate) => rate.status === 'pending_review');
    if (pending.length) alerts.push({ code: 'RATE_PENDING_REVIEW', rateIds: pending.map((rate) => rate.rateId) });
    if (unpricedModels.size) alerts.push({ code: 'UNPRICED_MODELS', models: [...unpricedModels.keys()] });
    const noaPerUsd = currentRate
      ? computeNoaPerUsd({ tomanPerUsd: currentRate.tomanPerUsd, markupPercent: policy.markupPercent, tomanPerNoa })
      : null;
    return { policy, currentRate, noaPerUsd, tomanPerNoa, recentRates, modelCosts, actionCosts, alerts };
  }

  async function getMarginReport({ days = 7 } = {}) {
    const safeDays = Math.min(90, Math.max(1, Number(days) || 7));
    const since = new Date(now().getTime() - safeDays * 24 * 60 * 60 * 1000);
    const rows = await pricingRepository.summarizeSettlements({ since });
    const value = (raw) => fixed(raw ?? '0', NOA_SCALE, 'noa').value;
    return {
      days: safeDays,
      since: since.toISOString(),
      rows: rows.map((row) => ({
        actionKey: String(row.action_key),
        pricingMode: String(row.pricing_mode),
        reservations: Number(row.reservations),
        chargedNoa: value(row.charged_noa),
        freeNoa: value(row.free_noa),
        uncollectedNoa: value(row.uncollected_noa),
        shadowTokenNoa: value(row.shadow_token_noa),
        shadowSamples: Number(row.shadow_samples || 0)
      }))
    };
  }

  return {
    attachBillingService,
    autoPriceActions,
    getCostResolver,
    getCurrentRate,
    getMarginReport,
    getOverview,
    getPolicy,
    getTokenRates,
    listActionCosts,
    listModelCosts,
    listRates,
    refreshRate,
    reviewRate,
    setManualRate,
    updateActionCost,
    updatePolicy,
    upsertModelCost
  };
}

module.exports = { AUTO_PRICING_ACTOR, CHAT_PRICING_MODES, createNoaPricingService };
