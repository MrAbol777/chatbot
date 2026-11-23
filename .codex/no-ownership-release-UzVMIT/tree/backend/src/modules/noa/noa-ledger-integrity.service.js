'use strict';

const { randomUUID } = require('node:crypto');
const { parseFixed, formatFixed } = require('./fixed-point');
const { canonicalJson, hashIdempotencyKey, sha256 } = require('./noa.crypto');
const { createNoaRepository } = require('./noa.repository');

const SCALE = 6;
const CORRECTION_TYPE = 'ledger_correction';
const decimal = (value) => parseFixed(String(value), { scale: SCALE, allowNegative: true }).units;
const amount = (value) => formatFixed(value, SCALE);
const abs = (value) => value < 0n ? -value : value;
const metadataOf = (value) => {
  try { return typeof value === 'string' ? JSON.parse(value) : value || {}; } catch { return {}; }
};
const referenceOf = (previousId, nextId) => `gap:${previousId}:${nextId}`;

function analyzeWalletLedger({ wallet, logs = [], reservations, reservedAmount }, { maxCorrectionNoa = '0.000100' } = {}) {
  const maxCorrection = decimal(maxCorrectionNoa);
  if (maxCorrection <= 0n || maxCorrection > 10000n) throw new TypeError('Ledger repair threshold must be positive and no greater than 0.010000 Noa.');
  const issues = [];
  const walletId = String(wallet.wallet_id);
  const available = decimal(wallet.available_balance);
  const reserved = decimal(wallet.reserved_balance);
  const parsed = [];
  const seenIds = new Set();
  let summedAvailable = 0n;
  let summedReserved = 0n;
  for (const log of logs) {
    const id = String(log.transaction_id);
    if (seenIds.has(id)) issues.push({ code: 'DUPLICATE_TRANSACTION_ID', transactionId: id });
    seenIds.add(id);
    if (String(log.wallet_id) !== walletId) issues.push({ code: 'WRONG_WALLET_LOG', transactionId: id });
    try {
      const item = { row: log, id, before: decimal(log.available_before), after: decimal(log.available_after),
        reservedBefore: decimal(log.reserved_before), reservedAfter: decimal(log.reserved_after),
        delta: decimal(log.available_delta), reservedDelta: decimal(log.reserved_delta), value: decimal(log.amount) };
      if (item.after - item.before !== item.delta || item.reservedAfter - item.reservedBefore !== item.reservedDelta || item.value < 0n || item.reservedBefore < 0n || item.reservedAfter < 0n) {
        issues.push({ code: 'INVALID_LOG_ARITHMETIC', transactionId: id });
      }
      parsed.push(item);
      summedAvailable += item.delta;
      summedReserved += item.reservedDelta;
    } catch { issues.push({ code: 'INVALID_LOG_DECIMAL', transactionId: id }); }
  }

  // SQL loads ordinary entries in microsecond order. Corrections are appended now,
  // but explicitly refer to an older boundary; their created_at is never backdated.
  const ordinary = parsed.filter((item) => item.row.entry_type !== CORRECTION_TYPE);
  const corrections = parsed.filter((item) => item.row.entry_type === CORRECTION_TYPE);
  const gaps = [];
  if (ordinary.length) {
    if (ordinary[0].before !== 0n || ordinary[0].reservedBefore !== 0n) issues.push({ code: 'NONZERO_OPENING_BALANCE' });
    for (let index = 1; index < ordinary.length; index += 1) {
      const previous = ordinary[index - 1], next = ordinary[index];
      const delta = next.before - previous.after;
      const reservedDelta = next.reservedBefore - previous.reservedAfter;
      if (delta !== 0n || reservedDelta !== 0n) gaps.push({ previous, next, delta, reservedDelta, correction: null });
    }
    const latest = ordinary.at(-1);
    if (latest.after !== available || latest.reservedAfter !== reserved) issues.push({ code: 'LATEST_SNAPSHOT_MISMATCH' });
  } else if (available !== 0n || reserved !== 0n || corrections.length) issues.push({ code: 'WALLET_WITHOUT_ORDINARY_LEDGER' });

  for (const correction of corrections) {
    const metadata = metadataOf(correction.row.metadata);
    const gap = gaps.find((candidate) => candidate.previous.id === metadata.previousTransactionId && candidate.next.id === metadata.effectiveBeforeTransactionId);
    const valid = gap && metadata.ledgerOnly === true && metadata.version === 1 && metadata.reason === 'historical_balance_gap'
      && correction.row.reference_type === 'ledger_reconciliation'
      && correction.row.reference_id === referenceOf(gap.previous.id, gap.next.id)
      && correction.row.actor_type === 'system' && !correction.row.reservation_id && !correction.row.action_key
      && gap.reservedDelta === 0n && correction.delta === gap.delta && correction.reservedDelta === 0n
      && correction.before === gap.previous.after && correction.after === gap.next.before
      && correction.reservedBefore === gap.previous.reservedAfter && correction.reservedAfter === gap.next.reservedBefore
      && correction.value === abs(gap.delta);
    if (!valid || gap.correction) issues.push({ code: gap?.correction ? 'DUPLICATE_LEDGER_CORRECTION' : 'INVALID_LEDGER_CORRECTION', transactionId: correction.id });
    else gap.correction = correction.id;
  }

  const outstanding = gaps.filter((gap) => !gap.correction);
  for (const gap of outstanding) issues.push({ code: gap.reservedDelta !== 0n ? 'RESERVED_CHAIN_GAP' : 'AVAILABLE_CHAIN_GAP',
    previousTransactionId: gap.previous.id, nextTransactionId: gap.next.id, availableDelta: amount(gap.delta), reservedDelta: amount(gap.reservedDelta) });
  const availableGap = available - summedAvailable;
  const reservedGap = reserved - summedReserved;
  if (availableGap !== 0n) issues.push({ code: 'AVAILABLE_SUM_MISMATCH', differenceNoa: amount(availableGap) });
  if (reservedGap !== 0n) issues.push({ code: 'RESERVED_SUM_MISMATCH', differenceNoa: amount(reservedGap) });
  if (reserved < 0n) issues.push({ code: 'NEGATIVE_RESERVED_BALANCE' });

  const reservationRows = Array.isArray(reservations) ? reservations : null;
  const expectedReserved = reservationRows
    ? reservationRows.filter((row) => row.status === 'reserved').reduce((sum, row) => sum + decimal(row.amount), 0n)
    : reservedAmount === undefined ? reserved : decimal(reservedAmount);
  if (expectedReserved !== reserved) issues.push({ code: 'RESERVATION_BALANCE_MISMATCH', differenceNoa: amount(reserved - expectedReserved) });
  if (reservationRows) {
    const byReservation = new Map();
    for (const item of ordinary) {
      if (item.row.reservation_id) {
        const key = String(item.row.reservation_id);
        if (!byReservation.has(key)) byReservation.set(key, []);
        byReservation.get(key).push(item);
      } else if (['reserve', 'capture', 'release'].includes(item.row.entry_type)) {
        issues.push({ code: 'MISSING_RESERVATION_LINK', transactionId: item.id });
      }
    }
    for (const reservation of reservationRows) {
      const id = String(reservation.reservation_id);
      const entries = byReservation.get(id) || [];
      byReservation.delete(id);
      const value = decimal(reservation.amount);
      const reserveEntries = entries.filter((item) => item.row.entry_type === 'reserve');
      const captureEntries = entries.filter((item) => item.row.entry_type === 'capture');
      const releaseEntries = entries.filter((item) => item.row.entry_type === 'release');
      // A reservation fully covered by the daily free allowance has amount 0.
      let valid = value >= 0n && reserveEntries.length === 1
        && entries.length === reserveEntries.length + captureEntries.length + releaseEntries.length
        && reserveEntries.every((item) => item.value === value && item.delta === -value && item.reservedDelta === value);
      const tokenSettled = reservation.pricing_mode === 'token' && reservation.status === 'captured';
      if (tokenSettled) {
        // A settled token reservation spends its used part (capture) and returns
        // the rest (release, omitted when nothing was left).
        let spent = -1n;
        try { spent = decimal(reservation.settled_amount); } catch { spent = -1n; }
        const returned = value - spent;
        valid = valid && spent >= 0n && returned >= 0n
          && captureEntries.length === 1
          && captureEntries.every((item) => item.value === spent && item.delta === 0n && item.reservedDelta === -spent)
          && releaseEntries.length === (returned > 0n ? 1 : 0)
          && releaseEntries.every((item) => item.value === returned && item.delta === returned && item.reservedDelta === -returned);
      } else {
        valid = valid && entries.every((item) => item.value === value)
          && captureEntries.every((item) => item.delta === 0n && item.reservedDelta === -value)
          && releaseEntries.every((item) => item.delta === value && item.reservedDelta === -value);
        valid = valid && (reservation.status === 'reserved' ? captureEntries.length === 0 && releaseEntries.length === 0
          : reservation.status === 'captured' ? captureEntries.length === 1 && releaseEntries.length === 0
            : reservation.status === 'released' && captureEntries.length === 0 && releaseEntries.length === 1);
      }
      if (!valid) issues.push({ code: 'RESERVATION_SETTLEMENT_MISMATCH', reservationId: id });
    }
    for (const id of byReservation.keys()) issues.push({ code: 'ORPHAN_RESERVATION_LOG', reservationId: id });
  }

  const repairDelta = outstanding.reduce((sum, gap) => sum + gap.delta, 0n);
  const repairMagnitude = outstanding.reduce((sum, gap) => sum + abs(gap.delta), 0n);
  const safeCodes = new Set(['AVAILABLE_CHAIN_GAP', 'AVAILABLE_SUM_MISMATCH']);
  const repairable = outstanding.length > 0 && issues.every((issue) => safeCodes.has(issue.code))
    && outstanding.every((gap) => gap.reservedDelta === 0n && gap.delta !== 0n)
    && repairDelta === availableGap && repairMagnitude <= maxCorrection;
  return { walletId, healthy: issues.length === 0, repairable,
    availableBalance: amount(available), reservedBalance: amount(reserved),
    ledgerAvailable: amount(summedAvailable), ledgerReserved: amount(summedReserved),
    availableDifferenceNoa: amount(availableGap), reservedDifferenceNoa: amount(reservedGap),
    correctionMagnitudeNoa: amount(repairMagnitude), existingCorrections: corrections.length,
    issues, pendingCorrections: outstanding.map((gap) => ({
      previousTransactionId: gap.previous.id, effectiveBeforeTransactionId: gap.next.id,
      availableBefore: amount(gap.previous.after), availableAfter: amount(gap.next.before),
      availableDelta: amount(gap.delta), reservedBefore: amount(gap.previous.reservedAfter),
      reservedAfter: amount(gap.next.reservedBefore), reservedDelta: amount(gap.reservedDelta)
    })) };
}

