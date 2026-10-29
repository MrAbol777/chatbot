'use strict';

// One-time conversion from the 10,000-toman Noa (unit 1) to the 1,000-toman
// Noa (unit 2). Every Noa amount becomes ten times larger, so no user, price or
// pending top-up gains or loses value:
//
//   wallets            available × 10 (negative admin balances too), logged
//                      per wallet as a 'unit_conversion' ledger entry
//   prices             unit_price × 10
//   daily free         allowance, global cap and today's usage × 10
//   toman_per_noa      ÷ 10 (10,000 → 1,000)
//   pending receipts   exchange_rate_snapshot ÷ 10, so the toman already paid
//                      converts to ten times as many Noa
//
// Historical ledger entries and settled reservations keep their original
// amounts; the conversion entry bridges each wallet's balance chain. Open
// reservations must be settled first, so the conversion refuses to run while
// any reservation is still 'reserved'.

const { createHash, randomUUID } = require('node:crypto');
const { formatFixed, parseFixed } = require('./fixed-point');
const { NOA_SCALE } = require('./noa.constants');

const FROM_UNIT = 1;
const TO_UNIT = 2;
const FACTOR = 10n;
const ACTOR_ID = 'system:noa-unit-conversion';
const MARKER_KEY = 'noa_unit_version';

const units = (value) => parseFixed(String(value), { scale: NOA_SCALE, allowNegative: true, allowZero: true, maxIntegerDigits: 18 }).units;
const noa = (value) => formatFixed(value, NOA_SCALE);
const sha256 = (value) => createHash('sha256').update(value).digest();

