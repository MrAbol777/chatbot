const VALID_STATUSES = new Set(['streaming', 'completed', 'cancelled', 'failed', 'needs_review']);
const normalizeId = (value) => (typeof value === 'string' ? value.trim() : '');

class ChatTurnRepository {
  constructor(db) {
    this.db = db;
  }

  async getTurn(turnId) {
    await this.db.init();
    const [rows] = await this.db.query('SELECT * FROM app_chat_turns WHERE turn_id = ? LIMIT 1', [normalizeId(turnId)]);
    return rows[0] || null;
  }

  async beginTurn({ turnId, userId, conversationId, clientMessageId, userMessage, intent }) {
    await this.db.init();
    const id = normalizeId(turnId);
    const owner = String(userId || '').trim();
    if (!id || !owner) throw Object.assign(new Error('INVALID_TURN_ID'), { code: 'INVALID_TURN_ID' });
    const now = new Date();
    const [result] = await this.db.query(
      `INSERT IGNORE INTO app_chat_turns
       (turn_id, user_id, conversation_id, client_message_id, user_message, intent, status, noa_reservation_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'streaming', NULL, ?, ?)`,
      [id, owner, normalizeId(conversationId) || 'default', normalizeId(clientMessageId) || null, String(userMessage || ''), intent, now, now]
    );
    const [rows] = await this.db.query('SELECT * FROM app_chat_turns WHERE turn_id = ? LIMIT 1', [id]);
    const turn = rows[0];
    if (!turn || String(turn.user_id) !== owner) {
      throw Object.assign(new Error('TURN_ID_CONFLICT'), { code: 'TURN_ID_CONFLICT' });
    }
    if (String(turn.user_message || '') !== String(userMessage || '') || String(turn.conversation_id) !== (normalizeId(conversationId) || 'default')) {
      throw Object.assign(new Error('TURN_ID_CONFLICT'), { code: 'TURN_ID_CONFLICT' });
    }
    return { turn, created: Boolean(result?.affectedRows) };
  }

  async claimTurnForExecution(turnId) {
    const id = normalizeId(turnId);
    if (!id) throw Object.assign(new Error('INVALID_TURN_ID'), { code: 'INVALID_TURN_ID' });
    const [result] = await this.db.query(
      `UPDATE app_chat_turns
       SET status = 'streaming', error_code = NULL, updated_at = ?, execution_owner = NULL, execution_lease_until = NULL, heartbeat_at = NULL
       WHERE turn_id = ? AND status IN ('failed', 'cancelled')`,
      [new Date(), id]
    );
    return Number(result?.affectedRows || 0) === 1;
  }

  async setNoaReservation(turnId, reservationId, { leaseOwner } = {}) {
    const id = normalizeId(turnId);
    const normalizedReservationId = normalizeId(reservationId);
    if (!id || !normalizedReservationId) {
      throw Object.assign(new Error('INVALID_NOA_RESERVATION'), { code: 'INVALID_NOA_RESERVATION' });
    }
    const [result] = await this.db.query(
      `UPDATE app_chat_turns SET noa_reservation_id = ?, updated_at = ? WHERE turn_id = ? AND status = 'streaming' ${this.executionGuard(leaseOwner)}`,
      [normalizedReservationId, new Date(), id, ...(leaseOwner ? [leaseOwner] : [])]
    );
    return this.assertExecutionMutation(result, leaseOwner);
  }

  async setIntent(turnId, intent, { leaseOwner } = {}) {
    const id = normalizeId(turnId);
    const normalizedIntent = normalizeId(intent);
    if (!id || !normalizedIntent) {
      throw Object.assign(new Error('INVALID_CHAT_INTENT'), { code: 'INVALID_CHAT_INTENT' });
    }
    const [result] = await this.db.query(
      `UPDATE app_chat_turns SET intent = ?, updated_at = ? WHERE turn_id = ? AND status = 'streaming' ${this.executionGuard(leaseOwner)}`,
      [normalizedIntent, new Date(), id, ...(leaseOwner ? [leaseOwner] : [])]
    );
    return this.assertExecutionMutation(result, leaseOwner);
  }

