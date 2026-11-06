'use strict';

process.env.NODE_ENV = 'test';

// Token-based chat billing and cost-based pricing against a real database.
// Like the other Noa integration tests this needs DATABASE_URL pointing at a
// disposable database: it changes the pricing policy and rate history.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../../../../.env') });

const { DatabaseClient } = require('../../../repositories/DatabaseClient');
const { createNoaBillingService, freeUsageDate } = require('../noa-billing.service');
const { auditNoaLedger } = require('../noa-ledger-integrity.service');
const { createNoaRepository } = require('../noa.repository');
const { createNoaPricingRepository } = require('../noa-pricing.repository');
const { createNoaPricingService } = require('../noa-pricing.service');
const { ensureNoaSchema } = require('../noa.schema');
const { computeNoaPerUsd } = require('../token-pricing');

let db;
let billing;
let pricing;
let dbAvailable = false;
let saved = null;
let nextRate = null;
const userIds = new Set();

const fixtureId = (prefix) => `${prefix}-${crypto.randomUUID()}`;
const quietLogger = { log() {}, warn() {}, error() {} };

async function createUser() {
  const userId = fixtureId('noa-token');
  userIds.add(userId);
  await db.query('INSERT INTO app_users (user_id,name,age,registered_at) VALUES (?,?,?,NOW())',
    [userId, 'Noa Token Test', 20]);
  return userId;
}

async function fund(userId, amountNoa) {
  await billing.credit({
    userId, amountNoa, entryType: 'test_credit', referenceType: 'test_fixture',
    referenceId: fixtureId('credit'), idempotencyKey: fixtureId('credit-key'),
    payloadHash: { amountNoa }, actorType: 'system', actorId: 'noa-test'
  });
}

const estimate = {
  model: 'gemini-2.5-flash',
  ceilingInputTokens: 5000,
  ceilingOutputTokens: 5120,
  minimumInputTokens: 3000,
  minimumOutputTokens: 600
};

const reserveChat = (userId, overrides = {}) => billing.reserve({
  userId,
  actionKey: 'text_chat',
  quantity: '1',
  idempotencyKey: fixtureId('reserve'),
  payloadHash: { turn: fixtureId('payload') },
  referenceType: 'chat_turn',
  referenceId: fixtureId('turn'),
  expiresAt: new Date(Date.now() + 60_000),
  tokenEstimate: estimate,
  ...overrides
});

const typicalTurn = [
  { model: 'gemini-2.5-flash', inputTokens: 3000, outputTokens: 500 },
  { model: 'gemini-2.5-flash-lite', inputTokens: 900, outputTokens: 40, estimated: false }
];

async function setPolicy(fields) {
  const policy = await pricing.getPolicy();
  return pricing.updatePolicy({ adminId: 'noa-test', expectedVersion: policy.version, ...fields });
}

async function walletOf(userId) {
  const [rows] = await db.query('SELECT * FROM app_noa_wallets WHERE user_id = ?', [userId]);
  return rows[0];
}

async function cleanupUser(userId) {
  const [wallets] = await db.query('SELECT wallet_id FROM app_noa_wallets WHERE user_id=?', [userId]);
  const [usage] = await db.query('SELECT usage_date, used_noa FROM app_noa_daily_free_usage WHERE user_id=?', [userId]);
  for (const row of usage) {
    await db.query('UPDATE app_noa_daily_free_global SET used_noa = GREATEST(used_noa - ?, 0) WHERE usage_date = ?',
      [row.used_noa, row.usage_date]);
  }
  await db.query('DELETE FROM app_noa_daily_free_usage WHERE user_id=?', [userId]);
  for (const wallet of wallets) {
    await db.query('DELETE FROM app_noa_transaction_logs WHERE wallet_id=?', [wallet.wallet_id]);
    await db.query('DELETE FROM app_noa_reservations WHERE wallet_id=?', [wallet.wallet_id]);
    await db.query('DELETE FROM app_noa_wallets WHERE wallet_id=?', [wallet.wallet_id]);
  }
  await db.query('DELETE FROM app_users WHERE user_id=?', [userId]);
}

