'use strict';

// Read-only SQL for the per-user timeline. Every query selects an explicit
// allow-list of columns: chat `content`, image/video prompts and ticket
// subjects are never read from the database here.

const OPTIONAL_SCHEMA_ERRORS = new Set(['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR']);

const escapeLike = (value) => String(value).replace(/[\\%_]/g, (ch) => `\\${ch}`);

class UserTimelineRepository {
  constructor(db) {
    this.db = db;
  }

  // A missing optional table/column must never break the whole timeline.
  async optionalRows(sql, params = []) {
    try {
      await this.db.init();
      return (await this.db.query(sql, params))[0];
    } catch (error) {
      if (OPTIONAL_SCHEMA_ERRORS.has(error?.code)) return [];
      throw error;
    }
  }

  async getUser(userId) {
    await this.db.init();
    const [rows] = await this.db.query(
      'SELECT user_id, name, age, phone, is_banned, registered_at, last_active FROM app_users WHERE user_id = ? LIMIT 1',
      [userId]
    );
    return rows[0] || null;
  }

  /**
   * Users page with 7-day problem counters. Counters are grouped subqueries
   * joined onto the user table so that filter, sort and total are exact over
   * the whole table (a page-local sort could not surface problem users first).
   */
  async listUsers({ q = '', filter = 'all', limit = 50, offset = 0, since, thresholds }) {
    const { errors, generations, serverErrors } = thresholds;
    const where = [];
    const whereParams = [];
    if (q) {
      const escaped = escapeLike(q);
      where.push("(u.user_id = ? OR u.user_id LIKE ? ESCAPE '\\\\' OR u.name LIKE ? ESCAPE '\\\\' OR u.phone LIKE ? ESCAPE '\\\\')");
      whereParams.push(q, `${escaped}%`, `%${escaped}%`, `%${escaped}%`);
    }
    if (filter === 'inactive') {
      where.push('(u.last_active IS NULL OR u.last_active < ?)');
      whereParams.push(since);
    }
    const healthExpr = `(CASE
      WHEN COALESCE(e.c,0) >= ${Number(errors)} OR COALESCE(g.c,0) >= ${Number(generations)} OR COALESCE(r.c,0) >= ${Number(serverErrors)} THEN 0
      WHEN COALESCE(e.c,0) > 0 OR COALESCE(g.c,0) > 0 OR COALESCE(r.c,0) > 0 THEN 1
      ELSE 2 END)`;
    const counterWhere = filter === 'problems' ? [`${healthExpr} < 2`] : [];
    const whereSql = [...where, ...counterWhere].length ? `WHERE ${[...where, ...counterWhere].join(' AND ')}` : '';

    const fromSql = `FROM app_users u
      LEFT JOIN (SELECT user_id, COUNT(*) AS c FROM app_app_errors WHERE user_id IS NOT NULL AND created_at >= ? GROUP BY user_id) e ON e.user_id = u.user_id
      LEFT JOIN (SELECT user_id, COUNT(*) AS c FROM app_request_metrics WHERE user_id IS NOT NULL AND status_code >= 500 AND created_at >= ? GROUP BY user_id) r ON r.user_id = u.user_id
      LEFT JOIN (
        SELECT user_id, COUNT(*) AS c FROM (
          SELECT user_id FROM image_generations WHERE status = 'ERROR' AND created_at >= ?
          UNION ALL
          SELECT user_id FROM app_video_generations WHERE status = 'failed' AND created_at >= ?
        ) f GROUP BY user_id
      ) g ON g.user_id = u.user_id`;
    const baseParams = [since, since, since, since, ...whereParams];

    try {
      await this.db.init();
      const [rows] = await this.db.query(
        `SELECT u.user_id, u.name, u.phone, u.registered_at, u.last_active, u.is_banned,
                COALESCE(e.c,0) AS errors_7d, COALESCE(r.c,0) AS failed_requests_7d, COALESCE(g.c,0) AS failed_generations_7d
         ${fromSql} ${whereSql}
         ORDER BY ${healthExpr} ASC, (u.last_active IS NULL) ASC, u.last_active DESC, u.user_id ASC
         LIMIT ? OFFSET ?`,
        [...baseParams, limit, offset]
      );
      const [totals] = await this.db.query(`SELECT COUNT(*) AS total ${fromSql} ${whereSql}`, baseParams);
      return { rows, total: Number(totals[0]?.total || 0) };
    } catch (error) {
      if (!OPTIONAL_SCHEMA_ERRORS.has(error?.code)) throw error;
      // A counter table/column is missing: degrade to the plain user list with zero counters.
      if (filter === 'problems') return { rows: [], total: 0 };
      const plainSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const [rows] = await this.db.query(
        `SELECT u.user_id, u.name, u.phone, u.registered_at, u.last_active, u.is_banned,
                0 AS errors_7d, 0 AS failed_requests_7d, 0 AS failed_generations_7d
         FROM app_users u ${plainSql}
         ORDER BY (u.last_active IS NULL) ASC, u.last_active DESC, u.user_id ASC LIMIT ? OFFSET ?`,
        [...whereParams, limit, offset]
      );
      const [totals] = await this.db.query(`SELECT COUNT(*) AS total FROM app_users u ${plainSql}`, whereParams);
      return { rows, total: Number(totals[0]?.total || 0) };
    }
  }