  executionGuard(leaseOwner, alias = '') {
    const prefix = alias ? `${alias}.` : '';
    return leaseOwner
      ? `AND ${prefix}execution_owner = ? AND ${prefix}execution_lease_until > CURRENT_TIMESTAMP(6)`
      : `AND ${prefix}execution_owner IS NULL AND ${prefix}status <> 'needs_review'`;
  }

  assertExecutionMutation(result, leaseOwner) {
    const changed = Number(result?.affectedRows || 0) === 1;
    if (!changed && leaseOwner) throw Object.assign(new Error('CHAT_EXECUTION_LEASE_LOST'), { code: 'CHAT_EXECUTION_LEASE_LOST' });
    return changed;
  }

  async acquireExecutionLease(turnId, owner, { leaseSeconds = 120 } = {}) {
    if (!normalizeId(owner) || owner.length > 191 || !Number.isInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 300) {
      throw Object.assign(new Error('INVALID_CHAT_EXECUTION_LEASE'), { code: 'INVALID_CHAT_EXECUTION_LEASE' });
    }
    const [result] = await this.db.query(
      `UPDATE app_chat_turns SET execution_owner = ?, execution_started_at = CURRENT_TIMESTAMP(6),
       execution_lease_until = DATE_ADD(CURRENT_TIMESTAMP(6), INTERVAL ? SECOND),
       heartbeat_at = CURRENT_TIMESTAMP(6), updated_at = CURRENT_TIMESTAMP(6)
       WHERE turn_id = ? AND status = 'streaming'
         AND (execution_owner IS NULL OR (execution_owner = ? AND execution_lease_until > CURRENT_TIMESTAMP(6)))`,
      [owner, leaseSeconds, normalizeId(turnId), owner]
    );
    return Number(result?.affectedRows || 0) === 1;
  }

  async heartbeatExecutionLease(turnId, owner, { leaseSeconds = 120 } = {}) {
    if (!normalizeId(owner) || !Number.isInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 300) return false;
    const [result] = await this.db.query(
      `UPDATE app_chat_turns SET execution_lease_until = DATE_ADD(CURRENT_TIMESTAMP(6), INTERVAL ? SECOND),
       heartbeat_at = CURRENT_TIMESTAMP(6), updated_at = CURRENT_TIMESTAMP(6)
       WHERE turn_id = ? AND status = 'streaming' AND execution_owner = ? AND execution_lease_until > CURRENT_TIMESTAMP(6)`,
      [leaseSeconds, normalizeId(turnId), owner]
    );
    return Number(result?.affectedRows || 0) === 1;
  }

  async releaseExecutionLease(turnId, owner) {
    const [result] = await this.db.query(
      `UPDATE app_chat_turns SET execution_owner = NULL, execution_lease_until = NULL
       WHERE turn_id = ? AND execution_owner = ?`, [normalizeId(turnId), normalizeId(owner)]
    );
    return Number(result?.affectedRows || 0) === 1;
  }