test.before(async (t) => {
  if (!process.env.DATABASE_URL) {
    t.skip('DATABASE_URL is required for Noa integration tests.');
    return;
  }
  try {
    db = new DatabaseClient({ databaseUrl: process.env.DATABASE_URL });
    await db.init();
    await ensureNoaSchema(db);
    const repository = createNoaRepository(db);
    pricing = createNoaPricingService({
      pricingRepository: createNoaPricingRepository(db),
      noaRepository: repository,
      fetchRate: async () => {
        if (nextRate instanceof Error) throw nextRate;
        return { source: 'arzdigital', tomanPerUsd: nextRate, readings: { jsonLd: nextRate, converter: nextRate } };
      },
      logger: quietLogger
    });
    billing = createNoaBillingService({ repository, tokenPricing: pricing });
    pricing.attachBillingService(billing);
    const [[policy]] = await db.query('SELECT * FROM app_noa_pricing_policy WHERE policy_id = 1');
    const [[maxRate]] = await db.query('SELECT COALESCE(MAX(rate_id), 0) AS id FROM app_noa_usd_rates');
    const [pricingRows] = await db.query('SELECT action_key, unit_price, is_active FROM app_noa_pricing_configs');
    const [actionCosts] = await db.query('SELECT action_key, usd_unit_cost, auto_price FROM app_noa_action_costs');
    const free = await billing.getDailyFreeConfig();
    saved = { policy, maxRateId: Number(maxRate.id), pricingRows, actionCosts, free };
    dbAvailable = true;
  } catch (error) {
    t.skip(`Skipping Noa token billing tests: database unreachable (${error.message})`);
  }
});

test.beforeEach(async () => {
  if (!dbAvailable) return;
  // Deterministic baseline for every test: free tier off, token mode, a
  // known rate, gemini-2.5-flash as the fallback model.
  await billing.updateDailyFreeConfig({ dailyFreeNoa: '0', globalCapNoa: '0', adminId: 'noa-test' });
  await db.query("UPDATE app_noa_pricing_policy SET chat_pricing_mode = 'token', markup_percent = '25.0000', fallback_model_key = 'gemini-2.5-flash', manual_rate_locked = 0, max_rate_jump_percent = '10.0000', rate_min_toman = '150000.00', rate_max_toman = '600000.00' WHERE policy_id = 1");
  await db.query("INSERT INTO app_noa_usd_rates (toman_per_usd, source, status, observed_at) VALUES ('271200.00', 'test', 'accepted', CURRENT_TIMESTAMP(6))");
});

test.afterEach(async () => {
  if (!dbAvailable) return;
  for (const userId of [...userIds]) {
    await cleanupUser(userId);
    userIds.delete(userId);
  }
});

test.after(async () => {
  if (!dbAvailable || !db) return;
  const p = saved.policy;
  await db.query(`UPDATE app_noa_pricing_policy SET markup_percent = ?, chat_pricing_mode = ?, fallback_model_key = ?,
      rate_min_toman = ?, rate_max_toman = ?, max_rate_jump_percent = ?, rate_stale_after_minutes = ?, manual_rate_locked = ?
    WHERE policy_id = 1`, [p.markup_percent, p.chat_pricing_mode, p.fallback_model_key, p.rate_min_toman, p.rate_max_toman,
    p.max_rate_jump_percent, p.rate_stale_after_minutes, p.manual_rate_locked]);
  await db.query('DELETE FROM app_noa_usd_rates WHERE rate_id > ?', [saved.maxRateId]);
  for (const row of saved.pricingRows) {
    await db.query('UPDATE app_noa_pricing_configs SET unit_price = ?, is_active = ? WHERE action_key = ?',
      [row.unit_price, row.is_active, row.action_key]);
  }
  for (const row of saved.actionCosts) {
    await db.query('UPDATE app_noa_action_costs SET usd_unit_cost = ?, auto_price = ? WHERE action_key = ?',
      [row.usd_unit_cost, row.auto_price, row.action_key]);
  }
  await billing.updateDailyFreeConfig({
    dailyFreeNoa: saved.free.dailyFree?.value ?? '0',
    globalCapNoa: saved.free.globalCap?.value ?? '0',
    adminId: 'noa-test'
  });
  await db.close();
});

async function noaPerUsd() {
  const rates = await pricing.getTokenRates();
  return rates.noaPerUsd;
}

