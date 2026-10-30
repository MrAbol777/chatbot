'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createNoaBillingService } = require('../noa-billing.service');
const { computeNoaPerUsd, computeTokenNoa, computeUnitNoa } = require('../token-pricing');

// A web search turn is one chat reservation priced by tokens: every token ->
// dollars -> x live dollar rate with the markup -> Noa. These tests pin the
// reservation rules (forced token pricing, wallet only) and the arithmetic to
// exact figures, with an in-memory repository (no database).

const RATE = { tomanPerUsd: '271200', markupPercent: '25', tomanPerNoa: '1000' };
const NOA_PER_USD = computeNoaPerUsd(RATE);
const FLASH = { inputUsdPerMillion: '0.300000', outputUsdPerMillion: '2.500000' };

const U = (value) => BigInt(Math.round(Number(value) * 1e6));
const S = (units) => `${units / 1000000n}.${String(units % 1000000n).padStart(6, '0')}`;

function createFakeRepository({ balance = '0', daily = '6', cap = '6000' } = {}) {
  const state = {
    wallets: new Map(),
    reservations: new Map(),
    logs: [],
    userUsed: new Map(),
    globalUsed: new Map(),
    settings: new Map([
      ['daily_free_noa', { decimal_value: S(U(daily)), is_active: 1, version: 1 }],
      ['daily_free_global_cap_noa', { decimal_value: S(U(cap)), is_active: 1, version: 1 }]
    ]),
    pricing: { text_chat: { action_key: 'text_chat', unit: 'message', unit_price: '1.200000', is_active: 1, version: 1 } }
  };
  const walletFor = (userId) => {
    if (!state.wallets.has(userId)) {
      state.wallets.set(userId, {
        wallet_id: state.wallets.size + 1, user_id: userId, available_balance: S(U(balance)), reserved_balance: '0.000000', version: 0
      });
    }
    return state.wallets.get(userId);
  };
  const adjust = (wallet, available, reserved) => {
    wallet.available_balance = S(U(wallet.available_balance) + available);
    wallet.reserved_balance = S(U(wallet.reserved_balance) + reserved);
  };
  const repository = {
    state,
    async inTransaction(_external, operation) { return operation({}); },
    async ensureWallet(userId) { walletFor(userId); },
    async getWalletByUser(userId) { return state.wallets.get(userId) || null; },
    async findReservationByIdempotency(walletId, hash) {
      return [...state.reservations.values()].find((row) => row.wallet_id === walletId && row.idempotency_key_hash.equals(hash)) || null;
    },
    async getPricing(actionKey) { return state.pricing[actionKey] || null; },
    async getSetting(key) { return state.settings.get(key) || null; },
    async lockDailyFreeUsed(userId, date) { return S(state.userUsed.get(`${userId}|${date}`) || 0n); },
    async lockDailyFreeGlobalUsed(date) { return S(state.globalUsed.get(date) || 0n); },
    async addDailyFreeUsed(userId, date, amount) {
      state.userUsed.set(`${userId}|${date}`, (state.userUsed.get(`${userId}|${date}`) || 0n) + U(amount));
    },
    async reserveWallet(walletId, amount) {
      const wallet = [...state.wallets.values()].find((item) => item.wallet_id === walletId);
      if (U(wallet.available_balance) < U(amount)) return false;
      adjust(wallet, -U(amount), U(amount));
      return true;
    },
    async insertReservation(record) {
      state.reservations.set(record.reservationId, {
        reservation_id: record.reservationId, wallet_id: record.walletId, user_id: record.userId, action_key: record.actionKey,
        amount: record.amount, free_amount: record.freeAmount, idempotency_key_hash: record.idempotencyHash,
        pricing_mode: record.pricingMode, ceiling_amount: record.ceilingAmount, status: 'reserved'
      });
    },
    async insertLog(record) { state.logs.push(record); }
  };
  return repository;
}

const tokenPricing = (chatPricingMode) => ({
  async getTokenRates() {
    return { chatPricingMode, noaPerUsd: NOA_PER_USD, usdRateId: '7', costFor: () => ({ ...FLASH, priced: true }) };
  }
});

