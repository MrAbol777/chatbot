'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createNoaBillingService } = require('../noa-billing.service');
const { computeNoaPerUsd, computeTokenNoa } = require('../token-pricing');
const { planRecovery } = require('../chat-execution-recovery.service');
const { estimateChatTurnTokens } = require('../../ai/chat-token-estimate');
const { LEVEL_DEFAULTS, RESULT_INPUT_ALLOWANCE, buildWebSearchInstruction } = require('../../ai/web-search');
const { normalizeTokenUsage } = require('../../ai/token-usage');

// FINANCE review of a search turn: reserve (forced token pricing, wallet only)
// -> settle from metered tokens -> wallet. In-memory repository, no database.

const RATE = { tomanPerUsd: '271200', markupPercent: '25', tomanPerNoa: '1000' };
const NOA_PER_USD = computeNoaPerUsd(RATE);
const FLASH = { inputUsdPerMillion: '0.300000', outputUsdPerMillion: '2.500000' };
const costFor = () => ({ ...FLASH, priced: true });

const U = (value) => BigInt(Math.round(Number(value) * 1e6));
const S = (units) => `${units / 1000000n}.${String(units % 1000000n).padStart(6, '0')}`;

function createFakeRepository({ balance = '0', daily = '6', cap = '6000' } = {}) {
  const state = {
    wallets: new Map(), reservations: new Map(), logs: [], userUsed: new Map(), globalUsed: new Map(),
    settings: new Map([
      ['daily_free_noa', { decimal_value: S(U(daily)), is_active: 1, version: 1 }],
      ['daily_free_global_cap_noa', { decimal_value: S(U(cap)), is_active: 1, version: 1 }]
    ]),
    pricing: { text_chat: { action_key: 'text_chat', unit: 'message', unit_price: '1.200000', is_active: 1, version: 1 } }
  };
  const walletFor = (userId) => {
    if (!state.wallets.has(userId)) {
      state.wallets.set(userId, { wallet_id: state.wallets.size + 1, user_id: userId, available_balance: S(U(balance)), reserved_balance: '0.000000', version: 0 });
    }
    return state.wallets.get(userId);
  };
  const byId = (id) => [...state.wallets.values()].find((wallet) => wallet.wallet_id === id);
  const adjust = (wallet, available, reserved) => {
    wallet.available_balance = S(U(wallet.available_balance) + available);
    wallet.reserved_balance = S(U(wallet.reserved_balance) + reserved);
  };
  return {
    state,
    async inTransaction(_external, operation) { return operation({}); },
    async ensureWallet(userId) { walletFor(userId); },
    async getWalletByUser(userId) { return state.wallets.get(userId) || null; },
    async getWalletById(id) { return byId(id) || null; },
    async findReservationByIdempotency(walletId, hash) {
      return [...state.reservations.values()].find((row) => row.wallet_id === walletId && row.idempotency_key_hash.equals(hash)) || null;
    },
    async findReservationLocator(id) { const row = state.reservations.get(id); return row ? { reservation_id: id, wallet_id: row.wallet_id } : null; },
    async findReservationById(id) { return state.reservations.get(id) || null; },
    async getPricing(actionKey) { return state.pricing[actionKey] || null; },
    async getSetting(key) { return state.settings.get(key) || null; },
    async lockDailyFreeUsed(userId, date) { return S(state.userUsed.get(`${userId}|${date}`) || 0n); },
    async lockDailyFreeGlobalUsed(date) { return S(state.globalUsed.get(date) || 0n); },
    async addDailyFreeUsed(userId, date, amount) { state.userUsed.set(`${userId}|${date}`, (state.userUsed.get(`${userId}|${date}`) || 0n) + U(amount)); },
    async refundDailyFreeUsed() {},
    async reserveWallet(id, amount) {
      const wallet = byId(id);
      if (U(wallet.available_balance) < U(amount)) return false;
      adjust(wallet, -U(amount), U(amount));
      return true;
    },
    async releaseWallet(id, amount) { adjust(byId(id), U(amount), -U(amount)); return true; },
    async settleWallet(id, held, refund) {
      const wallet = byId(id);
      if (U(wallet.reserved_balance) < U(held)) return false;
      adjust(wallet, U(refund), -U(held));
      return true;
    },
    async insertReservation(record) {
      state.reservations.set(record.reservationId, {
        reservation_id: record.reservationId, wallet_id: record.walletId, user_id: record.userId, action_key: record.actionKey,
        unit: record.unit, quantity: record.quantity, unit_price_snapshot: record.unitPrice, pricing_version: record.pricingVersion,
        amount: record.amount, free_amount: record.freeAmount, free_usage_date: record.freeUsageDate,
        idempotency_key_hash: record.idempotencyHash, payload_hash: record.payloadHash, reference_type: record.referenceType,
        reference_id: record.referenceId, status: 'reserved', expires_at: record.expiresAt, pricing_mode: record.pricingMode,
        token_noa_per_usd: record.tokenNoaPerUsd, usd_rate_id: record.usdRateId, ceiling_amount: record.ceilingAmount
      });
    },
    async transitionReservation(id, from, to, reason) {
      const row = state.reservations.get(id);
      if (!row || row.status !== from) return false;
      row.status = to; row.release_reason = to === 'released' ? reason : null;
      return true;
    },
    async settleReservation(id, settlement) {
      const row = state.reservations.get(id);
      if (!row || row.status !== 'reserved' || row.pricing_mode !== 'token') return false;
      Object.assign(row, {
        status: 'captured', settled_total: settlement.settledTotal, settled_amount: settlement.settledAmount,
        settled_free_amount: settlement.settledFreeAmount, uncollected_amount: settlement.uncollectedAmount
      });
      return true;
    },
    async setShadowTokenAmount() {},
    async insertLog(record) { state.logs.push(record); }
  };
}