async function readMarker(connection, forUpdate = false) {
  const [rows] = await connection.query(
    `SELECT decimal_value FROM app_noa_settings WHERE setting_key = ? LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
    [MARKER_KEY]
  );
  return rows[0] ? Number(rows[0].decimal_value) : null;
}

async function collectPlan(connection, lock) {
  const suffix = lock ? ' FOR UPDATE' : '';
  const [wallets] = await connection.query(
    `SELECT wallet_id, user_id, available_balance, reserved_balance FROM app_noa_wallets ORDER BY wallet_id${suffix}`
  );
  const [[openReservations]] = await connection.query(
    "SELECT COUNT(*) AS count FROM app_noa_reservations WHERE status = 'reserved'"
  );
  const [prices] = await connection.query(
    `SELECT action_key, unit_price, version FROM app_noa_pricing_configs ORDER BY action_key${suffix}`
  );
  const [settings] = await connection.query(
    `SELECT setting_key, decimal_value, version FROM app_noa_settings
      WHERE setting_key IN ('toman_per_noa', 'daily_free_noa', 'daily_free_global_cap_noa')
      ORDER BY setting_key${suffix}`
  );
  const [pendingReceipts] = await connection.query(
    `SELECT receipt_id, exchange_rate_snapshot FROM app_noa_receipts
      WHERE status = 'pending' ORDER BY receipt_id${suffix}`
  );
  const totals = wallets.reduce((sum, wallet) => ({
    available: sum.available + units(wallet.available_balance),
    reserved: sum.reserved + units(wallet.reserved_balance)
  }), { available: 0n, reserved: 0n });
  return {
    wallets,
    openReservations: Number(openReservations.count),
    prices,
    settings,
    pendingReceipts,
    summary: {
      wallets: wallets.length,
      walletsWithBalance: wallets.filter((wallet) => units(wallet.available_balance) !== 0n).length,
      availableNoaBefore: noa(totals.available),
      availableNoaAfter: noa(totals.available * FACTOR),
      reservedNoa: noa(totals.reserved),
      openReservations: Number(openReservations.count),
      pendingReceipts: pendingReceipts.length,
      prices: prices.map((row) => ({ actionKey: row.action_key, from: noa(units(row.unit_price)), to: noa(units(row.unit_price) * FACTOR) })),
      settings: settings.map((row) => ({
        settingKey: row.setting_key,
        from: noa(units(row.decimal_value)),
        to: row.setting_key === 'toman_per_noa' ? noa(units(row.decimal_value) / FACTOR) : noa(units(row.decimal_value) * FACTOR)
      }))
    }
  };
}

// Read-only: what the conversion would do. Never writes.
async function planNoaUnitConversion(db) {
  const connection = await db.getConnection();
  try {
    await connection.query('START TRANSACTION READ ONLY');
    const unitVersion = await readMarker(connection);
    const plan = await collectPlan(connection, false);
    const blockers = [];
    if (unitVersion !== FROM_UNIT) blockers.push(unitVersion === TO_UNIT ? 'ALREADY_CONVERTED' : 'UNKNOWN_UNIT_VERSION');
    if (plan.openReservations > 0) blockers.push('OPEN_RESERVATIONS');
    const tomanPerNoa = plan.settings.find((row) => row.setting_key === 'toman_per_noa');
    if (tomanPerNoa && units(tomanPerNoa.decimal_value) % FACTOR !== 0n) blockers.push('TOMAN_RATE_NOT_DIVISIBLE');
    return { unitVersion, ready: blockers.length === 0, blockers, ...plan.summary };
  } finally {
    try { await connection.rollback(); } catch { /* keep the original error */ }
    connection.release();
  }
}

// Applies the conversion in one transaction. `beforeApply(snapshot)` runs after
// every affected row is locked and before anything changes, so the caller can
// persist a pre-conversion snapshot.
async function applyNoaUnitConversion(db, { beforeApply } = {}) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const unitVersion = await readMarker(connection, true);
    if (unitVersion === TO_UNIT) {
      await connection.rollback();
      return { converted: false, reason: 'ALREADY_CONVERTED' };
    }
    if (unitVersion !== FROM_UNIT) throw Object.assign(new Error('Unknown Noa unit version.'), { code: 'NOA_UNIT_VERSION_UNKNOWN' });
    const plan = await collectPlan(connection, true);
    if (plan.openReservations > 0) {
      throw Object.assign(new Error('Settle or release every open reservation before converting.'), {
        code: 'NOA_UNIT_CONVERSION_OPEN_RESERVATIONS', openReservations: plan.openReservations
      });
    }
    if (beforeApply) await beforeApply({ recordedAt: new Date().toISOString(), ...plan });

    let walletsConverted = 0;
    for (const wallet of plan.wallets) {
      const before = units(wallet.available_balance);
      const reserved = units(wallet.reserved_balance);
      if (reserved !== 0n) throw Object.assign(new Error('A wallet still holds reserved Noa.'), { code: 'NOA_UNIT_CONVERSION_RESERVED_BALANCE' });
      if (before === 0n) continue;
      const after = before * FACTOR;
      const delta = after - before;
      await connection.query(
        `UPDATE app_noa_wallets SET available_balance = ?, version = version + 1, updated_at = CURRENT_TIMESTAMP(6)
          WHERE wallet_id = ?`,
        [noa(after), wallet.wallet_id]
      );
      const referenceId = `unit:${FROM_UNIT}->${TO_UNIT}:wallet:${wallet.wallet_id}`;
      await connection.query(
        `INSERT INTO app_noa_transaction_logs
          (transaction_id, wallet_id, reservation_id, entry_type, amount, available_delta, reserved_delta,
           available_before, available_after, reserved_before, reserved_after, action_key, reference_type,
           reference_id, idempotency_key_hash, payload_hash, actor_type, actor_id, metadata, created_at)
         VALUES (?, ?, NULL, 'unit_conversion', ?, ?, '0.000000', ?, ?, '0.000000', '0.000000', NULL,
                 'noa_unit_conversion', ?, ?, ?, 'system', ?, ?, CURRENT_TIMESTAMP(6))`,
        [
          randomUUID(), wallet.wallet_id, noa(delta < 0n ? -delta : delta), noa(delta), noa(before), noa(after),
          referenceId, sha256(referenceId), sha256(`${referenceId}:${noa(before)}`), ACTOR_ID,
          JSON.stringify({ fromUnit: FROM_UNIT, toUnit: TO_UNIT, tomanPerNoaBefore: '10000', tomanPerNoaAfter: '1000', factor: 10 })
        ]
      );
      walletsConverted += 1;
    }

    await connection.query(
      `UPDATE app_noa_pricing_configs SET unit_price = unit_price * 10, version = version + 1,
              updated_by_admin_id = ?, updated_at = CURRENT_TIMESTAMP(6)`,
      [ACTOR_ID]
    );
    await connection.query(
      `UPDATE app_noa_settings
          SET decimal_value = CASE WHEN setting_key = 'toman_per_noa' THEN decimal_value / 10 ELSE decimal_value * 10 END,
              version = version + 1, updated_by_admin_id = ?, updated_at = CURRENT_TIMESTAMP(6)
        WHERE setting_key IN ('toman_per_noa', 'daily_free_noa', 'daily_free_global_cap_noa')`,
      [ACTOR_ID]
    );
    await connection.query('UPDATE app_noa_daily_free_usage SET used_noa = used_noa * 10');
    await connection.query('UPDATE app_noa_daily_free_global SET used_noa = used_noa * 10');
    const [receipts] = await connection.query(
      `UPDATE app_noa_receipts SET exchange_rate_snapshot = exchange_rate_snapshot / 10,
              calculated_noa = CASE WHEN calculated_noa IS NULL THEN NULL ELSE calculated_noa * 10 END,
              updated_at = CURRENT_TIMESTAMP(6)
        WHERE status = 'pending' AND exchange_rate_snapshot IS NOT NULL`
    );
    await connection.query(
      `UPDATE app_noa_settings SET decimal_value = ?, version = version + 1, updated_by_admin_id = ?,
              updated_at = CURRENT_TIMESTAMP(6)
        WHERE setting_key = ?`,
      [`${TO_UNIT}.000000`, ACTOR_ID, MARKER_KEY]
    );
    await connection.commit();
    return {
      converted: true,
      walletsConverted,
      pricesConverted: plan.prices.length,
      pendingReceiptsConverted: Number(receipts?.affectedRows || 0),
      summary: plan.summary
    };
  } catch (error) {
    try { await connection.rollback(); } catch { /* keep the original error */ }
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { applyNoaUnitConversion, planNoaUnitConversion };