const ESTIMATE = {
  model: 'gemini-2.5-flash',
  ceilingInputTokens: 10000,
  ceilingOutputTokens: 6000,
  minimumInputTokens: 500,
  minimumOutputTokens: 300
};

let counter = 0;
const reserve = (service, extra = {}) => {
  counter += 1;
  return service.reserve({
    userId: 'u1',
    actionKey: 'text_chat',
    quantity: '1',
    idempotencyKey: `key-${counter}`,
    payloadHash: { n: counter },
    referenceType: 'chat_turn',
    referenceId: `ref-${counter}`,
    tokenEstimate: ESTIMATE,
    ...extra
  });
};

// ceiling: (10000 x 0.30 + 6000 x 2.50) / 1e6 = $0.018 -> x 339 Noa per dollar
const CEILING_NOA = '6.102000';

test('the rate carries the markup: Noa per dollar = rate x 1.25 / toman per Noa', () => {
  assert.equal(NOA_PER_USD, '339.000000');
  assert.equal(computeTokenNoa({ entries: [{ model: 'm', inputTokens: 10000, outputTokens: 6000 }], costFor: () => FLASH, noaPerUsd: NOA_PER_USD }), CEILING_NOA);
});

test('a search turn is priced by tokens even while chat is on a fixed or shadow price', async () => {
  for (const mode of ['fixed', 'shadow']) {
    const repo = createFakeRepository({ balance: '50' });
    const service = createNoaBillingService({ repository: repo, tokenPricing: tokenPricing(mode) });

    const plain = await reserve(service);
    assert.equal(plain.pricingMode, 'unit', `${mode}: a plain chat keeps its unit price`);
    assert.equal(plain.totalNoa, '1.200000');

    const search = await reserve(service, { forceTokenPricing: true, walletOnly: true });
    assert.equal(search.pricingMode, 'token', mode);
    assert.equal(search.ceilingNoa, CEILING_NOA);
    assert.equal(search.amountNoa, CEILING_NOA);
    assert.equal(search.freeNoa, '0.000000');
  }
});

test('a search turn never draws on the daily free allowance, a plain chat still does', async () => {
  const repo = createFakeRepository({ balance: '50', daily: '6' });
  const service = createNoaBillingService({ repository: repo, tokenPricing: tokenPricing('token') });

  const search = await reserve(service, { forceTokenPricing: true, walletOnly: true });
  assert.equal(search.freeNoa, '0.000000');
  assert.equal(search.amountNoa, CEILING_NOA);
  assert.equal(repo.state.userUsed.size, 0, 'the allowance is untouched');

  const plain = await reserve(service);
  assert.notEqual(plain.freeNoa, '0.000000', 'an ordinary token chat still uses the allowance');
});

test('a user with only free allowance cannot run a search', async () => {
  const repo = createFakeRepository({ balance: '0', daily: '6' });
  const service = createNoaBillingService({ repository: repo, tokenPricing: tokenPricing('token') });
  await assert.rejects(reserve(service, { forceTokenPricing: true, walletOnly: true }), { code: 'NOA_INSUFFICIENT_FUNDS' });
  assert.equal(repo.state.userUsed.size, 0);
  assert.equal(repo.state.reservations.size, 0);
});

test('a search turn needs the whole ceiling in the wallet; a plain token chat only its minimum', async () => {
  const service = (balance) => {
    const repo = createFakeRepository({ balance, daily: '0' });
    return { repo, service: createNoaBillingService({ repository: repo, tokenPricing: tokenPricing('token') }) };
  };

  // Ceiling 6.102 Noa. Whatever a search costs beyond its hold is written off,
  // so a balance below the ceiling cannot start one.
  const poor = service('1');
  await assert.rejects(reserve(poor.service, { forceTokenPricing: true, walletOnly: true }), { code: 'NOA_INSUFFICIENT_FUNDS' });
  assert.equal(poor.repo.state.wallets.get('u1').reserved_balance, '0.000000');
  assert.equal(poor.repo.state.reservations.size, 0);

  const justShort = service('6.101999');
  await assert.rejects(reserve(justShort.service, { forceTokenPricing: true, walletOnly: true }), { code: 'NOA_INSUFFICIENT_FUNDS' });

  const enough = service('6.102');
  const held = await reserve(enough.service, { forceTokenPricing: true, walletOnly: true });
  assert.equal(held.amountNoa, CEILING_NOA);
  assert.equal(enough.repo.state.wallets.get('u1').reserved_balance, CEILING_NOA);

  // An ordinary token chat keeps its behaviour: minimum 0.3051 Noa, holds what the balance allows.
  const plain = service('1');
  const light = await reserve(plain.service);
  assert.equal(light.amountNoa, '1.000000');
  const broke = service('0.3');
  await assert.rejects(reserve(broke.service), { code: 'NOA_INSUFFICIENT_FUNDS' });
});