const pricing = {
  async getTokenRates() { return { chatPricingMode: 'shadow', noaPerUsd: NOA_PER_USD, usdRateId: '7', costFor }; },
  async getCostResolver() { return costFor; }
};

const profile = (level) => ({
  model: 'gemini-2.5-flash',
  maxOutputTokens: LEVEL_DEFAULTS[level].maxOutputTokens,
  thinkingBudget: LEVEL_DEFAULTS[level].thinkingBudget,
  systemPromptChars: 3000 + buildWebSearchInstruction(level).length,
  extraInputTokens: RESULT_INPUT_ALLOWANCE[level]
});
const estimate = (level) => estimateChatTurnTokens({ profile: profile(level), message: 'قیمت دلار؟', history: [] });

let counter = 0;
const reserveSearch = (service, level = 'medium', userId = 'u1') => {
  counter += 1;
  return service.reserve({
    userId, actionKey: 'text_chat', quantity: '1', idempotencyKey: `k-${counter}`, payloadHash: { n: counter },
    referenceType: 'chat_turn', referenceId: `r-${counter}`, tokenEstimate: estimate(level), forceTokenPricing: true, walletOnly: true
  });
};
const cost = (inputTokens, outputTokens) => computeTokenNoa({ entries: [{ model: 'gemini-2.5-flash', inputTokens, outputTokens }], costFor, noaPerUsd: NOA_PER_USD });

// Measured turns (real Gemini usage, thinking counted as output, tool-use as input).
const MEASURED = {
  low: { inputTokens: 176, outputTokens: 1401 },
  medium: { inputTokens: 431, outputTokens: 2016 },
  high: { inputTokens: 698, outputTokens: 5745 }
};
// Side calls of a turn (optimizer, router, title, memory writer), generous.
const SIDE = { inputTokens: 4000, outputTokens: 600 };

