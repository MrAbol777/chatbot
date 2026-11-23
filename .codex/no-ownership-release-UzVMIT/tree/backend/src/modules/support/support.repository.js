const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');

const CATEGORIES = new Set(['technical', 'account', 'billing', 'suggestion', 'other']);
const STATUSES = new Set(['open', 'in_progress', 'waiting_user', 'resolved', 'closed']);
const PAGE_SIZE = 30;
const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_LIMITS = Object.freeze({ ticketsPerHour: 5, messagesPerHour: 30, maxActiveTickets: 10 });
const SUPPORT_AUTHOR_NAME = 'پشتیبانی دانوآ';
const REOPEN_SYSTEM_MESSAGE = 'درخواست توسط کاربر دوباره باز شد.';
const CONTEXT_FIELDS = Object.freeze({ sourcePath: 300, pageUrl: 500, userAgent: 400, viewport: 20 });

const now = () => new Date();
const cleanText = (value, max) => String(value || '').trim().slice(0, max);
const normalizeId = (value) => {
  const id = String(value || '').trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ? id : '';
};
const makeCode = () => `SUP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

const supportError = (code) => new Error(code);

// Strips query string / hash so tokens in URLs are never stored.
function stripUrlNoise(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      return `${url.origin}${url.pathname}`;
    } catch { /* fall through to manual stripping */ }
  }
  return raw.split('#')[0].split('?')[0];
}

// Whitelist of client-supplied ticket context; everything else is dropped.
function sanitizeContext(context) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return null;
  const result = {};
  for (const [key, max] of Object.entries(CONTEXT_FIELDS)) {
    const value = context[key];
    if (typeof value !== 'string') continue;
    let text = value.replace(/[\u0000-\u001f\u007f]/g, ' ');
    if (key === 'sourcePath' || key === 'pageUrl') text = stripUrlNoise(text);
    text = text.trim().slice(0, max);
    if (text) result[key] = text;
  }
  return Object.keys(result).length ? result : null;
}

function mapMessage(row, userName = null) {
  return {
    id: row.message_id,
    authorType: row.author_type,
    authorId: row.author_id || null,
    authorName: row.author_type === 'admin' ? SUPPORT_AUTHOR_NAME : row.author_type === 'system' ? 'دانوآ' : (userName || 'شما'),
    body: row.body,
    isInternal: Boolean(row.is_internal),
    createdAt: row.created_at
  };
}

function mapTicket(row, messages = []) {
  return {
    id: row.ticket_id,
    code: row.ticket_code,
    userId: row.user_id,
    userName: row.user_name || null,
    userPhone: row.user_phone || null,
    userAge: row.user_age == null ? null : Number(row.user_age),
    subject: row.subject,
    category: row.category,
    priority: row.priority,
    status: row.status,
    assignedAdminUsername: row.assigned_admin_username || null,
    lastMessageAt: row.last_message_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at,
    context: row.context || null,
    messages
  };
}

// User-facing shape: no admin identity, phone/age or internal notes.
function mapTicketForUser(ticket) {
  if (!ticket) return null;
  const { userPhone, userAge, assignedAdminUsername, userName, messages, ...safe } = ticket;
  return {
    ...safe,
    messages: (messages || [])
      .filter((message) => !message.isInternal)
      .map((message) => ({
        id: message.id,
        authorType: message.authorType,
        authorName: message.authorType === 'admin' ? SUPPORT_AUTHOR_NAME : message.authorName,
        body: message.body,
        createdAt: message.createdAt
      }))
  };
}

class SupportRepository {
  constructor(db, options = {}) {
    this.db = db;
    this.limits = { ...DEFAULT_LIMITS, ...(options.limits || {}) };
  }

  // Serialises per-user quota checks inside a transaction.
  async lockUser(connection, userId) {
    await connection.query('SELECT user_id FROM app_users WHERE user_id = ? FOR UPDATE', [userId]);
  }

  async countRows(connection, sql, params) {
    const [rows] = await connection.query(sql, params);
    return Number(rows?.[0]?.total || 0);
  }

  async assertMessageQuota(connection, userId) {
    const recent = await this.countRows(
      connection,
      `SELECT COUNT(*) AS total FROM app_support_messages WHERE author_type = 'user' AND author_id = ? AND created_at > ?`,
      [userId, new Date(Date.now() - HOUR_MS)]
    );
    if (recent >= this.limits.messagesPerHour) throw supportError('MESSAGE_RATE_LIMITED');
  }

  async createTicket({ userId, subject, category = 'technical', message, context = null }) {
    const cleanUserId = cleanText(userId, 191);
    const cleanSubject = cleanText(subject, 255);
    const cleanMessage = cleanText(message, 10000);
    const cleanCategory = CATEGORIES.has(category) ? category : 'other';
    if (!cleanUserId) throw new Error('USER_REQUIRED');
    if (!cleanSubject) throw new Error('SUBJECT_REQUIRED');
    if (!cleanMessage) throw new Error('MESSAGE_REQUIRED');

    const safeContext = sanitizeContext(context);
    const ticketId = uuidv4();
    const messageId = uuidv4();
    const timestamp = now();
    const connection = await this.db.getConnection();
    try {
      await connection.beginTransaction();
      await this.lockUser(connection, cleanUserId);
      const recentTickets = await this.countRows(
        connection,
        'SELECT COUNT(*) AS total FROM app_support_tickets WHERE user_id = ? AND created_at > ?',
        [cleanUserId, new Date(Date.now() - HOUR_MS)]
      );
      if (recentTickets >= this.limits.ticketsPerHour) throw supportError('TICKET_RATE_LIMITED');
      const activeTickets = await this.countRows(
        connection,
        `SELECT COUNT(*) AS total FROM app_support_tickets WHERE user_id = ? AND status NOT IN ('resolved', 'closed')`,
        [cleanUserId]
      );
      if (activeTickets >= this.limits.maxActiveTickets) throw supportError('TOO_MANY_OPEN_TICKETS');
      await this.assertMessageQuota(connection, cleanUserId);
      await connection.query(
        `INSERT INTO app_support_tickets
          (ticket_id, ticket_code, user_id, subject, context, category, priority, status, last_message_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'normal', 'open', ?, ?, ?)`,
        [ticketId, makeCode(), cleanUserId, cleanSubject, safeContext ? JSON.stringify(safeContext) : null, cleanCategory, timestamp, timestamp, timestamp]
      );
      await connection.query(
        `INSERT INTO app_support_messages
          (message_id, ticket_id, author_type, author_id, body, created_at)
         VALUES (?, ?, 'user', ?, ?, ?)`,
        [messageId, ticketId, cleanUserId, cleanMessage, timestamp]
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return this.getForUser(ticketId, cleanUserId);
  }

  async listForUser(userId) {
    const [rows] = await this.db.query(
      `SELECT * FROM app_support_tickets WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100`,
      [String(userId)]
    );
    return rows.map((row) => mapTicketForUser(mapTicket(row)));
  }

  async getForUser(ticketId, userId) {
    const id = normalizeId(ticketId);
    if (!id) return null;
    const [rows] = await this.db.query(
      `SELECT * FROM app_support_tickets WHERE ticket_id = ? AND user_id = ? LIMIT 1`,
      [id, String(userId)]
    );
    if (!rows[0]) return null;
    const [messages] = await this.db.query(
      `SELECT * FROM app_support_messages WHERE ticket_id = ? AND is_internal = 0 ORDER BY created_at ASC`,
      [id]
    );
    return mapTicketForUser(mapTicket(rows[0], messages.map((row) => mapMessage(row))));
  }

  async addUserMessage(ticketId, userId, body) {
    const id = normalizeId(ticketId);
    const cleanBody = cleanText(body, 10000);
    if (!id) throw new Error('TICKET_NOT_FOUND');
    if (!cleanBody) throw new Error('MESSAGE_REQUIRED');
    const cleanUserId = String(userId);
    const timestamp = now();
    const connection = await this.db.getConnection();
    try {
      await connection.beginTransaction();
      await this.lockUser(connection, cleanUserId);
      const [ticketRows] = await connection.query(
        'SELECT status FROM app_support_tickets WHERE ticket_id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
        [id, cleanUserId]
      );
      if (!ticketRows?.[0]) throw supportError('TICKET_NOT_FOUND');
      await this.assertMessageQuota(connection, cleanUserId);
      const reopened = ['resolved', 'closed'].includes(ticketRows[0].status);
      const [result] = await connection.query(
        `UPDATE app_support_tickets SET status = 'open', resolved_at = NULL, updated_at = ?, last_message_at = ?
         WHERE ticket_id = ? AND user_id = ?`,
        [timestamp, timestamp, id, cleanUserId]
      );
      if (Number(result.affectedRows) !== 1) throw supportError('TICKET_NOT_FOUND');
      await connection.query(
        `INSERT INTO app_support_messages (message_id, ticket_id, author_type, author_id, body, created_at)
         VALUES (?, ?, 'user', ?, ?, ?)`,
        [uuidv4(), id, cleanUserId, cleanBody, timestamp]
      );
      if (reopened) {
        await connection.query(
          `INSERT INTO app_support_messages (message_id, ticket_id, author_type, author_id, body, created_at)
           VALUES (?, ?, 'system', NULL, ?, ?)`,
          [uuidv4(), id, REOPEN_SYSTEM_MESSAGE, new Date(timestamp.getTime() + 1)]
        );
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return this.getForUser(id, cleanUserId);
  }

  async listForAdmin({ status, query, page = 1, pageSize = PAGE_SIZE }) {
    const cleanStatus = STATUSES.has(status) ? status : '';
    const cleanQuery = cleanText(query, 120);
    const size = Math.min(Math.max(Number(pageSize) || PAGE_SIZE, 1), 100);
    const currentPage = Math.max(Number(page) || 1, 1);
    const where = [];
    const params = [];
    if (cleanStatus) { where.push('t.status = ?'); params.push(cleanStatus); }
    if (cleanQuery) {
      where.push('(t.ticket_code LIKE ? OR t.subject LIKE ? OR u.name LIKE ? OR u.user_id LIKE ?)');
      const like = `%${cleanQuery}%`;
      params.push(like, like, like, like);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [countRows] = await this.db.query(
      `SELECT COUNT(*) AS total FROM app_support_tickets t JOIN app_users u ON u.user_id = t.user_id ${clause}`,
      params
    );
    const [rows] = await this.db.query(
      `SELECT t.*, u.name AS user_name, u.phone AS user_phone, u.age AS user_age
       FROM app_support_tickets t JOIN app_users u ON u.user_id = t.user_id
       ${clause} ORDER BY FIELD(t.status, 'open', 'in_progress', 'waiting_user', 'resolved', 'closed'), t.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, size, (currentPage - 1) * size]
    );
    return {
      items: rows.map((row) => mapTicket(row)),
      page: currentPage,
      pageSize: size,
      total: Number(countRows[0]?.total || 0)
    };
  }

  async getForAdmin(ticketId) {
    const id = normalizeId(ticketId);
    if (!id) return null;
    const [rows] = await this.db.query(
      `SELECT t.*, u.name AS user_name, u.phone AS user_phone, u.age AS user_age
       FROM app_support_tickets t JOIN app_users u ON u.user_id = t.user_id WHERE t.ticket_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) return null;
    const [messages] = await this.db.query(
      `SELECT * FROM app_support_messages WHERE ticket_id = ? ORDER BY created_at ASC`,
      [id]
    );
    return mapTicket(rows[0], messages.map((row) => mapMessage(row, rows[0].user_name || 'کاربر')));
  }

  async addAdminMessage(ticketId, adminUsername, body, isInternal = false) {
    const id = normalizeId(ticketId);
    const cleanBody = cleanText(body, 10000);
    if (!id) throw new Error('TICKET_NOT_FOUND');
    if (!cleanBody) throw new Error('MESSAGE_REQUIRED');
    const timestamp = now();
    const [ticketRows] = await this.db.query('SELECT ticket_id FROM app_support_tickets WHERE ticket_id = ? LIMIT 1', [id]);
    if (!ticketRows[0]) throw new Error('TICKET_NOT_FOUND');
    await this.db.query(
      `INSERT INTO app_support_messages (message_id, ticket_id, author_type, author_id, body, is_internal, created_at)
       VALUES (?, ?, 'admin', ?, ?, ?, ?)`,
      [uuidv4(), id, cleanText(adminUsername, 191), cleanBody, isInternal ? 1 : 0, timestamp]
    );
    // Internal notes are invisible to the user and must not alter ticket status/ordering.
    if (!isInternal) {
      await this.db.query(
        `UPDATE app_support_tickets SET updated_at = ?, last_message_at = ?, assigned_admin_username = ?, status = 'waiting_user'
         WHERE ticket_id = ?`,
        [timestamp, timestamp, cleanText(adminUsername, 191), id]
      );
    }
    return this.getForAdmin(id);
  }

  async updateStatus(ticketId, adminUsername, status) {
    const id = normalizeId(ticketId);
    if (!id || !STATUSES.has(status)) throw new Error('INVALID_STATUS');
    const timestamp = now();
    const [result] = await this.db.query(
      `UPDATE app_support_tickets SET status = ?, assigned_admin_username = ?, updated_at = ?, resolved_at = ? WHERE ticket_id = ?`,
      [status, cleanText(adminUsername, 191), timestamp, status === 'resolved' || status === 'closed' ? timestamp : null, id]
    );
    if (Number(result.affectedRows) !== 1) throw new Error('TICKET_NOT_FOUND');
    return this.getForAdmin(id);
  }
}

module.exports = {
  SupportRepository, CATEGORIES, STATUSES, DEFAULT_LIMITS, REOPEN_SYSTEM_MESSAGE,
  sanitizeContext, mapTicketForUser, mapMessage
};