test('without a usable dollar rate a search turn is refused, never charged at a guess', async () => {
  const noRate = { async getTokenRates() { return null; } };
  const repo = createFakeRepository({ balance: '50' });
  const service = createNoaBillingService({ repository: repo, tokenPricing: noRate });

  await assert.rejects(reserve(service, { forceTokenPricing: true, walletOnly: true }), { code: 'NOA_TOKEN_PRICING_UNAVAILABLE' });
  assert.equal(repo.state.reservations.size, 0);
  assert.equal(repo.state.wallets.get('u1').reserved_balance, '0.000000');
  assert.equal(await service.canPriceByTokens(), false);

  // A plain chat still falls back to its fixed price.
  const plain = await reserve(service);
  assert.equal(plain.pricingMode, 'unit');
  assert.equal(await createNoaBillingService({ repository: repo, tokenPricing: tokenPricing('shadow') }).canPriceByTokens(), true);
});

test('a search turn without a size estimate is refused too', async () => {
  const repo = createFakeRepository({ balance: '50' });
  const service = createNoaBillingService({ repository: repo, tokenPricing: tokenPricing('token') });
  await assert.rejects(reserve(service, { forceTokenPricing: true, walletOnly: true, tokenEstimate: null }), { code: 'NOA_TOKEN_PRICING_UNAVAILABLE' });
});

test('the charge for the measured search turns, token by token, with the 25% margin', () => {
  const settle = (inputTokens, outputTokens) => computeTokenNoa({
    entries: [{ model: 'm', inputTokens, outputTokens }], costFor: () => FLASH, noaPerUsd: NOA_PER_USD
  });
  // Measured turns: the search results read back are input; answer and thinking are output.
  //   fast   in 44+132,  out 1401        -> $0.0035553  -> 1.205247 Noa
  //   medium in 54+377,  out 1435+581    -> $0.0051693  -> 1.752393 Noa
  //   deep   in 72+626,  out 2763+2982   -> $0.0145719  -> 4.939875 Noa
  assert.equal(settle(44 + 132, 1401), '1.205247');
  assert.equal(settle(54 + 377, 1435 + 581), '1.752393');
  assert.equal(settle(72 + 626, 2763 + 2982), '4.939875');
});

test('every charge covers the provider cost plus the markup, to the micro-Noa', () => {
  for (const [inputTokens, outputTokens] of [[1, 1], [176, 1401], [431, 2016], [698, 5745], [10000, 6000], [123457, 98765]]) {
    const price = computeTokenNoa({ entries: [{ model: 'm', inputTokens, outputTokens }], costFor: () => FLASH, noaPerUsd: NOA_PER_USD });
    // cost in micro-dollar x million: tokens x USD per million (6 decimals)
    const costUsdE12 = BigInt(inputTokens) * 300000n + BigInt(outputTokens) * 2500000n;
    // Noa = cost x 271200 toman x 1.25 / 1000 toman per Noa
    const floorMicroNoa = (costUsdE12 * 271200n * 125n) / (100n * 1000n * 10n ** 6n);
    const micro = BigInt(price.replace('.', ''));
    assert.ok(micro >= floorMicroNoa, `${inputTokens}/${outputTokens}: ${price}`);
    assert.ok(micro - floorMicroNoa <= 2n, `${inputTokens}/${outputTokens}: ${price}`);
  }
  assert.equal(computeUnitNoa({ usdUnitCost: '0.020000', noaPerUsd: NOA_PER_USD }), '6.780000');
});