test('settlement charges exactly tokens -> USD -> x rate x 1.25 / toman-per-Noa, nothing flat', async () => {
  const repo = createFakeRepository({ balance: '50' });
  const service = createNoaBillingService({ repository: repo, tokenPricing: pricing });
  const held = await reserveSearch(service, 'high');
  assert.equal(held.pricingMode, 'token');

  const usage = [
    { model: 'gemini-2.5-flash', inputTokens: MEASURED.high.inputTokens, outputTokens: MEASURED.high.outputTokens },
    { model: 'gemini-2.5-flash', inputTokens: SIDE.inputTokens, outputTokens: SIDE.outputTokens }
  ];
  const expected = computeTokenNoa({ entries: usage, costFor, noaPerUsd: NOA_PER_USD });
  const settled = await service.settle(held.reservationId, { usage, actorType: 'system' });

  assert.equal(settled.settledTotalNoa, expected);
  assert.equal(settled.uncollectedNoa, '0.000000');
  const wallet = repo.state.wallets.get('u1');
  assert.equal(wallet.reserved_balance, '0.000000');
  assert.equal(wallet.available_balance, S(U('50') - U(expected)), 'wallet pays exactly the token price');
  // $ = (4698 x 0.3 + 6345 x 2.5) / 1e6 = 0.0172719 ; x 339 Noa per USD
  assert.ok(Math.abs(Number(expected) - 0.0172719 * 339) < 1e-5);
});

test('a search turn never touches the daily free allowance, even with allowance to spare', async () => {
  const repo = createFakeRepository({ balance: '50', daily: '6' });
  const service = createNoaBillingService({ repository: repo, tokenPricing: pricing });
  const held = await reserveSearch(service, 'medium');
  assert.equal(held.freeNoa, '0.000000');
  const settled = await service.settle(held.reservationId, { usage: [{ model: 'm', ...MEASURED.medium }] });
  assert.equal(settled.settledFreeNoa, '0.000000');
  assert.equal(repo.state.userUsed.size, 0);
  assert.equal(repo.state.globalUsed.size, 0);
});

test('settling twice, or releasing after settling, can never charge or refund twice', async () => {
  const repo = createFakeRepository({ balance: '50' });
  const service = createNoaBillingService({ repository: repo, tokenPricing: pricing });
  const held = await reserveSearch(service, 'low');
  const usage = [{ model: 'm', ...MEASURED.low }];
  const first = await service.settle(held.reservationId, { usage });
  const balanceAfter = repo.state.wallets.get('u1').available_balance;
  const replay = await service.settle(held.reservationId, { usage });
  assert.equal(replay.replayed, true);
  assert.equal(replay.settledTotalNoa, first.settledTotalNoa);
  assert.equal(repo.state.wallets.get('u1').available_balance, balanceAfter);
  await assert.rejects(service.release(held.reservationId, { reason: 'late' }));
  assert.equal(repo.state.wallets.get('u1').available_balance, balanceAfter);
});

test('a reservation with no billable usage is released in full', async () => {
  const repo = createFakeRepository({ balance: '50' });
  const service = createNoaBillingService({ repository: repo, tokenPricing: pricing });
  const held = await reserveSearch(service, 'low');
  const settled = await service.settle(held.reservationId, { usage: [] });
  assert.equal(settled.status, 'released');
  assert.equal(repo.state.wallets.get('u1').available_balance, '50.000000');
  assert.equal(repo.state.wallets.get('u1').reserved_balance, '0.000000');
});

test('the same turn key with a different payload (search vs plain) is an idempotency conflict, not a free replay', async () => {
  const repo = createFakeRepository({ balance: '50' });
  const service = createNoaBillingService({ repository: repo, tokenPricing: pricing });
  const base = { userId: 'u1', actionKey: 'text_chat', quantity: '1', idempotencyKey: 'chat:turn-1', referenceType: 'chat_turn', referenceId: 'turn-1', tokenEstimate: estimate('low') };
  const search = await service.reserve({ ...base, payloadHash: { webSearch: true }, forceTokenPricing: true, walletOnly: true });
  const replay = await service.reserve({ ...base, payloadHash: { webSearch: true }, forceTokenPricing: true, walletOnly: true });
  assert.equal(replay.reservationId, search.reservationId);
  assert.equal(replay.replayed, true);
  await assert.rejects(service.reserve({ ...base, payloadHash: { webSearch: false } }), { code: 'NOA_IDEMPOTENCY_CONFLICT' });
  assert.equal(repo.state.reservations.size, 1);
});

