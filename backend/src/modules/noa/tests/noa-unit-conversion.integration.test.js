'use strict';

process.env.NODE_ENV = 'test';

// Runs the 10,000 → 1,000 toman Noa conversion against its own throw-away
// database (created next to DATABASE_URL's database and dropped afterwards),
// because the conversion changes every wallet and global price.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '../../../../.env') });

const { DatabaseClient } = require('../../../repositories/DatabaseClient');
const { createNoaBillingService } = require('../noa-billing.service');
const { auditNoaLedger } = require('../noa-ledger-integrity.service');
const { createNoaRepository } = require('../noa.repository');
const { applyNoaUnitConversion, planNoaUnitConversion } = require('../noa-unit-conversion');

let admin;
let db;
let billing;
let databaseName;
let available = false;

const id = (prefix) => `${prefix}-${crypto.randomUUID()}`;

async function createUser(prefix) {
  const userId = id(prefix);
  await db.query('INSERT INTO app_users (user_id,name,age,registered_at) VALUES (?,?,?,NOW())', [userId, 'Unit Test', 20]);
  return userId;
}

async function balanceOf(userId) {
  const [[wallet]] = await db.query('SELECT available_balance, reserved_balance FROM app_noa_wallets WHERE user_id = ?', [userId]);
  return { available: String(wallet.available_balance), reserved: String(wallet.reserved_balance) };
}

const settingValue = async (key) => String((await db.query('SELECT decimal_value FROM app_noa_settings WHERE setting_key = ?', [key]))[0][0].decimal_value);

test.before(async (t) => {
  if (!process.env.DATABASE_URL) {
    t.skip('DATABASE_URL is required for Noa integration tests.');
    return;
  }
  try {
    const url = new URL(process.env.DATABASE_URL);
    const host = process.env.LOCAL_DATABASE_HOST || process.env.DATABASE_HOST || url.hostname;
    databaseName = `${url.pathname.slice(1)}_unitconv_${crypto.randomBytes(4).toString('hex')}`.slice(0, 64);
    admin = await mysql.createConnection({ host, port: Number(url.port) || 3306,
      user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) });
    await admin.query(`CREATE DATABASE \`${databaseName}\` CHARACTER SET utf8mb4`);
    url.pathname = `/${databaseName}`;
    db = new DatabaseClient({ databaseUrl: url.toString(), databaseHost: host });
    const log = console.log;
    console.log = () => {};
    try { await db.init(); } finally { console.log = log; }
    // Make the fresh database look like an existing 10,000-toman installation.
    await db.query("UPDATE app_noa_settings SET decimal_value = '1.000000' WHERE setting_key = 'noa_unit_version'");
    await db.query("UPDATE app_noa_settings SET decimal_value = '10000.000000' WHERE setting_key = 'toman_per_noa'");
    await db.query("UPDATE app_noa_settings SET decimal_value = '0.600000' WHERE setting_key = 'daily_free_noa'");
    await db.query("UPDATE app_noa_settings SET decimal_value = '600.000000' WHERE setting_key = 'daily_free_global_cap_noa'");
    await db.query("UPDATE app_noa_pricing_configs SET unit_price = unit_price / 10");
    billing = createNoaBillingService({ repository: createNoaRepository(db) });
    available = true;
  } catch (error) {
    t.skip(`Skipping Noa unit conversion test: ${error.message}`);
  }
});

test.after(async () => {
  if (db) await db.close().catch(() => undefined);
  if (admin && databaseName) {
    await admin.query(`DROP DATABASE IF EXISTS \`${databaseName}\``).catch(() => undefined);
    await admin.end();
  }
});