  fetchAccountEvents(userId, { from, before, limit }) {
    return this.optionalRows(
      `SELECT id, event_type, category, created_at FROM app_events
       WHERE user_id = ? AND created_at >= ? AND created_at < ?
         AND event_type IN ('message_sent','message_received','supervised_otp_verified')
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [userId, from, before, limit + 1]
    );
  }

  fetchChatFailures(userId, { from, before, limit }) {
    return this.optionalRows(
      `SELECT message_id, model, response_time_ms, error_code, created_at FROM app_chat_messages
       WHERE user_id = ? AND role = 'assistant' AND error_code IS NOT NULL AND created_at >= ? AND created_at < ?
       ORDER BY created_at DESC, message_id DESC LIMIT ?`,
      [userId, from, before, limit + 1]
    );
  }

  // Rows may yield a "requested" event at created_at and a terminal event at
  // updated_at, so they are ordered/limited by the later of the two.
  fetchImages(userId, { from, before, limit }) {
    return this.optionalRows(
      `SELECT id, status, operation, provider, model_runtime_value, error, created_at, updated_at FROM image_generations
       WHERE user_id = ? AND deleted_at IS NULL AND updated_at >= ? AND created_at < ?
       ORDER BY updated_at DESC, id DESC LIMIT ?`,
      [userId, from, before, limit + 1]
    );
  }

  fetchVideos(userId, { from, before, limit }) {
    return this.optionalRows(
      `SELECT id, status, provider, model_key, safe_error_code, created_at, completed_at, failed_at, updated_at FROM app_video_generations
       WHERE user_id = ? AND updated_at >= ? AND created_at < ?
       ORDER BY updated_at DESC, id DESC LIMIT ?`,
      [userId, from, before, limit + 1]
    );
  }

  fetchFailedRequests(userId, { from, before, limit }) {
    return this.optionalRows(
      `SELECT id, request_id, method, route, status_code, duration_ms, created_at FROM app_request_metrics
       WHERE user_id = ? AND status_code >= 400 AND created_at >= ? AND created_at < ?
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [userId, from, before, limit + 1]
    );
  }

  fetchErrors(userId, { from, before, limit }) {
    return this.optionalRows(
      `SELECT id, request_id, fingerprint, error_type, endpoint, status_code, LEFT(details, 1000) AS details, created_at FROM app_app_errors
       WHERE user_id = ? AND created_at >= ? AND created_at < ?
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [userId, from, before, limit + 1]
    );
  }

  fetchReceipts(userId, { from, before, limit }) {
    return this.optionalRows(
      `SELECT receipt_id, status, declared_toman, approved_noa, submitted_at, reviewed_at FROM app_noa_receipts
       WHERE user_id = ? AND COALESCE(reviewed_at, submitted_at) >= ? AND submitted_at < ?
       ORDER BY COALESCE(reviewed_at, submitted_at) DESC, receipt_id DESC LIMIT ?`,
      [userId, from, before, limit + 1]
    );
  }

  fetchNoaCharges(userId, { from, before, limit }) {
    return this.optionalRows(
      `SELECT l.transaction_id, l.amount, l.action_key, l.created_at
       FROM app_noa_transaction_logs l JOIN app_noa_wallets w ON w.wallet_id = l.wallet_id
       WHERE w.user_id = ? AND l.entry_type = 'capture' AND l.amount <> 0 AND l.created_at >= ? AND l.created_at < ?
       ORDER BY l.created_at DESC, l.transaction_id DESC LIMIT ?`,
      [userId, from, before, limit + 1]
    );
  }

  fetchTickets(userId, { from, before, limit }) {
    return this.optionalRows(
      `SELECT ticket_id, ticket_code, category, status, created_at, resolved_at FROM app_support_tickets
       WHERE user_id = ? AND COALESCE(resolved_at, created_at) >= ? AND created_at < ?
       ORDER BY COALESCE(resolved_at, created_at) DESC, ticket_id DESC LIMIT ?`,
      [userId, from, before, limit + 1]
    );
  }

  /** Range counters; each is an independent optional query. */
  async getSummary(userId, { from, to }) {
    const one = async (sql, params) => (await this.optionalRows(sql, params))[0] || {};
    const [requests, errors, chat, images, videos, tickets, lastError] = await Promise.all([
      one(`SELECT COUNT(*) AS requests, COALESCE(SUM(status_code >= 400),0) AS failed, COALESCE(SUM(status_code >= 500),0) AS server
           FROM app_request_metrics WHERE user_id = ? AND created_at >= ? AND created_at < ?`, [userId, from, to]),
      one('SELECT COUNT(*) AS total FROM app_app_errors WHERE user_id = ? AND created_at >= ? AND created_at < ?', [userId, from, to]),
      one("SELECT COUNT(*) AS total FROM app_events WHERE user_id = ? AND event_type = 'message_sent' AND created_at >= ? AND created_at < ?", [userId, from, to]),
      one(`SELECT COUNT(*) AS total, COALESCE(SUM(status = 'ERROR'),0) AS failed FROM image_generations
           WHERE user_id = ? AND deleted_at IS NULL AND created_at >= ? AND created_at < ?`, [userId, from, to]),
      one(`SELECT COUNT(*) AS total, COALESCE(SUM(status = 'failed'),0) AS failed FROM app_video_generations
           WHERE user_id = ? AND created_at >= ? AND created_at < ?`, [userId, from, to]),
      one('SELECT COUNT(*) AS total FROM app_support_tickets WHERE user_id = ? AND created_at >= ? AND created_at < ?', [userId, from, to]),
      one(`SELECT error_type, endpoint, request_id, created_at FROM app_app_errors
           WHERE user_id = ? AND created_at >= ? AND created_at < ? ORDER BY created_at DESC, id DESC LIMIT 1`, [userId, from, to])
    ]);
    return { requests, errors, chat, images, videos, tickets, lastError: lastError.created_at ? lastError : null };
  }
}

module.exports = { UserTimelineRepository, escapeLike };
