'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createNoaBillingService,
  freeUsageDate,
  nextFreeResetAt
} = require('../noa-billing.service');
const { analyzeWalletLedger } = require('../noa-ledger-integrity.service');

const U = (value) => BigInt(Math.round(Number(value) * 1e6));
const S = (units) => {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  return `${negative ? '-' : ''}${abs / 1000000n}.${String(abs % 1000000n).padStart(6, '0')}`;
};

// A small in-memory stand-in for the Noa repository. It models only what the
// reserve / capture / release / free-allowance paths touch.
function createFakeRepository({ balance = '0', daily = '0.6', cap = '600', date } = {}) {
  const state = {
    wallets: new Map(),
    reservations: new Map(),
    logs: [],
    userUsed: new Map(),
    globalUsed: new Map(),
    settings: new Map([
      ['daily_free_noa', { setting_key: 'daily_free_noa', decimal_value: S(U(daily)), is_active: 1, version: 1 }],
      ['daily_free_global_cap_noa', { setting_key: 'daily_free_global_cap_noa', decimal_value: S(U(cap)), is_active: 1, version: 1 }]
    ]),
    pricing: {
      text_chat: { action_key: 'text_chat', unit: 'message', unit_price: '0.120000', is_active: 1, version: 1 },
      image_understanding: { action_key: 'image_understanding', unit: 'image', unit_price: '0.120000', is_active: 1, version: 1 },
      image_generation: { action_key: 'image_generation', unit: 'image', unit_price: '1.700000', is_active: 1, version: 1 }
    }
  };
  const today = () => date || freeUsageDate();
  const walletFor = (userId) => {
    if (!state.wallets.has(userId)) {
      state.wallets.set(userId, {
        wallet_id: state.wallets.size + 1,
        user_id: userId,
        available_balance: S(U(balance)),
        reserved_balance: '0.000000',
        version: 0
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
    async getWalletById(walletId) {
      return [...state.wallets.values()].find((wallet) => wallet.wallet_id === walletId) || null;
    },
    async findReservationByIdempotency(walletId, hash) {
      return [...state.reservations.values()].find(
        (row) => row.wallet_id === walletId && row.idempotency_key_hash.equals(hash)
      ) || null;
    },
    async findReservationLocator(id) {
      const row = state.reservations.get(id);
      return row ? { reservation_id: id, wallet_id: row.wallet_id } : null;
    },
    async findReservationById(id) { return state.reservations.get(id) || null; },
    async getPricing(actionKey) { return state.pricing[actionKey] || null; },
    async getSetting(key) { return state.settings.get(key) || null; },
    async lockDailyFreeUsed(userId, usageDate) {
      return S(state.userUsed.get(`${userId}|${usageDate}`) || 0n);
    },
    async lockDailyFreeGlobalUsed(usageDate) {
      return S(state.globalUsed.get(usageDate) || 0n);
    },
    async addDailyFreeUsed(userId, usageDate, amount) {
      const key = `${userId}|${usageDate}`;
      state.userUsed.set(key, (state.userUsed.get(key) || 0n) + U(amount));
      state.globalUsed.set(usageDate, (state.globalUsed.get(usageDate) || 0n) + U(amount));
    },
    async refundDailyFreeUsed(userId, usageDate, amount) {
      const key = `${userId}|${usageDate}`;
      const floor = (value) => (value < 0n ? 0n : value);
      state.userUsed.set(key, floor((state.userUsed.get(key) || 0n) - U(amount)));
      state.globalUsed.set(usageDate, floor((state.globalUsed.get(usageDate) || 0n) - U(amount)));
    },
    async readDailyFreeUsed(userId, usageDate) {
      return {
        userUsed: S(state.userUsed.get(`${userId}|${usageDate}`) || 0n),
        globalUsed: S(state.globalUsed.get(usageDate) || 0n)
      };
    },
    async updateSetting({ settingKey, decimalValue, currentVersion }) {
      const row = state.settings.get(settingKey);
      if (!row || row.version !== currentVersion) return false;
      row.decimal_value = decimalValue;
      row.version += 1;
      return true;
    },
    async reserveWallet(walletId, amount) {
      const wallet = await repository.getWalletById(walletId);
      if (U(wallet.available_balance) < U(amount)) return false;
      adjust(wallet, -U(amount), U(amount));
      return true;
    },
    async captureWallet(walletId, amount) {
      const wallet = await repository.getWalletById(walletId);
      if (U(wallet.reserved_balance) < U(amount)) return false;
      adjust(wallet, 0n, -U(amount));
      return true;
    },
    async releaseWallet(walletId, amount) {
      const wallet = await repository.getWalletById(walletId);
      if (U(wallet.reserved_balance) < U(amount)) return false;
      adjust(wallet, U(amount), -U(amount));
      return true;
    },
    async insertReservation(record) {
      state.reservations.set(record.reservationId, {
        reservation_id: record.reservationId,
        wallet_id: record.walletId,
        user_id: record.userId,
        action_key: record.actionKey,
        unit: record.unit,
        quantity: record.quantity,
        unit_price_snapshot: record.unitPrice,
        pricing_version: record.pricingVersion,
        amount: record.amount,
        free_amount: record.freeAmount,
        free_usage_date: record.freeUsageDate,
        idempotency_key_hash: record.idempotencyHash,
        payload_hash: record.payloadHash,
        reference_type: record.referenceType,
        reference_id: record.referenceId,
        status: 'reserved',
        expires_at: record.expiresAt
      });
    },
    async transitionReservation(id, from, to, reason) {
      const row = state.reservations.get(id);
      if (!row || row.status !== from) return false;
      row.status = to;
      row.release_reason = to === 'released' ? reason : null;
      return true;
    },
    async insertLog(record) { state.logs.push(record); }
  };
  return repository;
}

let counter = 0;
const reserveChat = (service, userId, actionKey = 'text_chat', extra = {}) => {
  counter += 1;
  return service.reserve({
    userId,
    actionKey,
    quantity: extra.quantity ?? '1',
    idempotencyKey: `key-${counter}`,
    payloadHash: { n: counter },
    referenceType: 'chat_turn',
    referenceId: `ref-${counter}`
  });
};

test('daily free allowance covers messages without touching the wallet', async () => {
  const repo = createFakeRepository({ balance: '0' });
  const service = createNoaBillingService({ repository: repo });

  for (let index = 0; index < 5; index += 1) {
    const reservation = await reserveChat(service, 'u1');
    assert.equal(reservation.amountNoa, '0.000000');
    assert.equal(reservation.freeNoa, '0.120000');
    assert.equal(reservation.totalNoa, '0.120000');
    await service.capture(reservation.reservationId);
  }
  assert.equal(repo.state.wallets.get('u1').available_balance, '0.000000');

  // The sixth message is out of free allowance and the wallet is empty.
  await assert.rejects(reserveChat(service, 'u1'), { code: 'NOA_INSUFFICIENT_FUNDS' });

  const status = await service.getDailyFreeStatus('u1');
  assert.equal(status.enabled, true);
  assert.equal(status.remainingNoa, '0.000000');
  assert.equal(status.usedNoa, '0.600000');
});

test('a message past the allowance is charged from the wallet and a mixed one is split', async () => {
  const repo = createFakeRepository({ balance: '1', daily: '0.2' });
  const service = createNoaBillingService({ repository: repo });

  const first = await reserveChat(service, 'u1');
  assert.equal(first.freeNoa, '0.120000');
  await service.capture(first.reservationId);

  // Only 0.08 of free allowance is left, so 0.04 comes from the wallet.
  const second = await reserveChat(service, 'u1');
  assert.equal(second.freeNoa, '0.080000');
  assert.equal(second.amountNoa, '0.040000');
  assert.equal(second.totalNoa, '0.120000');
  const wallet = repo.state.wallets.get('u1');
  assert.equal(wallet.available_balance, '0.960000');
  assert.equal(wallet.reserved_balance, '0.040000');
  await service.capture(second.reservationId);

  const third = await reserveChat(service, 'u1');
  assert.equal(third.freeNoa, '0.000000');
  assert.equal(third.amountNoa, '0.120000');
});

test('releasing a reservation gives the free allowance back', async () => {
  const repo = createFakeRepository({ balance: '0' });
  const service = createNoaBillingService({ repository: repo });

  const reservation = await reserveChat(service, 'u1');
  assert.equal((await service.getDailyFreeStatus('u1')).usedNoa, '0.120000');

  const released = await service.release(reservation.reservationId, { reason: 'provider_failure' });
  assert.equal(released.status, 'released');
  assert.equal((await service.getDailyFreeStatus('u1')).usedNoa, '0.000000');
  assert.equal(repo.state.globalUsed.get(freeUsageDate()), 0n);

  // Releasing again is a replay and must not refund twice.
  await service.release(reservation.reservationId, { reason: 'provider_failure' });
  assert.equal(repo.state.userUsed.get(`u1|${freeUsageDate()}`), 0n);
});

test('a failed funds check does not consume any free allowance', async () => {
  const repo = createFakeRepository({ balance: '0', daily: '0.05' });
  const service = createNoaBillingService({ repository: repo });

  await assert.rejects(reserveChat(service, 'u1'), { code: 'NOA_INSUFFICIENT_FUNDS' });
  assert.equal(repo.state.userUsed.size, 0);
  assert.equal(repo.state.globalUsed.size, 0);
});

test('generation actions are never free', async () => {
  const repo = createFakeRepository({ balance: '0' });
  const service = createNoaBillingService({ repository: repo });
  await assert.rejects(
    reserveChat(service, 'u1', 'image_generation'),
    { code: 'NOA_INSUFFICIENT_FUNDS' }
  );

  const funded = createFakeRepository({ balance: '5' });
  const paid = createNoaBillingService({ repository: funded });
  const reservation = await reserveChat(paid, 'u1', 'image_generation');
  assert.equal(reservation.freeNoa, '0.000000');
  assert.equal(reservation.amountNoa, '1.700000');
});

test('image understanding draws on the free allowance per image', async () => {
  const repo = createFakeRepository({ balance: '0' });
  const service = createNoaBillingService({ repository: repo });
  const reservation = await reserveChat(service, 'u1', 'image_understanding', { quantity: '2' });
  assert.equal(reservation.totalNoa, '0.240000');
  assert.equal(reservation.freeNoa, '0.240000');
  assert.equal(reservation.amountNoa, '0.000000');
});

test('the global cap stops free usage for everyone once it is reached', async () => {
  const repo = createFakeRepository({ balance: '0', daily: '0.6', cap: '0.12' });
  const service = createNoaBillingService({ repository: repo });

  const first = await reserveChat(service, 'u1');
  assert.equal(first.freeNoa, '0.120000');
  await assert.rejects(reserveChat(service, 'u2'), { code: 'NOA_INSUFFICIENT_FUNDS' });

  const status = await service.getDailyFreeStatus('u2');
  assert.equal(status.globalCapReached, true);
  assert.equal(status.remainingNoa, '0.000000');
});

test('a zero allowance or zero cap disables the free tier', async () => {
  for (const options of [{ daily: '0' }, { cap: '0' }]) {
    const repo = createFakeRepository({ balance: '0', ...options });
    const service = createNoaBillingService({ repository: repo });
    await assert.rejects(reserveChat(service, 'u1'), { code: 'NOA_INSUFFICIENT_FUNDS' });
    assert.equal((await service.getDailyFreeStatus('u1')).enabled, false);
  }
});

test('admin can change the allowance and a stale version is rejected', async () => {
  const repo = createFakeRepository({ balance: '0' });
  const service = createNoaBillingService({ repository: repo });

  const updated = await service.updateDailyFreeConfig({
    dailyFreeNoa: '1.2',
    expectedVersion: 1,
    adminId: 'admin-1'
  });
  assert.equal(updated.dailyFree.value, '1.200000');
  assert.equal(updated.dailyFree.version, 2);
  assert.equal(updated.globalCap.value, '600.000000');

  await assert.rejects(
    service.updateDailyFreeConfig({ dailyFreeNoa: '2', expectedVersion: 1, adminId: 'admin-1' }),
    { code: 'NOA_VERSION_CONFLICT' }
  );
  await assert.rejects(
    service.updateDailyFreeConfig({ dailyFreeNoa: '-1', adminId: 'admin-1' }),
    { code: 'NOA_INVALID_DECIMAL' }
  );
  await assert.rejects(
    service.updateDailyFreeConfig({ dailyFreeNoa: '1000001', adminId: 'admin-1' }),
    { code: 'NOA_DAILY_FREE_OUT_OF_RANGE' }
  );
  await assert.rejects(
    service.updateDailyFreeConfig({ adminId: 'admin-1' }),
    { code: 'NOA_DAILY_FREE_NOTHING_TO_UPDATE' }
  );

  // The new value takes effect immediately: 1.2 allows ten messages.
  for (let index = 0; index < 10; index += 1) {
    await reserveChat(service, 'u1');
  }
  await assert.rejects(reserveChat(service, 'u1'), { code: 'NOA_INSUFFICIENT_FUNDS' });
});

test('the free allowance resets at midnight Tehran time', () => {
  // 2026-10-28 20:29Z is 23:59 in Tehran (UTC+03:30), 20:30Z is the next day.
  assert.equal(freeUsageDate(new Date('2026-10-28T20:29:59Z')), '2026-10-28');
  assert.equal(freeUsageDate(new Date('2026-10-28T20:30:00Z')), '2026-10-29');
  assert.equal(nextFreeResetAt(new Date('2026-10-28T12:00:00Z')), '2026-10-28T20:30:00.000Z');
});

test('a fully free reservation keeps the wallet ledger healthy', async () => {
  const repo = createFakeRepository({ balance: '0' });
  const service = createNoaBillingService({ repository: repo });
  const reservation = await reserveChat(service, 'u1');
  await service.capture(reservation.reservationId);

  const wallet = repo.state.wallets.get('u1');
  const logs = repo.state.logs.map((log, index) => ({
    transaction_id: `t${index}`,
    wallet_id: wallet.wallet_id,
    reservation_id: log.reservationId,
    entry_type: log.entryType,
    amount: log.amount,
    available_delta: log.availableDelta,
    reserved_delta: log.reservedDelta,
    available_before: log.availableBefore,
    available_after: log.availableAfter,
    reserved_before: log.reservedBefore,
    reserved_after: log.reservedAfter
  }));
  assert.equal(logs.length, 2);
  const analysis = analyzeWalletLedger({
    wallet,
    logs,
    reservations: [...repo.state.reservations.values()]
  });
  assert.deepEqual(analysis.issues, []);
  assert.equal(analysis.healthy, true);
});

test('the public daily-free view shows only whether it exists and its size', async () => {
  const service = createNoaBillingService({ repository: createFakeRepository({ daily: '0.6', cap: '600' }) });
  const view = await service.getPublicDailyFree();
  assert.deepEqual(view, { enabled: true, dailyNoa: '0.600000', eligibleActions: ['text_chat', 'image_understanding'] });
});

test('the public daily-free view is disabled when the global cap is zero', async () => {
  const service = createNoaBillingService({ repository: createFakeRepository({ daily: '0.6', cap: '0' }) });
  assert.deepEqual(await service.getPublicDailyFree(), { enabled: false, dailyNoa: '0', eligibleActions: [] });
});
