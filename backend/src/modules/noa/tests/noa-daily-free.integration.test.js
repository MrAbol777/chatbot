'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../../../../.env') });

const { DatabaseClient } = require('../../../repositories/DatabaseClient');
const { createNoaBillingService, freeUsageDate } = require('../noa-billing.service');
const { auditNoaLedger } = require('../noa-ledger-integrity.service');
const { createNoaRepository } = require('../noa.repository');
const { ensureNoaSchema } = require('../noa.schema');

let db;
let billing;
let dbAvailable = false;
let originalConfig = null;
let originalChatPrice = null;
const userIds = new Set();

const fixtureId = (prefix) => `${prefix}-${crypto.randomUUID()}`;

async function createUser() {
  const userId = fixtureId('noa-free');
  userIds.add(userId);
  await db.query(
    'INSERT INTO app_users (user_id,name,age,registered_at) VALUES (?,?,?,NOW())',
    [userId, 'Noa Daily Free Test', 20]
  );
  return userId;
}

async function fund(userId, amountNoa) {
  await billing.credit({
    userId,
    amountNoa,
    entryType: 'test_credit',
    referenceType: 'test_fixture',
    referenceId: fixtureId('credit'),
    idempotencyKey: fixtureId('credit-key'),
    payloadHash: { amountNoa },
    actorType: 'system',
    actorId: 'noa-test'
  });
}

const reserveChat = (userId, number, actionKey = 'text_chat') => billing.reserve({
  userId,
  actionKey,
  quantity: '1',
  idempotencyKey: fixtureId(`reserve-${number}`),
  payloadHash: { number },
  referenceType: 'chat_turn',
  referenceId: fixtureId(`turn-${number}`),
  expiresAt: new Date(Date.now() + 60_000)
});

async function setFreeConfig(dailyFreeNoa, globalCapNoa) {
  return billing.updateDailyFreeConfig({
    dailyFreeNoa,
    globalCapNoa,
    adminId: 'noa-test'
  });
}

async function cleanupUser(userId) {
  const [wallets] = await db.query('SELECT wallet_id FROM app_noa_wallets WHERE user_id=?', [userId]);
  const [usage] = await db.query(
    'SELECT usage_date, used_noa FROM app_noa_daily_free_usage WHERE user_id=?',
    [userId]
  );
  for (const row of usage) {
    await db.query(
      'UPDATE app_noa_daily_free_global SET used_noa = GREATEST(used_noa - ?, 0) WHERE usage_date = ?',
      [row.used_noa, row.usage_date]
    );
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
    billing = createNoaBillingService({ repository: createNoaRepository(db) });
    originalConfig = await billing.getDailyFreeConfig();
    // The allowance arithmetic below is written for a 0.12 Noa message; a fresh
    // database seeds the 1,000-toman unit (1.2 Noa), so pin the price here.
    const [[chatPrice]] = await db.query("SELECT unit_price FROM app_noa_pricing_configs WHERE action_key = 'text_chat'");
    originalChatPrice = String(chatPrice.unit_price);
    await db.query("UPDATE app_noa_pricing_configs SET unit_price = '0.120000' WHERE action_key = 'text_chat'");
    dbAvailable = true;
  } catch (err) {
    t.skip(`Skipping Noa integration tests: database unreachable (${err.message})`);
  }
});

test.afterEach(async () => {
  if (!dbAvailable) return;
  for (const userId of [...userIds]) {
    await cleanupUser(userId);
    userIds.delete(userId);
  }
  if (originalConfig) {
    await setFreeConfig(originalConfig.dailyFree.value, originalConfig.globalCap.value);
  }
});

test.after(async () => {
  if (dbAvailable && originalChatPrice) {
    await db.query("UPDATE app_noa_pricing_configs SET unit_price = ? WHERE action_key = 'text_chat'", [originalChatPrice]);
  }
  if (db?.pool) await db.pool.end();
});