  async withExecutionLease(turnId, owner, work) {
    const id = normalizeId(turnId), leaseOwner = normalizeId(owner);
    if (!id || !leaseOwner || leaseOwner.length > 191 || typeof work !== 'function') {
      throw Object.assign(new Error('CHAT_EXECUTION_LEASE_LOST'), { code: 'CHAT_EXECUTION_LEASE_LOST' });
    }
    const connection = await this.db.getConnection();
    const assertOwnedLease = async () => {
      const [rows] = await connection.query(
        `SELECT status, execution_owner,
          execution_lease_until > CURRENT_TIMESTAMP(6) AS execution_is_live
         FROM app_chat_turns WHERE turn_id = ? FOR UPDATE`, [id]
      );
      const turn = rows[0];
      if (!turn || turn.status !== 'streaming' || String(turn.execution_owner || '') !== leaseOwner || Number(turn.execution_is_live) !== 1) {
        throw Object.assign(new Error('CHAT_EXECUTION_LEASE_LOST'), { code: 'CHAT_EXECUTION_LEASE_LOST' });
      }
    };
    try {
      await connection.beginTransaction();
      await assertOwnedLease();
      // Final response persistence must use this connection. No model/network
      // calls belong inside the callback while the execution fence is locked.
      const result = await work(connection);
      // The lock protects ownership, but elapsed time can still expire a lease.
      // Roll back the persisted reply if the lease expired during the callback.
      await assertOwnedLease();
      await connection.commit();
      return result;
    } catch (error) {
      try { await connection.rollback(); } catch { /* Preserve the persistence/fence failure. */ }
      throw error;
    } finally { connection.release(); }
  }

  async beginAttempt({ attemptId, turnId, leaseOwner }) {
    await this.db.init();
    const id = normalizeId(attemptId);
    const parentId = normalizeId(turnId);
    if (!id || !parentId) throw Object.assign(new Error('INVALID_ATTEMPT_ID'), { code: 'INVALID_ATTEMPT_ID' });
    const now = new Date();
    try {
      const [result] = await this.db.query(
        `INSERT INTO app_chat_attempts (attempt_id, turn_id, status, started_at, updated_at)
         SELECT ?, turn_id, 'streaming', ?, ? FROM app_chat_turns
         WHERE turn_id = ? AND status = 'streaming' ${this.executionGuard(leaseOwner)}`,
        [id, now, now, parentId, ...(leaseOwner ? [leaseOwner] : [])]
      );
      this.assertExecutionMutation(result, leaseOwner);
    } catch (error) {
      if (error?.code !== 'ER_DUP_ENTRY') throw error;
      throw Object.assign(new Error('ATTEMPT_ID_CONFLICT'), { code: 'ATTEMPT_ID_CONFLICT' });
    }
  }

  async finishAttempt({ attemptId, status, errorCode = null, turnId, leaseOwner }) {
    const safeStatus = VALID_STATUSES.has(status) ? status : 'failed';
    const now = new Date();
    const [result] = await this.db.query(
      `UPDATE app_chat_attempts AS attempt INNER JOIN app_chat_turns AS turn ON turn.turn_id = attempt.turn_id
       SET attempt.status = ?, attempt.error_code = ?, attempt.finished_at = ?, attempt.updated_at = ?
       WHERE attempt.attempt_id = ? ${turnId ? 'AND turn.turn_id = ?' : ''} ${this.executionGuard(leaseOwner, 'turn')}`,
      [safeStatus === 'needs_review' ? 'failed' : safeStatus, errorCode, now, now, normalizeId(attemptId),
        ...(turnId ? [normalizeId(turnId)] : []), ...(leaseOwner ? [leaseOwner] : [])]
    );
    return this.assertExecutionMutation(result, leaseOwner);
  }

  async markTurn({ turnId, status, reply = null, model = null, tokenUsage = null, errorCode = null, leaseOwner }) {
    const safeStatus = VALID_STATUSES.has(status) ? status : 'failed';
    const now = new Date();
    const [result] = await this.db.query(
      `UPDATE app_chat_turns
       SET status = ?, reply = ?, model = ?, token_usage = ?, error_code = ?, completed_at = ?, updated_at = ?
       WHERE turn_id = ? ${this.executionGuard(leaseOwner)}`,
      [safeStatus, reply, model, tokenUsage ? JSON.stringify(tokenUsage) : null, errorCode, safeStatus === 'completed' ? now : null, now, normalizeId(turnId), ...(leaseOwner ? [leaseOwner] : [])]
    );
    return this.assertExecutionMutation(result, leaseOwner);
  }

}

module.exports = { ChatTurnRepository };
