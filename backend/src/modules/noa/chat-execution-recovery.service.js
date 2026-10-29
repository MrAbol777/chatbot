'use strict';

const { randomUUID, createHash } = require('node:crypto');

const { normalizeTokenUsage } = require('../ai/token-usage');
const { estimateTokensFromText } = require('../ai/usage-meter');

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest();

// The durable reply's provider usage, or an output-only estimate from its text
// when the provider never reported usage.
function recoveredUsage(proof) {
  const usage = normalizeTokenUsage(proof?.token_usage);
  return usage
    ? { model: proof?.model || 'unknown', inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, estimated: false, source: 'recovery' }
    : { model: proof?.model || 'unknown', inputTokens: 0, outputTokens: estimateTokensFromText(proof?.content), estimated: true, source: 'recovery' };
}
const bounded = (value, fallback, minimum, maximum) => Number.isInteger(value) && value >= minimum && value <= maximum ? value : fallback;

function stalePredicate(alias = '', legacyStaleSeconds = 900) {
  const p = alias ? `${alias}.` : '';
  return `((${p}execution_owner IS NOT NULL AND ${p}execution_lease_until <= CURRENT_TIMESTAMP(6))
    OR ((${p}execution_owner IS NULL OR ${p}execution_lease_until IS NULL)
      AND ${p}updated_at <= DATE_SUB(CURRENT_TIMESTAMP(6), INTERVAL ${legacyStaleSeconds} SECOND)))`;
}

function planRecovery({ turn, reservation, proof, wallet }) {
  const validSettlement = reservation && wallet && String(reservation.user_id) === String(turn.user_id)
    && String(wallet.user_id) === String(turn.user_id) && String(reservation.wallet_id) === String(wallet.wallet_id);
  if (reservation && !validSettlement) return { status: 'needs_review', reason: 'CHAT_SETTLEMENT_OWNER_REVIEW_REQUIRED', action: 'none' };
  if (proof && validSettlement && ['captured', 'reserved'].includes(reservation.status)) {
    return { status: 'completed', reason: 'CHAT_RECOVERED_DURABLE_REPLY', action: reservation.status === 'reserved' ? 'capture' : 'none' };
  }
  if (reservation?.status === 'captured' || proof) return { status: 'needs_review', reason: 'CHAT_SETTLEMENT_REVIEW_REQUIRED', action: 'none' };
  if (reservation && !['reserved', 'released'].includes(reservation.status)) return { status: 'needs_review', reason: 'CHAT_SETTLEMENT_REVIEW_REQUIRED', action: 'none' };
  if (turn.noa_reservation_id && !reservation) return { status: 'needs_review', reason: 'CHAT_SETTLEMENT_MISSING_REVIEW_REQUIRED', action: 'none' };
  return { status: 'failed', reason: 'CHAT_EXECUTION_EXPIRED', action: reservation?.status === 'reserved' ? 'release' : 'none' };
}