async function loadWalletSnapshot(connection, walletId, { forUpdate = false } = {}) {
  const lock = forUpdate ? ' FOR UPDATE' : '';
  const [wallets] = await connection.query(`SELECT * FROM app_noa_wallets WHERE wallet_id = ?${lock}`, [walletId]);
  if (!wallets[0]) throw Object.assign(new Error('Wallet not found.'), { code: 'NOA_WALLET_NOT_FOUND' });
  const [logs] = await connection.query(`SELECT *, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s.%f') ledger_order_at FROM app_noa_transaction_logs WHERE wallet_id = ? ORDER BY created_at ASC, transaction_id ASC${lock}`, [walletId]);
  const [reservations] = await connection.query(`SELECT reservation_id, status, amount, pricing_mode, settled_amount FROM app_noa_reservations WHERE wallet_id = ?${lock}`, [walletId]);
  return { wallet: wallets[0], logs, reservations };
}

async function auditNoaLedger(db, options = {}) {
  const connection = await db.getConnection();
  try {
    await connection.query('START TRANSACTION READ ONLY');
    const [wallets] = await connection.query(`SELECT wallet_id FROM app_noa_wallets${options.walletId ? ' WHERE wallet_id = ?' : ''} ORDER BY wallet_id`, options.walletId ? [options.walletId] : []);
    const results = [];
    for (const row of wallets) results.push(analyzeWalletLedger(await loadWalletSnapshot(connection, row.wallet_id), options));
    await connection.rollback();
    return { healthy: results.every((result) => result.healthy), walletsScanned: results.length,
      walletsWithIssues: results.filter((result) => !result.healthy).length,
      repairableWallets: results.filter((result) => result.repairable).length,
      wallets: results };
  } finally {
    // A failed SELECT/parse must not return a connection with an open snapshot
    // transaction to the pool.
    try { await connection.rollback(); } catch { /* Preserve the audit error. */ }
    connection.release();
  }
}