test('the conversion multiplies every Noa amount by ten and keeps the ledger provable', async (t) => {
  if (!available) return t.skip('Database unavailable');
  const funded = await createUser('unit-funded');
  const indebted = await createUser('unit-indebted');
  const pending = await createUser('unit-pending');
  await billing.credit({ userId: funded, amountNoa: '12.5', entryType: 'test_credit', referenceType: 'test_fixture',
    referenceId: id('credit'), idempotencyKey: id('credit-key'), payloadHash: { a: 1 }, actorType: 'system', actorId: 'test' });
  const spent = await billing.reserve({ userId: funded, actionKey: 'text_chat', quantity: '1', idempotencyKey: id('r'),
    payloadHash: { r: 1 }, referenceType: 'chat_turn', referenceId: id('turn') });
  await billing.capture(spent.reservationId);
  await billing.adjustByAdmin({ userId: indebted, deltaNoa: '-3', referenceId: id('adj'), idempotencyKey: id('adj-key'),
    payloadHash: { d: -3 }, actorId: 'finance-admin' });
  const [[wallet]] = await db.query('SELECT wallet_id FROM app_noa_wallets WHERE user_id = ?', [funded]);
  await db.query(`INSERT INTO app_noa_receipts (receipt_id, wallet_id, user_id, transfer_reference, transfer_reference_hash,
      exchange_rate_snapshot, status, storage_key, mime_type, size_bytes, file_sha256, submit_idempotency_hash, submit_payload_hash)
    VALUES (?, ?, ?, ?, ?, '10000.000000', 'pending', 'x', 'image/png', 1, ?, ?, ?)`,
  [crypto.randomUUID(), wallet.wallet_id, funded, id('receipt'), crypto.randomBytes(32), crypto.randomBytes(32),
    crypto.randomBytes(32), crypto.randomBytes(32)]);
  await billing.getBalance(pending);

  // An open reservation blocks the conversion.
  const open = await billing.reserve({ userId: funded, actionKey: 'text_chat', quantity: '1', idempotencyKey: id('open'),
    payloadHash: { o: 1 }, referenceType: 'chat_turn', referenceId: id('turn-open') });
  const blocked = await planNoaUnitConversion(db);
  assert.deepEqual(blocked.blockers, ['OPEN_RESERVATIONS']);
  await assert.rejects(applyNoaUnitConversion(db), { code: 'NOA_UNIT_CONVERSION_OPEN_RESERVATIONS' });
  await billing.release(open.reservationId, { reason: 'maintenance' });

  // The daily free allowance (0.6) paid for the 0.12 message.
  const before = await balanceOf(funded);
  assert.equal(before.available, '12.500000');
  const [[usedBefore]] = await db.query('SELECT used_noa FROM app_noa_daily_free_usage WHERE user_id = ?', [funded]);
  assert.equal(String(usedBefore.used_noa), '0.120000');
  const plan = await planNoaUnitConversion(db);
  assert.equal(plan.ready, true);
  assert.equal(plan.availableNoaBefore, '9.500000');
  assert.equal(plan.availableNoaAfter, '95.000000');

  let snapshot = null;
  const result = await applyNoaUnitConversion(db, { beforeApply: async (value) => { snapshot = value; } });
  assert.equal(result.converted, true);
  assert.equal(result.walletsConverted, 2);
  assert.equal(result.pendingReceiptsConverted, 1);
  assert.equal(snapshot.wallets.length, 3);

  assert.deepEqual(await balanceOf(funded), { available: '125.000000', reserved: '0.000000' });
  const [[usedAfter]] = await db.query('SELECT used_noa FROM app_noa_daily_free_usage WHERE user_id = ?', [funded]);
  assert.equal(String(usedAfter.used_noa), '1.200000');
  assert.deepEqual(await balanceOf(indebted), { available: '-30.000000', reserved: '0.000000' });
  assert.deepEqual(await balanceOf(pending), { available: '0.000000', reserved: '0.000000' });
  assert.equal(await settingValue('toman_per_noa'), '1000.000000');
  assert.equal(await settingValue('daily_free_noa'), '6.000000');
  assert.equal(await settingValue('daily_free_global_cap_noa'), '6000.000000');
  assert.equal(await settingValue('noa_unit_version'), '2.000000');
  const [[chat]] = await db.query("SELECT unit_price FROM app_noa_pricing_configs WHERE action_key = 'text_chat'");
  assert.equal(String(chat.unit_price), '1.200000');
  const [[receipt]] = await db.query("SELECT exchange_rate_snapshot FROM app_noa_receipts WHERE status = 'pending'");
  assert.equal(String(receipt.exchange_rate_snapshot), '1000.000000');

  const audit = await auditNoaLedger(db);
  assert.equal(audit.healthy, true, JSON.stringify(audit.wallets.filter((item) => !item.healthy)));

  // A converted wallet keeps working in the new unit.
  const after = await billing.reserve({ userId: funded, actionKey: 'text_chat', quantity: '1', idempotencyKey: id('after'),
    payloadHash: { n: 1 }, referenceType: 'chat_turn', referenceId: id('turn-after') });
  assert.equal(after.totalNoa, '1.200000');
  await billing.capture(after.reservationId);
  assert.equal((await auditNoaLedger(db)).healthy, true);

  const again = await applyNoaUnitConversion(db);
  assert.deepEqual(again, { converted: false, reason: 'ALREADY_CONVERTED' });
  assert.deepEqual((await planNoaUnitConversion(db)).blockers, ['ALREADY_CONVERTED']);
});

test('the conversion CLI is read-only by default and apply requires both backups', () => {
  const { parseArguments } = require('../../../../scripts/convert-noa-unit');
  assert.deepEqual(parseArguments([]), { apply: false, confirmDbBackup: false, backupDirectory: null });
  assert.throws(() => parseArguments(['--apply']), /--backup-dir/);
  assert.throws(() => parseArguments(['--apply', '--backup-dir', 'x']), /--confirm-db-backup/);
  assert.deepEqual(parseArguments(['--apply', '--backup-dir', 'x', '--confirm-db-backup']),
    { apply: true, confirmDbBackup: true, backupDirectory: 'x' });
  assert.throws(() => parseArguments(['--force']), /Unknown argument/);
});
