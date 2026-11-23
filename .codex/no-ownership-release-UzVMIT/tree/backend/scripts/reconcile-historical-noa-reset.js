'use strict';

// One-time, append-only ledger proof for the documented 2026-08-11 reset.
// Never changes wallet balances, reservations, prices, receipts or old logs.
// Dry-run by default. Use only under a release lock with app writers stopped,
// a fresh verified DB/media/source backup, and an isolated restore rehearsal.

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const mysql = require('mysql2/promise');
const dotenv = require('dotenv');
const { analyzeWalletLedger } = require('../src/modules/noa/noa-ledger-integrity.service');
const { createNoaRepository } = require('../src/modules/noa/noa.repository');
const { parseFixed, formatFixed } = require('../src/modules/noa/fixed-point');
const { canonicalJson, hashIdempotencyKey, sha256 } = require('../src/modules/noa/noa.crypto');

const RESET_AT = '2026-08-11 15:08:00';
const RESET_MINUTE = '2026-08-11 15:08:';
const ACTOR = 'system:historical-noa-reset-reconciliation';
const units = (value) => parseFixed(String(value), { scale: 6, allowNegative: true }).units;
const fixed = (value) => formatFixed(value, 6);
const abs = (value) => value < 0n ? -value : value;

function classify(snapshot, report) {
  if (report.healthy) return null;
  const codes = report.issues.map((item) => item.code).sort().join(',');
  const { wallet, logs } = snapshot;
  if (codes === 'AVAILABLE_SUM_MISMATCH,LATEST_SNAPSHOT_MISMATCH') {
    const last = logs.at(-1);
    const delta = units(wallet.available_balance) - units(last?.available_after || '0');
    if (!last || !wallet.updated_at_text.startsWith(RESET_MINUTE)
      || last.created_at_text >= RESET_AT || units(wallet.available_balance) !== 0n
      || units(wallet.reserved_balance) !== 0n || units(last.reserved_after) !== 0n
      || delta !== units(report.availableDifferenceNoa) || delta >= 0n) return null;
    return { kind: 'final_reset', delta, last };
  }
  if (codes === 'AVAILABLE_CHAIN_GAP,AVAILABLE_SUM_MISMATCH' && report.pendingCorrections.length === 1) {
    const gap = report.pendingCorrections[0];
    const previous = logs.find((item) => item.transaction_id === gap.previousTransactionId);
    const next = logs.find((item) => item.transaction_id === gap.effectiveBeforeTransactionId);
    const delta = units(gap.availableDelta);
    if (!previous || !next || previous.created_at_text >= RESET_AT || next.created_at_text < RESET_AT
      || units(next.available_before) !== 0n || units(previous.available_after) <= 0n
      || units(gap.reservedDelta) !== 0n || delta !== -units(previous.available_after)
      || delta !== units(report.availableDifferenceNoa)
      || units(wallet.reserved_balance) !== 0n) return null;
    return { kind: 'bridge_gap', delta, gap, previous, next };
  }
  return null;
}

async function load(connection, walletId, lock = false) {
  const suffix = lock ? ' FOR UPDATE' : '';
  const [[wallet]] = await connection.query(
    `SELECT *, DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s.%f') AS updated_at_text
       FROM app_noa_wallets WHERE wallet_id = ?${suffix}`, [walletId]);
  const [logs] = await connection.query(
    `SELECT *, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s.%f') AS created_at_text
       FROM app_noa_transaction_logs WHERE wallet_id = ?
       ORDER BY created_at, transaction_id${suffix}`, [walletId]);
  const [reservations] = await connection.query(
    `SELECT reservation_id, status, amount, 'unit' AS pricing_mode, NULL AS settled_amount
       FROM app_noa_reservations WHERE wallet_id = ?${suffix}`, [walletId]);
  return { wallet, logs, reservations };
}

async function scan(connection, { lock = false } = {}) {
  const [wallets] = await connection.query(`SELECT wallet_id FROM app_noa_wallets ORDER BY wallet_id${lock ? ' FOR UPDATE' : ''}`);
  const targets = [];
  const unknown = [];
  for (const { wallet_id: walletId } of wallets) {
    const snapshot = await load(connection, walletId, lock);
    const report = analyzeWalletLedger(snapshot);
    if (report.healthy) continue;
    const plan = classify(snapshot, report);
    if (!plan) unknown.push(walletId);
    else targets.push({ walletId, snapshot, report, plan });
  }
  return { scanned: wallets.length, targets, unknown };
}