async function repairNoaLedgerWallet(db, { walletId, maxCorrectionNoa = '0.000100', actorId = 'noa-ledger-reconciliation', beforeApply } = {}) {
  if (!/^\d+$/.test(String(walletId || ''))) throw new TypeError('An explicit walletId is required.');
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    // Monetary operations also lock the wallet first. This serializes the proof
    // and appended correction against every concurrent reserve/capture/credit.
    const snapshot = await loadWalletSnapshot(connection, walletId, { forUpdate: true });
    const before = analyzeWalletLedger(snapshot, { maxCorrectionNoa });
    if (before.healthy) { await connection.commit(); return { walletId: String(walletId), applied: 0, replayed: true, before, after: before }; }
    if (!before.repairable) throw Object.assign(new Error('Ledger repair is unsafe; manual investigation is required.'), { code: 'NOA_LEDGER_REPAIR_UNSAFE', report: before });
    if (beforeApply) await beforeApply(snapshot, before);
    const repository = createNoaRepository(db);
    for (const gap of before.pendingCorrections) {
      const referenceId = referenceOf(gap.previousTransactionId, gap.effectiveBeforeTransactionId);
      const metadata = { version: 1, ledgerOnly: true, reason: 'historical_balance_gap',
        previousTransactionId: gap.previousTransactionId, effectiveBeforeTransactionId: gap.effectiveBeforeTransactionId,
        walletBalanceChanged: false, reconciliation: 'exact_historical_snapshot_boundary' };
      await repository.insertLog({ transactionId: randomUUID(), walletId, entryType: CORRECTION_TYPE,
        amount: amount(abs(decimal(gap.availableDelta))), availableDelta: gap.availableDelta, reservedDelta: '0.000000',
        availableBefore: gap.availableBefore, availableAfter: gap.availableAfter,
        reservedBefore: gap.reservedBefore, reservedAfter: gap.reservedAfter,
        referenceType: 'ledger_reconciliation', referenceId, idempotencyHash: hashIdempotencyKey(referenceId),
        payloadHash: sha256(Buffer.from(canonicalJson({ walletId: String(walletId), ...gap }), 'utf8')),
        actorType: 'system', actorId, metadata: canonicalJson(metadata) }, connection);
    }
    const after = analyzeWalletLedger(await loadWalletSnapshot(connection, walletId, { forUpdate: true }), { maxCorrectionNoa });
    if (!after.healthy) throw Object.assign(new Error('Post-repair verification failed.'), { code: 'NOA_LEDGER_REPAIR_VERIFICATION_FAILED', report: after });
    await connection.commit();
    return { walletId: String(walletId), applied: before.pendingCorrections.length, replayed: false, before, after };
  } catch (error) { await connection.rollback(); throw error; }
  finally { connection.release(); }
}

module.exports = { CORRECTION_TYPE, analyzeWalletLedger, auditNoaLedger, loadWalletSnapshot, repairNoaLedgerWallet };