async function recoverOne(db, turnId, options) {
  const connection = await db.getConnection();
  const lock = options.dryRun ? '' : ' FOR UPDATE';
  try {
    if (options.dryRun) await connection.query('START TRANSACTION READ ONLY');
    else await connection.beginTransaction();
    // All financial paths lock wallet first. The locator is only a hint, and is
    // checked again after the turn lock to reject a concurrent reservation swap.
    const [locators] = await connection.query('SELECT turn_id, noa_reservation_id FROM app_chat_turns WHERE turn_id = ? LIMIT 1', [turnId]);
    const locator = locators[0];
    if (!locator) { await connection.rollback(); return { turnId, skipped: true, reason: 'TURN_MISSING' }; }
    let wallet = null;
    if (locator.noa_reservation_id) {
      const [reservationLocator] = await connection.query('SELECT wallet_id FROM app_noa_reservations WHERE reservation_id = ? LIMIT 1', [locator.noa_reservation_id]);
      if (reservationLocator[0]) {
        const [wallets] = await connection.query(`SELECT wallet_id, user_id FROM app_noa_wallets WHERE wallet_id = ?${lock}`, [reservationLocator[0].wallet_id]);
        wallet = wallets[0] || null;
      }
    }
    const [turns] = await connection.query(`SELECT *, ${stalePredicate('', options.legacyStaleSeconds)} AS recovery_is_stale
      FROM app_chat_turns WHERE turn_id = ?${lock}`, [turnId]);
    const turn = turns[0];
    if (!turn || turn.status !== 'streaming' || !Number(turn.recovery_is_stale)
      || String(turn.noa_reservation_id || '') !== String(locator.noa_reservation_id || '')) {
      await connection.rollback();
      return { turnId, skipped: true, reason: 'TURN_ACTIVE_OR_CHANGED' };
    }
    let reservation = null;
    if (turn.noa_reservation_id) {
      const [rows] = await connection.query(`SELECT * FROM app_noa_reservations WHERE reservation_id = ?${lock}`, [turn.noa_reservation_id]);
      reservation = rows[0] || null;
    }
    // logSuccessfulTurn creates this assistant row only after a final reply.
    // The current lease/reservation date excludes a previous paid retry's reply.
    const [proofs] = await connection.query(`SELECT message.message_id, message.content, message.model,
        message.token_usage, message.created_at
      FROM app_chat_messages AS message INNER JOIN app_chat_turns AS turn ON turn.turn_id = message.turn_id
      LEFT JOIN app_noa_reservations AS reservation ON reservation.reservation_id = turn.noa_reservation_id
      WHERE turn.turn_id = ? AND message.user_id = turn.user_id AND message.conversation_id = turn.conversation_id
        AND message.role = 'assistant' AND message.error_code IS NULL AND CHAR_LENGTH(TRIM(message.content)) > 0
        AND message.created_at >= COALESCE(turn.execution_started_at, reservation.created_at, turn.created_at)
        AND (reservation.created_at IS NULL OR message.created_at >= reservation.created_at)
      ORDER BY message.message_id DESC LIMIT 1`, [turnId]);
    const proof = proofs[0] || null;
    const plan = planRecovery({ turn, wallet, reservation, proof });
    const detail = { turnId, previousStatus: turn.status, status: plan.status, reason: plan.reason,
      action: plan.action, reservationStatus: reservation?.status || null, proofMessageId: proof?.message_id || null };
    if (options.dryRun) { await connection.rollback(); return detail; }
    if (options.beforeApply) await options.beforeApply({ turn, wallet, reservation, proof, plan });
    if (plan.action !== 'none') {
      const billing = options.noaBillingService;
      // A token reservation holds a ceiling, so it is settled from the durable
      // reply's recorded usage instead of being captured whole. The usage of
      // the turn's side calls was lost with the process and is not charged.
      const tokenSettlement = plan.action === 'capture' && reservation.pricing_mode === 'token';
      const method = tokenSettlement ? 'settle' : plan.action;
      if (!billing || typeof billing[method] !== 'function') throw Object.assign(new Error('NOA_BILLING_NOT_CONFIGURED'), { code: 'NOA_BILLING_NOT_CONFIGURED' });
      const settled = await billing[method](reservation.reservation_id, {
        connection, userId: turn.user_id, actorType: 'system', actorId: 'chat-execution-recovery',
        ...(plan.action === 'release' ? { reason: 'stale_chat_no_output' } : {}),
        ...(tokenSettlement ? { usage: [recoveredUsage(proof)] } : {}),
        metadata: { turnId, source: 'chat_execution_recovery', proofMessageId: proof?.message_id || null }
      });
      const expected = plan.action === 'capture' ? ['captured', ...(tokenSettlement ? ['released'] : [])] : ['released'];
      if (!expected.includes(settled.status)) throw new Error('CHAT_RECOVERY_SETTLEMENT_FAILED');
    }
    const tokenUsage = proof?.token_usage == null ? null : typeof proof.token_usage === 'string' ? proof.token_usage : JSON.stringify(proof.token_usage);
    const [updated] = await connection.query(`UPDATE app_chat_turns SET status = ?,
      reply = CASE WHEN ? = 'completed' THEN ? ELSE reply END,
      model = CASE WHEN ? = 'completed' THEN COALESCE(?, model) ELSE model END,
      token_usage = CASE WHEN ? = 'completed' THEN COALESCE(?, token_usage) ELSE token_usage END,
      error_code = ?, completed_at = CASE WHEN ? = 'completed' THEN COALESCE(completed_at, ?, CURRENT_TIMESTAMP(6)) ELSE NULL END,
      recovery_reason = ?, recovered_at = CURRENT_TIMESTAMP(6),
      execution_owner = NULL, execution_lease_until = NULL, updated_at = CURRENT_TIMESTAMP(6)
      WHERE turn_id = ? AND status = 'streaming' AND ${stalePredicate('', options.legacyStaleSeconds)}`,
    [plan.status, plan.status, proof?.content || null, plan.status, proof?.model || null, plan.status, tokenUsage,
      plan.status === 'completed' ? null : plan.reason, plan.status, proof?.created_at || null, plan.reason, turnId]);
    if (Number(updated?.affectedRows || 0) !== 1) throw Object.assign(new Error('CHAT_RECOVERY_STATE_CONFLICT'), { code: 'CHAT_RECOVERY_STATE_CONFLICT' });
    const [attempts] = await connection.query(`SELECT attempt_id FROM app_chat_attempts WHERE turn_id = ? AND status = 'streaming'
      ORDER BY started_at DESC, attempt_id DESC${lock}`, [turnId]);
    await connection.query(`UPDATE app_chat_attempts SET status = 'failed', error_code = ?,
      finished_at = COALESCE(finished_at, CURRENT_TIMESTAMP(6)), updated_at = CURRENT_TIMESTAMP(6)
      WHERE turn_id = ? AND status = 'streaming'`, [plan.reason, turnId]);
    if (plan.status === 'completed' && attempts[0]) {
      await connection.query("UPDATE app_chat_attempts SET status = 'completed', error_code = NULL WHERE attempt_id = ? AND turn_id = ?", [attempts[0].attempt_id, turnId]);
    }
    await connection.query(`INSERT INTO app_chat_recovery_events
      (event_id, turn_id, event_key, previous_status, next_status, reason, noa_reservation_id, reservation_status, settlement_action, proof_message_id)
      VALUES (?, ?, ?, 'streaming', ?, ?, ?, ?, ?, ?)`,
    [randomUUID(), turnId, hash({ turnId, owner: turn.execution_owner || null, startedAt: turn.execution_started_at || null,
      reservationId: turn.noa_reservation_id || null, status: plan.status, reason: plan.reason }),
    plan.status, plan.reason, turn.noa_reservation_id || null, reservation?.status || null, plan.action, proof?.message_id || null]);
    await connection.commit();
    return detail;
  } catch (error) { await connection.rollback(); throw error; }
  finally { connection.release(); }
}