test('a token turn holds its ceiling and is charged only the cost of every call it made', async (t) => {
  if (!dbAvailable) return t.skip('Database unavailable');
  const userId = await createUser();
  await fund(userId, '100');
  const perUsd = await noaPerUsd();
  const reservation = await reserveChat(userId);
  assert.equal(reservation.pricingMode, 'token');
  // Ceiling: (5000 × 0.30 + 5120 × 2.50) / 1e6 USD.
  const ceilingUsd = 14300n;
  assert.equal(reservation.ceilingNoa, reservation.totalNoa);

  const settled = await billing.settle(reservation.reservationId, { usage: typicalTurn, userId, actorType: 'user', actorId: userId });
  assert.equal(settled.status, 'captured');
  // (3000 × 0.30 + 500 × 2.50 + 900 × 0.10 + 40 × 0.40) / 1e6 × noaPerUsd, rounded up once.
  const perUsdUnits = BigInt(perUsd.replace('.', ''));
  const expected = (2256n * perUsdUnits + 999_999n) / 1_000_000n;
  assert.equal(settled.settledTotalNoa, (Number(expected) / 1e6).toFixed(6));
  assert.equal(settled.uncollectedNoa, '0.000000');
  assert.ok(ceilingUsd > 2256n);

  const wallet = await walletOf(userId);
  assert.equal(String(wallet.reserved_balance), '0.000000');
  assert.equal(String(wallet.available_balance), (100 - Number(expected) / 1e6).toFixed(6));
  assert.equal((await auditNoaLedger(db, { walletId: wallet.wallet_id })).healthy, true);

  const replay = await billing.settle(reservation.reservationId, { usage: typicalTurn });
  assert.equal(replay.replayed, true);
  assert.equal(replay.settledTotalNoa, settled.settledTotalNoa);
});

test('a token reservation cannot be captured whole, only settled or released', async (t) => {
  if (!dbAvailable) return t.skip('Database unavailable');
  const userId = await createUser();
  await fund(userId, '100');
  const reservation = await reserveChat(userId);
  await assert.rejects(billing.capture(reservation.reservationId), { code: 'NOA_TOKEN_RESERVATION_REQUIRES_SETTLE' });
  const released = await billing.release(reservation.reservationId, { reason: 'chat_failed' });
  assert.equal(released.status, 'released');
  const wallet = await walletOf(userId);
  assert.equal(String(wallet.available_balance), '100.000000');
  assert.equal((await auditNoaLedger(db, { walletId: wallet.wallet_id })).healthy, true);
});

test('a small balance still chats: it holds what it has and the excess is written off', async (t) => {
  if (!dbAvailable) return t.skip('Database unavailable');
  const userId = await createUser();
  const perUsd = await noaPerUsd();
  // Minimum turn = (3000 × 0.30 + 600 × 2.50) / 1e6 USD = 0.0024 USD.
  const minimum = Math.ceil(0.0024 * Number(perUsd) * 1e6) / 1e6;
  const balance = (minimum * 1.5).toFixed(6);
  await fund(userId, balance);
  const reservation = await reserveChat(userId);
  assert.equal(reservation.amountNoa, balance);
  const settled = await billing.settle(reservation.reservationId, {
    usage: [{ model: 'gemini-2.5-flash', inputTokens: 5000, outputTokens: 5000 }]
  });
  assert.equal(settled.settledTotalNoa, balance);
  assert.ok(Number(settled.uncollectedNoa) > 0);
  const wallet = await walletOf(userId);
  assert.equal(String(wallet.available_balance), '0.000000');
  assert.equal((await auditNoaLedger(db, { walletId: wallet.wallet_id })).healthy, true);

  const poorUser = await createUser();
  await fund(poorUser, (minimum / 2).toFixed(6));
  await assert.rejects(reserveChat(poorUser), { code: 'NOA_INSUFFICIENT_FUNDS' });
});

test('the daily free allowance pays first and its unused part is returned', async (t) => {
  if (!dbAvailable) return t.skip('Database unavailable');
  await billing.updateDailyFreeConfig({ dailyFreeNoa: '50', globalCapNoa: '100000', adminId: 'noa-test' });
  const userId = await createUser();
  await fund(userId, '1');
  const reservation = await reserveChat(userId);
  assert.ok(Number(reservation.freeNoa) > 0);
  assert.equal(reservation.amountNoa, '0.000000');
  const settled = await billing.settle(reservation.reservationId, { usage: typicalTurn });
  assert.equal(settled.settledFreeNoa, settled.settledTotalNoa);
  assert.equal(settled.settledAmountNoa, '0.000000');
  const [[usage]] = await db.query('SELECT used_noa FROM app_noa_daily_free_usage WHERE user_id = ? AND usage_date = ?',
    [userId, freeUsageDate()]);
  assert.equal(String(usage.used_noa), settled.settledTotalNoa);
  const wallet = await walletOf(userId);
  assert.equal(String(wallet.available_balance), '1.000000');
  assert.equal((await auditNoaLedger(db, { walletId: wallet.wallet_id })).healthy, true);
});