test('QUANTIFIED: the held ceiling covers the measured worst turn at every level', () => {
  for (const level of ['low', 'medium', 'high']) {
    const e = estimate(level);
    const ceiling = Number(cost(e.ceilingInputTokens, e.ceilingOutputTokens));
    const worst = Number(computeTokenNoa({
      entries: [{ model: 'm', ...MEASURED[level] }, { model: 'm', ...SIDE }], costFor, noaPerUsd: NOA_PER_USD
    }));
    assert.ok(worst <= ceiling, `${level}: measured ${worst} > ceiling ${ceiling}`);
  }
});

test('a search turn holds its whole ceiling, so nothing is written off while actual usage stays within it', async () => {
  const e = estimate('high');
  const ceiling = cost(e.ceilingInputTokens, e.ceilingOutputTokens);

  // Too little balance for the ceiling: the turn is refused, nothing is held.
  const poor = createFakeRepository({ balance: '0.5' });
  await assert.rejects(reserveSearch(createNoaBillingService({ repository: poor, tokenPricing: pricing }), 'high'), { code: 'NOA_INSUFFICIENT_FUNDS' });
  assert.equal(poor.state.reservations.size, 0);
  assert.equal(poor.state.wallets.get('u1').reserved_balance, '0.000000');

  const repo = createFakeRepository({ balance: '50' });
  const service = createNoaBillingService({ repository: repo, tokenPricing: pricing });
  const held = await reserveSearch(service, 'high');
  assert.equal(held.amountNoa, ceiling);
  const usage = [{ model: 'm', ...MEASURED.high }, { model: 'm', ...SIDE }];
  const settled = await service.settle(held.reservationId, { usage });
  assert.equal(settled.uncollectedNoa, '0.000000');
  assert.equal(repo.state.wallets.get('u1').reserved_balance, '0.000000');
});

test('RISK: usage above the ceiling is still written off (only reachable if the provider overshoots its limits)', async () => {
  const repo = createFakeRepository({ balance: '50' });
  const service = createNoaBillingService({ repository: repo, tokenPricing: pricing });
  const held = await reserveSearch(service, 'low');
  // 40k search-result tokens and 8k thinking: far beyond the low level's limits.
  const settled = await service.settle(held.reservationId, { usage: [{ model: 'm', inputTokens: 40000, outputTokens: 9000 }] });
  assert.equal(settled.settledTotalNoa, held.amountNoa);
  assert.ok(Number(settled.uncollectedNoa) > 0);
});

test('QUANTIFIED: balance a search needs (its ceiling) against the typical cost', () => {
  const rows = {};
  for (const level of ['low', 'medium', 'high']) {
    const e = estimate(level);
    const ceiling = Number(cost(e.ceilingInputTokens, e.ceilingOutputTokens));
    const typical = Number(computeTokenNoa({ entries: [{ model: 'm', ...MEASURED[level] }, { model: 'm', ...SIDE }], costFor, noaPerUsd: NOA_PER_USD }));
    rows[level] = { ceiling: ceiling.toFixed(2), typicalWithSideCalls: typical.toFixed(2) };
  }
  // Printed for the report.
  console.log('[finance] Noa per attempt', JSON.stringify(rows));
  assert.ok(Number(rows.high.ceiling) > 9);
});

test('usage metering counts thinking as output and search-result (tool-use) tokens as input', () => {
  const usage = normalizeTokenUsage({ promptTokenCount: 72, toolUsePromptTokenCount: 626, candidatesTokenCount: 2763, thoughtsTokenCount: 2982 });
  assert.equal(usage.inputTokens, 698);
  assert.equal(usage.outputTokens, 5745);
});

test('a crashed search turn: recovery settles a reply that reached the database, releases one that did not', () => {
  const turn = { user_id: 'u1', noa_reservation_id: 'r1' };
  const reservation = { reservation_id: 'r1', user_id: 'u1', wallet_id: 1, status: 'reserved', pricing_mode: 'token' };
  const wallet = { wallet_id: 1, user_id: 'u1' };
  const withReply = planRecovery({ turn, reservation, wallet, proof: { message_id: 1, content: 'x', token_usage: '{}' } });
  assert.deepEqual([withReply.status, withReply.action], ['completed', 'capture']);
  const noReply = planRecovery({ turn, reservation, wallet, proof: null });
  assert.deepEqual([noReply.status, noReply.action], ['failed', 'release']);
});