test('the daily free allowance is spent exactly and two racing reservations cannot overspend it', async (t) => {
  if (!dbAvailable) return t.skip('Database unavailable');
  await setFreeConfig('0.6', '600');
  const userId = await createUser();
  // Create the wallet first so the race below is about the allowance only.
  await billing.getBalance(userId);
  const date = freeUsageDate();

  // 0.6 / 0.12 = exactly five free messages, then the wallet (empty) decides.
  const fulfilled = [];
  for (let index = 0; index < 5; index += 1) {
    fulfilled.push(await reserveChat(userId, index));
  }
  assert.ok(fulfilled.every((item) => item.freeNoa === '0.120000' && item.amountNoa === '0.000000'));
  await assert.rejects(reserveChat(userId, 'sixth'), { code: 'NOA_INSUFFICIENT_FUNDS' });

  const [[usage]] = await db.query(
    'SELECT used_noa FROM app_noa_daily_free_usage WHERE user_id=? AND usage_date=?',
    [userId, date]
  );
  assert.equal(String(usage.used_noa), '0.600000');

  for (const item of fulfilled) {
    await billing.capture(item.reservationId, { actorType: 'system', actorId: 'noa-test' });
  }
  const wallet = await billing.getBalance(userId);
  assert.equal(wallet.availableNoa, '0.000000');
  assert.equal(wallet.reservedNoa, '0.000000');

  const status = await billing.getDailyFreeStatus(userId);
  assert.equal(status.remainingNoa, '0.000000');
  assert.equal(status.usedNoa, '0.600000');

  const [[walletRow]] = await db.query('SELECT wallet_id FROM app_noa_wallets WHERE user_id=?', [userId]);
  const audit = await auditNoaLedger(db, { walletId: walletRow.wallet_id });
  assert.equal(audit.healthy, true, JSON.stringify(audit.wallets[0].issues));

  // One message of allowance left for two simultaneous requests: exactly one wins.
  await setFreeConfig('0.72', '600');
  const racers = await Promise.allSettled([reserveChat(userId, 'race-1'), reserveChat(userId, 'race-2')]);
  assert.equal(racers.filter((item) => item.status === 'fulfilled').length, 1);
  const lost = racers.find((item) => item.status === 'rejected');
  assert.equal(lost.reason.code, 'NOA_INSUFFICIENT_FUNDS');
  assert.equal((await billing.getDailyFreeStatus(userId)).usedNoa, '0.720000');
});

test('many simultaneous reservations by one user neither deadlock nor overspend', async (t) => {
  if (!dbAvailable) return t.skip('Database unavailable');
  await setFreeConfig('0', '600');
  const paidUser = await createUser();
  await fund(paidUser, '10');
  const paid = await Promise.allSettled(
    Array.from({ length: 8 }, (_unused, index) => reserveChat(paidUser, `paid-${index}`))
  );
  assert.deepEqual(
    paid.filter((item) => item.status === 'rejected').map((item) => item.reason.code || item.reason.message),
    [],
    'every paid reservation succeeds'
  );
  assert.equal((await billing.getBalance(paidUser)).reservedNoa, '0.960000');

  await setFreeConfig('0.6', '600');
  const freeUser = await createUser();
  await billing.getBalance(freeUser);
  const free = await Promise.allSettled(
    Array.from({ length: 8 }, (_unused, index) => reserveChat(freeUser, `free-${index}`))
  );
  const fulfilled = free.filter((item) => item.status === 'fulfilled');
  const rejected = free.filter((item) => item.status === 'rejected');
  assert.equal(fulfilled.length, 5, 'exactly five messages fit in 0.6 Noa');
  assert.ok(rejected.every((item) => item.reason.code === 'NOA_INSUFFICIENT_FUNDS'));
  assert.equal((await billing.getDailyFreeStatus(freeUser)).usedNoa, '0.600000');
});

test('releasing a free reservation refunds the allowance and a mixed one splits the price', async (t) => {
  if (!dbAvailable) return t.skip('Database unavailable');
  await setFreeConfig('0.2', '600');
  const userId = await createUser();
  await fund(userId, '1');

  const first = await reserveChat(userId, 'a');
  assert.equal(first.freeNoa, '0.120000');
  await billing.release(first.reservationId, { reason: 'provider_failure', actorType: 'system', actorId: 'noa-test' });
  assert.equal((await billing.getDailyFreeStatus(userId)).usedNoa, '0.000000');

  const second = await reserveChat(userId, 'b');
  const third = await reserveChat(userId, 'c');
  assert.equal(second.freeNoa, '0.120000');
  assert.equal(third.freeNoa, '0.080000');
  assert.equal(third.amountNoa, '0.040000');
  assert.equal(third.totalNoa, '0.120000');

  const wallet = await billing.getBalance(userId);
  assert.equal(wallet.availableNoa, '0.960000');
  assert.equal(wallet.reservedNoa, '0.040000');

  await billing.capture(second.reservationId, { actorType: 'system', actorId: 'noa-test' });
  await billing.capture(third.reservationId, { actorType: 'system', actorId: 'noa-test' });
  const audit = await auditNoaLedger(db, { walletId: (await db.query(
    'SELECT wallet_id FROM app_noa_wallets WHERE user_id=?', [userId]
  ))[0][0].wallet_id });
  assert.equal(audit.healthy, true, JSON.stringify(audit.wallets[0].issues));
});

test('an admin can switch the free tier off with zero and generation is never free', async (t) => {
  if (!dbAvailable) return t.skip('Database unavailable');
  const off = await setFreeConfig('0', '600');
  assert.equal(off.dailyFree.value, '0.000000');
  const userId = await createUser();
  await assert.rejects(reserveChat(userId, 'off'), { code: 'NOA_INSUFFICIENT_FUNDS' });
  assert.equal((await billing.getDailyFreeStatus(userId)).enabled, false);

  await setFreeConfig('0.6', '600');
  await assert.rejects(
    reserveChat(userId, 'image', 'image_generation'),
    { code: 'NOA_INSUFFICIENT_FUNDS' }
  );
  const [[usage]] = await db.query(
    'SELECT COUNT(*) AS total FROM app_noa_daily_free_usage WHERE user_id=?',
    [userId]
  );
  assert.equal(Number(usage.total), 0);
});