async function reconcileStaleChatOperations(db, options = {}) {
  const settings = { ...options,
    limit: bounded(options.limit, 100, 1, 1000), legacyStaleSeconds: bounded(options.legacyStaleSeconds, 900, 120, 86400),
    dryRun: options.dryRun === true };
  if (options.turnId && !/^[0-9a-zA-Z][0-9a-zA-Z._:-]{0,63}$/.test(options.turnId)) throw new TypeError('Invalid recovery turnId.');
  const [candidates] = await db.query(`SELECT turn_id FROM app_chat_turns
    WHERE status = 'streaming' AND ${stalePredicate('', settings.legacyStaleSeconds)}${options.turnId ? ' AND turn_id = ?' : ''}
    ORDER BY updated_at ASC, turn_id ASC LIMIT ?`, [...(options.turnId ? [options.turnId] : []), settings.limit]);
  const result = { dryRun: settings.dryRun, scanned: candidates.length, recoveredCompleted: 0,
    releasedFailed: 0, needsReview: 0, skipped: 0, errors: 0, details: [] };
  for (const candidate of candidates) {
    try {
      const detail = await recoverOne(db, String(candidate.turn_id), settings);
      result.details.push(detail);
      if (detail.skipped) result.skipped += 1;
      else if (detail.status === 'completed') result.recoveredCompleted += 1;
      else if (detail.status === 'needs_review') result.needsReview += 1;
      else result.releasedFailed += 1;
    } catch (error) {
      result.errors += 1;
      result.details.push({ turnId: String(candidate.turn_id), error: error.code || 'CHAT_RECOVERY_FAILED' });
    }
  }
  return result;
}

module.exports = { planRecovery, stalePredicate, reconcileStaleChatOperations };