async function appendProof(repository, connection, item) {
  const { walletId, plan } = item;
  const metadata = plan.kind === 'final_reset'
    ? { version: 1, reason: 'authorized_2026_08_11_reset', walletBalanceChanged: false, resetAt: RESET_AT }
    : { version: 1, ledgerOnly: true, reason: 'historical_balance_gap',
      previousTransactionId: plan.previous.transaction_id,
      effectiveBeforeTransactionId: plan.next.transaction_id,
      walletBalanceChanged: false, resetAt: RESET_AT };
  const referenceId = plan.kind === 'final_reset'
    ? `reset:2026-08-11:wallet:${walletId}`
    : `gap:${plan.previous.transaction_id}:${plan.next.transaction_id}`;
  await repository.insertLog({
    transactionId: randomUUID(), walletId,
    entryType: plan.kind === 'final_reset' ? 'historical_reset' : 'ledger_correction',
    amount: fixed(abs(plan.delta)), availableDelta: fixed(plan.delta), reservedDelta: '0.000000',
    availableBefore: plan.kind === 'final_reset' ? String(plan.last.available_after) : String(plan.previous.available_after),
    availableAfter: plan.kind === 'final_reset' ? String(item.snapshot.wallet.available_balance) : String(plan.next.available_before),
    reservedBefore: '0.000000', reservedAfter: '0.000000',
    referenceType: plan.kind === 'final_reset' ? 'historical_noa_reset' : 'ledger_reconciliation',
    referenceId, idempotencyHash: hashIdempotencyKey(referenceId),
    payloadHash: sha256(Buffer.from(canonicalJson({ walletId, referenceId, metadata }))),
    actorType: 'system', actorId: ACTOR, metadata: canonicalJson(metadata)
  }, connection);
}

async function reconcile(db, { apply = false, backupDirectory, expectedTargets = 308 } = {}) {
  const connection = await db.getConnection();
  try {
    if (apply) await connection.beginTransaction();
    else await connection.query('START TRANSACTION READ ONLY');
    const initial = await scan(connection, { lock: apply });
    const kinds = { finalReset: initial.targets.filter((item) => item.plan.kind === 'final_reset').length,
      bridgedGap: initial.targets.filter((item) => item.plan.kind === 'bridge_gap').length };
    if (initial.unknown.length || (apply && initial.targets.length !== expectedTargets)) {
      throw new Error(`Unsafe reset proof: unknown=${initial.unknown.length}, targets=${initial.targets.length}, expected=${expectedTargets}`);
    }
    if (!apply) return { mode: 'dry-run', scanned: initial.scanned, targets: initial.targets.length, ...kinds, unknown: 0 };
    if (!backupDirectory) throw new Error('A private pre-repair snapshot directory is required.');
    await fs.mkdir(backupDirectory, { recursive: true, mode: 0o700 });
    const snapshotPath = path.join(backupDirectory, `noa-reset-before-${Date.now()}.json`);
    await fs.writeFile(snapshotPath, JSON.stringify({ recordedAt: new Date().toISOString(),
      wallets: initial.targets.map(({ walletId, snapshot, report }) => ({ walletId, snapshot, report })) }),
    { flag: 'wx', mode: 0o600 });
    const repository = createNoaRepository(db);
    for (const item of initial.targets) {
      await appendProof(repository, connection, item);
      const after = analyzeWalletLedger(await load(connection, item.walletId));
      if (!after.healthy) throw new Error('Post-proof audit failed; rolling back the entire transaction.');
    }
    const final = await scan(connection);
    if (final.targets.length || final.unknown.length) throw new Error('Full ledger audit failed; rolling back.');
    await connection.commit();
    return { mode: 'applied', scanned: initial.scanned, repaired: initial.targets.length, ...kinds,
      walletBalancesChanged: false, snapshotPath };
  } catch (error) { try { await connection.rollback(); } catch {} throw error; }
  finally { connection.release(); }
}

async function main(argv = process.argv.slice(2)) {
  const apply = argv.includes('--apply');
  const index = argv.indexOf('--backup-dir');
  const backupDirectory = index >= 0 ? argv[index + 1] : null;
  const expected = argv.indexOf('--expected-targets');
  const expectedTargets = expected >= 0 ? Number(argv[expected + 1]) : 308;
  if (apply && (!backupDirectory || !argv.includes('--confirm-db-backup')))
    throw new Error('--apply requires --backup-dir and --confirm-db-backup');
  dotenv.config({ path: path.join(__dirname, '../.env') });
  const url = new URL(process.env.DATABASE_URL);
  const pool = mysql.createPool({ host: process.env.DATABASE_HOST || url.hostname,
    port: Number(url.port) || 3306, user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), database: url.pathname.slice(1),
    charset: 'utf8mb4', connectionLimit: 2, supportBigNumbers: true, bigNumberStrings: true });
  try { const result = await reconcile(pool, { apply, backupDirectory, expectedTargets });
    console.log(JSON.stringify({ ...result, snapshotPath: result.snapshotPath ? '[private backup]' : undefined })); }
  finally { await pool.end(); }
}

if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { classify, reconcile };