test('shadow mode charges the fixed price and records the token price beside it', async (t) => {
  if (!dbAvailable) return t.skip('Database unavailable');
  await setPolicy({ chatPricingMode: 'shadow' });
  const userId = await createUser();
  await fund(userId, '100');
  const reservation = await reserveChat(userId);
  assert.equal(reservation.pricingMode, 'unit');
  const settled = await billing.settle(reservation.reservationId, { usage: typicalTurn });
  assert.equal(settled.status, 'captured');
  const [[row]] = await db.query('SELECT unit_price_snapshot, shadow_token_amount, usage_snapshot FROM app_noa_reservations WHERE reservation_id = ?',
    [reservation.reservationId]);
  assert.ok(Number(row.shadow_token_amount) > 0);
  const snapshot = typeof row.usage_snapshot === 'string' ? JSON.parse(row.usage_snapshot) : row.usage_snapshot;
  assert.equal(snapshot.mode, 'shadow');
  assert.equal(snapshot.calls, 2);
  const wallet = await walletOf(userId);
  assert.equal(String(wallet.available_balance), (100 - Number(row.unit_price_snapshot)).toFixed(6));
});

test('fixed mode and a missing estimate both keep the unit price', async (t) => {
  if (!dbAvailable) return t.skip('Database unavailable');
  const userId = await createUser();
  await fund(userId, '100');
  const withoutEstimate = await reserveChat(userId, { tokenEstimate: undefined });
  assert.equal(withoutEstimate.pricingMode, 'unit');
  await setPolicy({ chatPricingMode: 'fixed' });
  const fixed = await reserveChat(userId);
  assert.equal(fixed.pricingMode, 'unit');
  const [[row]] = await db.query('SELECT token_noa_per_usd FROM app_noa_reservations WHERE reservation_id = ?', [fixed.reservationId]);
  assert.equal(row.token_noa_per_usd, null);
});

test('rate refresh accepts normal moves, holds big jumps, and rejects nonsense', async (t) => {
  if (!dbAvailable) return t.skip('Database unavailable');
  nextRate = 272000;
  assert.equal((await pricing.refreshRate()).status, 'accepted');
  nextRate = 320000;
  const held = await pricing.refreshRate();
  assert.equal(held.status, 'pending_review');
  assert.equal((await pricing.getCurrentRate()).tomanPerUsd, '272000.00');
  nextRate = 2712000;
  assert.equal((await pricing.refreshRate()).status, 'rejected');
  nextRate = Object.assign(new Error('down'), { code: 'RATE_SOURCE_UNREACHABLE' });
  assert.deepEqual((await pricing.refreshRate()).status, 'failed');

  const accepted = await pricing.reviewRate({ rateId: held.rateId, decision: 'accept', adminId: 'noa-test' });
  assert.equal(accepted.status, 'accepted');
  assert.equal((await pricing.getCurrentRate()).tomanPerUsd, '320000.00');
  await assert.rejects(pricing.reviewRate({ rateId: held.rateId, decision: 'accept', adminId: 'noa-test' }),
    { code: 'NOA_USD_RATE_ALREADY_REVIEWED' });

  const manual = await pricing.setManualRate({ tomanPerUsd: '275000', adminId: 'noa-test', lock: true });
  assert.equal(manual.source, 'manual');
  assert.equal((await pricing.refreshRate()).status, 'skipped');
  await setPolicy({ manualRateLocked: false });
  await assert.rejects(pricing.setManualRate({ tomanPerUsd: '27500', adminId: 'noa-test' }), { code: 'NOA_USD_RATE_OUT_OF_BOUNDS' });
});

test('a unit price follows its dollar cost, the live rate and the markup', async (t) => {
  if (!dbAvailable) return t.skip('Database unavailable');
  const costRow = (await pricing.listActionCosts()).find((row) => row.actionKey === 'image_generation');
  await pricing.updateActionCost({ actionKey: 'image_generation', usdUnitCost: '0.039', autoPrice: true, adminId: 'noa-test', expectedVersion: costRow.version });
  const rates = await pricing.getTokenRates();
  const expected = (Math.ceil(0.039 * Number(rates.noaPerUsd) * 1e6) / 1e6).toFixed(6);
  const config = await billing.getConfig();
  assert.equal(config.prices.image_generation, expected);
  assert.equal(computeNoaPerUsd({ tomanPerUsd: rates.tomanPerUsd, markupPercent: '25', tomanPerNoa: rates.tomanPerNoa }), rates.noaPerUsd);

  // A markup change reprices it again.
  await setPolicy({ markupPercent: '30' });
  const repriced = await billing.getConfig();
  assert.ok(Number(repriced.prices.image_generation) > Number(expected));
});
