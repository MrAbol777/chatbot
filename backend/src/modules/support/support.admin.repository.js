const { v4: uuidv4 } = require('uuid');
const {
  SupportRepository, CATEGORIES, STATUSES, mapMessage, sanitizeContext
} = require('./support.repository');

// ---- Admin-side constants ----
const PRIORITIES = new Set(['normal', 'high', 'urgent']);
const ACTIVE_STATUSES = Object.freeze(['open', 'in_progress', 'waiting_user']);
const REPLY_NEXT_STATUSES = new Set(['waiting_user', 'resolved', 'keep']);
// SLA: an active ticket whose oldest unanswered user message is older than this is "overdue".
const SUPPORT_SLA_HOURS = (() => {
  const value = Number(process.env.SUPPORT_SLA_HOURS);
  return Number.isFinite(value) && value >= 1 && value <= 24 * 30 ? value : 24;
})();
const SORTS = new Set(['activity', 'created', 'priority', 'unanswered']);
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE = 10000;
const MAX_QUERY = 120;
const MAX_BULK_IDS = 100;
const EXPORT_LIMIT = 5000;
const MAX_MESSAGE = 10000;
const MAX_TEMPLATES = 200;
const TEMPLATE_LIMITS = Object.freeze({ title: 120, body: 10000 });
const FIRST_RESPONSE_WINDOW_DAYS = 30;
const BULK_ACTIONS = new Set(['assign_me', 'status', 'priority', 'assign']);
const USERNAME_RE = /^[\p{L}\p{N}_.@-]{1,191}$/u;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HOUR_MS = 60 * 60 * 1000;

const STATUS_LABELS = Object.freeze({ open: 'باز', in_progress: 'در حال بررسی', waiting_user: 'منتظر کاربر', resolved: 'حل‌شده', closed: 'بسته‌شده' });
const PRIORITY_LABELS = Object.freeze({ normal: 'عادی', high: 'بالا', urgent: 'فوری' });
const CATEGORY_LABELS = Object.freeze({ technical: 'خطای فنی', account: 'حساب کاربری', billing: 'اعتبار و پرداخت', suggestion: 'پیشنهاد', other: 'موضوع دیگر' });

// Derived per-ticket values (index idx_support_messages_ticket_author keeps these cheap).
const LAST_ADMIN_REPLY_SQL = `(SELECT MAX(am.created_at) FROM app_support_messages am
  WHERE am.ticket_id = t.ticket_id AND am.author_type = 'admin' AND am.is_internal = 0)`;
const FIRST_ADMIN_REPLY_SQL = `(SELECT MIN(fm.created_at) FROM app_support_messages fm
  WHERE fm.ticket_id = t.ticket_id AND fm.author_type = 'admin' AND fm.is_internal = 0)`;
// Oldest user message that no public admin reply has answered yet (NULL = nothing pending).
const AWAITING_SINCE_SQL = `(SELECT MIN(um.created_at) FROM app_support_messages um
  WHERE um.ticket_id = t.ticket_id AND um.author_type = 'user'
    AND um.created_at > COALESCE(${LAST_ADMIN_REPLY_SQL}, '1000-01-01'))`;
const ACTIVE_SQL_LIST = ACTIVE_STATUSES.map((s) => `'${s}'`).join(', ');

const adminError = (code) => new Error(code);
const toLatinDigits = (value) => String(value || '')
  .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
const escapeLike = (value) => value.replace(/[\\%_]/g, (c) => `\\${c}`);
const clampInt = (value, min, max, fallback) => {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
};
const toList = (value) => {
  if (Array.isArray(value)) return value.flatMap(toList);
  if (typeof value !== 'string') return [];
  return value.split(',').map((item) => item.trim()).filter(Boolean);
};
const truthy = (value) => value === true || value === 1 || value === '1' || value === 'true';
const toDate = (value) => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== 'string' || !value.trim() || value.length > 40) return null;
  const date = new Date(value.trim());
  return Number.isNaN(date.getTime()) ? null : date;
};
const toIso = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
const sameInstant = (a, b) => {
  const left = a instanceof Date ? a : new Date(a);
  const right = b instanceof Date ? b : new Date(b);
  return !Number.isNaN(left.getTime()) && left.getTime() === right.getTime();
};
const normalizeUsername = (value) => {
  const text = String(value || '').trim();
  return USERNAME_RE.test(text) ? text : '';
};
const parseContext = (value) => {
  if (!value) return null;
  if (typeof value === 'string') {
    try { return sanitizeContext(JSON.parse(value)); } catch { return null; }
  }
  return sanitizeContext(value);
};

/**
 * Normalises raw query-string filters into a strictly whitelisted shape.
 * Unknown/invalid values are dropped instead of failing the whole request.
 */
function parseListFilters(raw = {}, adminUsername = '') {
  const statuses = [...new Set(toList(raw.status).filter((s) => STATUSES.has(s)))];
  const categories = [...new Set(toList(raw.category).filter((s) => CATEGORIES.has(s)))];
  const priorities = [...new Set(toList(raw.priority).filter((s) => PRIORITIES.has(s)))];
  let assignee = null;
  const rawAssignee = typeof raw.assignee === 'string' ? raw.assignee.trim() : '';
  if (rawAssignee === 'unassigned') assignee = { type: 'unassigned' };
  else if (rawAssignee === 'me') assignee = adminUsername ? { type: 'user', username: adminUsername, me: true } : null;
  else if (rawAssignee && normalizeUsername(rawAssignee)) assignee = { type: 'user', username: normalizeUsername(rawAssignee) };
  const query = typeof raw.q === 'string' ? raw.q.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_QUERY) : '';
  let from = toDate(raw.from);
  let to = toDate(raw.to);
  // A date-only "to" is inclusive of that whole day.
  if (to && typeof raw.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.to.trim())) to = new Date(to.getTime() + 24 * HOUR_MS);
  if (from && to && from > to) [from, to] = [to, from];
  const sort = SORTS.has(raw.sort) ? raw.sort : 'activity';
  return {
    statuses,
    categories,
    priorities,
    assignee,
    query,
    from,
    to,
    overdue: truthy(raw.overdue),
    unanswered: truthy(raw.unanswered),
    sort,
    page: clampInt(raw.page, 1, MAX_PAGE, 1),
    pageSize: clampInt(raw.pageSize, 1, MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE)
  };
}

const placeholders = (items) => items.map(() => '?').join(', ');

/** Builds the parameterised list SQL. Exported for tests. */
function buildListQuery(filters, { now = new Date(), slaHours = SUPPORT_SLA_HOURS } = {}) {
  const where = [];
  const params = [];
  if (filters.statuses.length) { where.push(`t.status IN (${placeholders(filters.statuses)})`); params.push(...filters.statuses); }
  if (filters.categories.length) { where.push(`t.category IN (${placeholders(filters.categories)})`); params.push(...filters.categories); }
  if (filters.priorities.length) { where.push(`t.priority IN (${placeholders(filters.priorities)})`); params.push(...filters.priorities); }
  if (filters.assignee?.type === 'unassigned') where.push('t.assigned_admin_username IS NULL');
  if (filters.assignee?.type === 'user') { where.push('t.assigned_admin_username = ?'); params.push(filters.assignee.username); }
  if (filters.from) { where.push('t.created_at >= ?'); params.push(filters.from); }
  if (filters.to) { where.push('t.created_at < ?'); params.push(filters.to); }
  if (filters.query) {
    const like = `%${escapeLike(filters.query)}%`;
    const latin = toLatinDigits(filters.query);
    const latinLike = `%${escapeLike(latin)}%`;
    const phoneDigits = latin.replace(/\D/g, '');
    const parts = ['t.ticket_code LIKE ?', 't.subject LIKE ?', 'u.name LIKE ?',
      'EXISTS (SELECT 1 FROM app_support_messages sm WHERE sm.ticket_id = t.ticket_id AND sm.body LIKE ?)'];
    params.push(latinLike.toUpperCase(), like, like, like);
    if (phoneDigits.length >= 3) { parts.push('u.phone LIKE ?'); params.push(`%${phoneDigits}%`); }
    where.push(`(${parts.join(' OR ')})`);
  }
  const inner = `SELECT t.*, u.name AS user_name, u.phone AS user_phone, u.age AS user_age,
      ${AWAITING_SINCE_SQL} AS awaiting_since, ${LAST_ADMIN_REPLY_SQL} AS last_admin_reply_at
    FROM app_support_tickets t JOIN app_users u ON u.user_id = t.user_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;

  const outer = [];
  const outerParams = [];
  if (filters.unanswered || filters.overdue) outer.push(`x.status IN (${ACTIVE_SQL_LIST}) AND x.awaiting_since IS NOT NULL`);
  if (filters.overdue) { outer.push('x.awaiting_since < ?'); outerParams.push(new Date(now.getTime() - slaHours * HOUR_MS)); }
  const outerClause = outer.length ? `WHERE ${outer.join(' AND ')}` : '';
  const orderBy = {
    activity: 'x.last_message_at DESC, x.ticket_id ASC',
    created: 'x.created_at DESC, x.ticket_id ASC',
    priority: "FIELD(x.priority, 'urgent', 'high', 'normal'), x.last_message_at DESC, x.ticket_id ASC",
    unanswered: 'x.awaiting_since IS NULL, x.awaiting_since ASC, x.last_message_at DESC, x.ticket_id ASC'
  }[filters.sort] || 'x.last_message_at DESC, x.ticket_id ASC';

  return {
    countSql: `SELECT COUNT(*) AS total FROM (${inner}) x ${outerClause}`,
    countParams: [...params, ...outerParams],
    listSql: `SELECT * FROM (${inner}) x ${outerClause} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    listParams: [...params, ...outerParams, filters.pageSize, (filters.page - 1) * filters.pageSize],
    exportSql: `SELECT * FROM (${inner}) x ${outerClause} ORDER BY ${orderBy} LIMIT ?`,
    exportParams: [...params, ...outerParams, EXPORT_LIMIT]
  };
}

function mapAdminTicket(row, { now = new Date(), slaHours = SUPPORT_SLA_HOURS } = {}) {
  const awaitingSince = toIso(row.awaiting_since);
  const active = ACTIVE_STATUSES.includes(row.status);
  const unanswered = Boolean(active && awaitingSince);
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
    lastMessageAt: toIso(row.last_message_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    resolvedAt: toIso(row.resolved_at),
    awaitingSince: unanswered ? awaitingSince : null,
    lastAdminReplyAt: toIso(row.last_admin_reply_at),
    unanswered,
    overdue: Boolean(unanswered && now.getTime() - new Date(awaitingSince).getTime() > slaHours * HOUR_MS)
  };
}

function describeChange(admin, field, from, to) {
  if (field === 'status') return `${admin} وضعیت را از «${STATUS_LABELS[from] || from}» به «${STATUS_LABELS[to] || to}» تغییر داد.`;
  if (field === 'priority') return `${admin} اولویت را از «${PRIORITY_LABELS[from] || from}» به «${PRIORITY_LABELS[to] || to}» تغییر داد.`;
  if (field === 'category') return `${admin} دسته را از «${CATEGORY_LABELS[from] || from}» به «${CATEGORY_LABELS[to] || to}» تغییر داد.`;
  if (field === 'assignee') {
    if (!to) return `${admin} مسئول تیکت (${from}) را برداشت؛ تیکت بدون مسئول شد.`;
    if (to === admin) return `${admin} تیکت را برداشت.`;
    return `${admin} تیکت را به ${to} واگذار کرد.`;
  }
  return `${admin} تیکت را به‌روزرسانی کرد.`;
}

/** Validates a PATCH body. Throws a coded error for anything outside the whitelist. */
function normalizeTicketChanges(body = {}, adminUsername = '') {
  const changes = {};
  if (body.status !== undefined) {
    if (!STATUSES.has(body.status)) throw adminError('INVALID_STATUS');
    changes.status = body.status;
  }
  if (body.priority !== undefined) {
    if (!PRIORITIES.has(body.priority)) throw adminError('INVALID_PRIORITY');
    changes.priority = body.priority;
  }
  if (body.category !== undefined) {
    if (!CATEGORIES.has(body.category)) throw adminError('INVALID_CATEGORY');
    changes.category = body.category;
  }
  if (body.assignToMe === true) {
    if (!normalizeUsername(adminUsername)) throw adminError('INVALID_ASSIGNEE');
    changes.assignee = normalizeUsername(adminUsername);
  } else if (body.assignee !== undefined) {
    if (body.assignee === null || body.assignee === '') changes.assignee = null;
    else {
      const username = typeof body.assignee === 'string' ? normalizeUsername(body.assignee) : '';
      if (!username) throw adminError('INVALID_ASSIGNEE');
      changes.assignee = username;
    }
  }
  if (!Object.keys(changes).length) throw adminError('NO_CHANGES');
  return changes;
}

function parseExpectedVersion(value) {
  if (value === undefined || value === null || value === '') return null;
  const date = toDate(value);
  if (!date) throw adminError('INVALID_VERSION');
  return date;
}

function normalizeTemplateInput(body = {}, { partial = false } = {}) {
  const result = {};
  if (!partial || body.title !== undefined) {
    const title = typeof body.title === 'string' ? body.title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
    if (!title) throw adminError('TEMPLATE_TITLE_REQUIRED');
    if (title.length > TEMPLATE_LIMITS.title) throw adminError('TEMPLATE_TITLE_TOO_LONG');
    result.title = title;
  }
  if (!partial || body.body !== undefined) {
    const text = typeof body.body === 'string' ? body.body.trim() : '';
    if (!text) throw adminError('TEMPLATE_BODY_REQUIRED');
    if (text.length > TEMPLATE_LIMITS.body) throw adminError('TEMPLATE_BODY_TOO_LONG');
    result.body = text;
  }
  if (!partial || body.category !== undefined) {
    if (body.category === null || body.category === undefined || body.category === '') result.category = null;
    else if (CATEGORIES.has(body.category)) result.category = body.category;
    else throw adminError('INVALID_CATEGORY');
  }
  if (partial && !Object.keys(result).length) throw adminError('NO_CHANGES');
  return result;
}

const mapTemplate = (row) => ({
  id: row.template_id,
  title: row.title,
  body: row.body,
  category: row.category || null,
  createdBy: row.created_by || null,
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at)
});

const CSV_HEADERS = ['کد', 'موضوع', 'کاربر', 'تلفن (پوشیده)', 'دسته', 'اولویت', 'وضعیت', 'مسئول', 'ایجاد', 'آخرین فعالیت', 'بدون پاسخ', 'معوق'];
function csvCell(value) {
  let text = value == null ? '' : String(value);
  // Neutralise spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
}

class SupportAdminRepository extends SupportRepository {
  constructor(db, options = {}) {
    super(db, options);
    this.slaHours = options.slaHours || SUPPORT_SLA_HOURS;
    this.clock = options.clock || (() => new Date());
  }

  async withTransaction(fn) {
    const connection = await this.db.getConnection();
    try {
      await connection.beginTransaction();
      const result = await fn(connection);
      await connection.commit();
      return result;
    } catch (error) {
      try { await connection.rollback(); } catch { /* ignore rollback failure */ }
      throw error;
    } finally {
      connection.release();
    }
  }

  async listTickets(filters) {
    const now = this.clock();
    const q = buildListQuery(filters, { now, slaHours: this.slaHours });
    const [countRows] = await this.db.query(q.countSql, q.countParams);
    const [rows] = await this.db.query(q.listSql, q.listParams);
    return {
      items: rows.map((row) => mapAdminTicket(row, { now, slaHours: this.slaHours })),
      page: filters.page,
      pageSize: filters.pageSize,
      total: Number(countRows?.[0]?.total || 0)
    };
  }

  async exportTickets(filters) {
    const now = this.clock();
    const q = buildListQuery(filters, { now, slaHours: this.slaHours });
    const [rows] = await this.db.query(q.exportSql, q.exportParams);
    return rows.map((row) => mapAdminTicket(row, { now, slaHours: this.slaHours }));
  }

  static toCsv(items, maskPhone) {
    const lines = [CSV_HEADERS.map(csvCell).join(',')];
    for (const item of items) {
      lines.push([
        item.code, item.subject, item.userName || '', maskPhone(item.userPhone) || '',
        CATEGORY_LABELS[item.category] || item.category, PRIORITY_LABELS[item.priority] || item.priority,
        STATUS_LABELS[item.status] || item.status, item.assignedAdminUsername || '',
        item.createdAt || '', item.lastMessageAt || '', item.unanswered ? 'بله' : 'خیر', item.overdue ? 'بله' : 'خیر'
      ].map(csvCell).join(','));
    }
    return `﻿${lines.join('\r\n')}\r\n`;
  }

  async getStats(adminUsername) {
    const now = this.clock();
    const cutoff = new Date(now.getTime() - this.slaHours * HOUR_MS);
    const [rows] = await this.db.query(
      `SELECT x.status AS status, COUNT(*) AS total,
          SUM(CASE WHEN x.status IN (${ACTIVE_SQL_LIST}) AND x.awaiting_since IS NOT NULL THEN 1 ELSE 0 END) AS unanswered,
          SUM(CASE WHEN x.status IN (${ACTIVE_SQL_LIST}) AND x.awaiting_since IS NOT NULL AND x.awaiting_since < ? THEN 1 ELSE 0 END) AS overdue,
          SUM(CASE WHEN x.status IN (${ACTIVE_SQL_LIST}) AND x.assigned_admin_username = ? THEN 1 ELSE 0 END) AS mine,
          SUM(CASE WHEN x.status IN (${ACTIVE_SQL_LIST}) AND x.assigned_admin_username IS NULL THEN 1 ELSE 0 END) AS unassigned
       FROM (SELECT t.status, t.assigned_admin_username, ${AWAITING_SINCE_SQL} AS awaiting_since FROM app_support_tickets t) x
       GROUP BY x.status`,
      [cutoff, String(adminUsername || '')]
    );
    const byStatus = { open: 0, in_progress: 0, waiting_user: 0, resolved: 0, closed: 0 };
    let unanswered = 0; let overdue = 0; let mine = 0; let unassigned = 0;
    for (const row of rows || []) {
      if (row.status in byStatus) byStatus[row.status] = Number(row.total || 0);
      unanswered += Number(row.unanswered || 0);
      overdue += Number(row.overdue || 0);
      mine += Number(row.mine || 0);
      unassigned += Number(row.unassigned || 0);
    }
    const since = new Date(now.getTime() - FIRST_RESPONSE_WINDOW_DAYS * 24 * HOUR_MS);
    const [frRows] = await this.db.query(
      `SELECT AVG(TIMESTAMPDIFF(SECOND, f.created_at, f.first_reply_at)) AS avg_seconds, COUNT(f.first_reply_at) AS sample
       FROM (SELECT t.created_at, ${FIRST_ADMIN_REPLY_SQL} AS first_reply_at FROM app_support_tickets t WHERE t.created_at >= ?) f`,
      [since]
    );
    const avg = frRows?.[0]?.avg_seconds;
    return {
      byStatus,
      active: byStatus.open + byStatus.in_progress + byStatus.waiting_user,
      unanswered,
      overdue,
      mine,
      unassigned,
      firstResponse: {
        averageSeconds: avg == null ? null : Math.round(Number(avg)),
        sample: Number(frRows?.[0]?.sample || 0),
        windowDays: FIRST_RESPONSE_WINDOW_DAYS
      },
      slaHours: this.slaHours,
      generatedAt: now.toISOString()
    };
  }

  async getTicketDetail(ticketId) {
    const id = UUID_RE.test(String(ticketId || '')) ? String(ticketId) : '';
    if (!id) return null;
    const now = this.clock();
    const [rows] = await this.db.query(
      `SELECT t.*, u.name AS user_name, u.phone AS user_phone, u.age AS user_age,
          ${AWAITING_SINCE_SQL} AS awaiting_since, ${LAST_ADMIN_REPLY_SQL} AS last_admin_reply_at
       FROM app_support_tickets t JOIN app_users u ON u.user_id = t.user_id WHERE t.ticket_id = ? LIMIT 1`,
      [id]
    );
    const row = rows?.[0];
    if (!row) return null;
    const [messages] = await this.db.query(
      'SELECT * FROM app_support_messages WHERE ticket_id = ? ORDER BY created_at ASC, message_id ASC',
      [id]
    );
    const [others] = await this.db.query(
      `SELECT ticket_id, ticket_code, subject, status, created_at, last_message_at FROM app_support_tickets
       WHERE user_id = ? AND ticket_id <> ? ORDER BY last_message_at DESC LIMIT 10`,
      [row.user_id, id]
    );
    const [otherCount] = await this.db.query(
      'SELECT COUNT(*) AS total FROM app_support_tickets WHERE user_id = ? AND ticket_id <> ?',
      [row.user_id, id]
    );
    const ticket = mapAdminTicket(row, { now, slaHours: this.slaHours });
    return {
      ...ticket,
      context: parseContext(row.context),
      messages: (messages || []).map((message) => {
        const mapped = mapMessage(message, row.user_name || 'کاربر');
        return {
          ...mapped,
          createdAt: toIso(mapped.createdAt),
          kind: mapped.authorType === 'system' ? (mapped.isInternal ? 'event' : 'system') : mapped.authorType === 'admin' ? (mapped.isInternal ? 'note' : 'reply') : 'user'
        };
      }),
      userTickets: (others || []).map((other) => ({
        id: other.ticket_id,
        code: other.ticket_code,
        subject: other.subject,
        status: other.status,
        createdAt: toIso(other.created_at),
        lastMessageAt: toIso(other.last_message_at)
      })),
      userTicketCount: Number(otherCount?.[0]?.total || 0)
    };
  }

  async getTicketPhone(ticketId) {
    const id = UUID_RE.test(String(ticketId || '')) ? String(ticketId) : '';
    if (!id) return null;
    const [rows] = await this.db.query(
      'SELECT u.phone AS user_phone FROM app_support_tickets t JOIN app_users u ON u.user_id = t.user_id WHERE t.ticket_id = ? LIMIT 1',
      [id]
    );
    return rows?.[0] ? { phone: rows[0].user_phone || null } : null;
  }

  async listAssignableAdmins() {
    const [rows] = await this.db.query(
      `SELECT username, role FROM app_admins WHERE LOWER(role) IN ('superadmin', 'admin', 'support') ORDER BY username ASC LIMIT 200`
    );
    return (rows || []).map((row) => ({ username: row.username, role: String(row.role || '').toLowerCase() }));
  }

  async assertAssignable(connection, username) {
    if (!username) return;
    const [rows] = await connection.query(
      `SELECT username, role FROM app_admins WHERE LOWER(role) IN ('superadmin', 'admin', 'support')`
    );
    // When admins live outside the table (env/JSON bootstrap) the list may be empty: format validation only.
    if (Array.isArray(rows) && rows.length && !rows.some((row) => row.username === username)) throw adminError('ASSIGNEE_NOT_FOUND');
  }

  async lockTicket(connection, id) {
    const [rows] = await connection.query(
      `SELECT ticket_id, status, priority, category, assigned_admin_username, updated_at, resolved_at
       FROM app_support_tickets WHERE ticket_id = ? LIMIT 1 FOR UPDATE`,
      [id]
    );
    if (!rows?.[0]) throw adminError('TICKET_NOT_FOUND');
    return rows[0];
  }

  async insertEvents(connection, id, adminUsername, events, timestamp) {
    let offset = 0;
    for (const body of events) {
      offset += 1;
      // author_type 'system' + is_internal=1 → admin-only audit event; user API filters is_internal rows.
      await connection.query(
        `INSERT INTO app_support_messages (message_id, ticket_id, author_type, author_id, body, is_internal, created_at)
         VALUES (?, ?, 'system', ?, ?, 1, ?)`,
        [uuidv4(), id, adminUsername, body, new Date(timestamp.getTime() + offset)]
      );
    }
  }

  /**
   * Applies whitelisted field changes under a row lock, with optional optimistic version check,
   * and records one admin-only system event per changed field.
   */
  async updateTicket(ticketId, adminUsername, changes, { expectedUpdatedAt = null } = {}) {
    const id = UUID_RE.test(String(ticketId || '')) ? String(ticketId) : '';
    if (!id) throw adminError('TICKET_NOT_FOUND');
    const admin = normalizeUsername(adminUsername) || 'admin';
    const outcome = await this.withTransaction(async (connection) => {
      const current = await this.lockTicket(connection, id);
      if (expectedUpdatedAt && !sameInstant(current.updated_at, expectedUpdatedAt)) throw adminError('TICKET_CONFLICT');
      const next = {
        status: changes.status ?? current.status,
        priority: changes.priority ?? current.priority,
        category: changes.category ?? current.category,
        assignee: changes.assignee !== undefined ? changes.assignee : (current.assigned_admin_username || null)
      };
      const events = [];
      if (next.status !== current.status) events.push(describeChange(admin, 'status', current.status, next.status));
      if (next.priority !== current.priority) events.push(describeChange(admin, 'priority', current.priority, next.priority));
      if (next.category !== current.category) events.push(describeChange(admin, 'category', current.category, next.category));
      if ((next.assignee || null) !== (current.assigned_admin_username || null)) {
        if (next.assignee && next.assignee !== admin) await this.assertAssignable(connection, next.assignee);
        events.push(describeChange(admin, 'assignee', current.assigned_admin_username, next.assignee));
      }
      if (!events.length) return { changed: false };
      const timestamp = this.clock();
      let resolvedAt = current.resolved_at || null;
      if (next.status !== current.status) resolvedAt = ['resolved', 'closed'].includes(next.status) ? timestamp : null;
      await connection.query(
        `UPDATE app_support_tickets SET status = ?, priority = ?, category = ?, assigned_admin_username = ?, resolved_at = ?, updated_at = ?
         WHERE ticket_id = ?`,
        [next.status, next.priority, next.category, next.assignee, resolvedAt, timestamp, id]
      );
      await this.insertEvents(connection, id, admin, events, timestamp);
      return { changed: true, events: events.length, from: current, to: next };
    });
    return { ...outcome, item: await this.getTicketDetail(id) };
  }

  async addReply(ticketId, adminUsername, { body, isInternal = false, nextStatus, expectedUpdatedAt = null } = {}) {
    const id = UUID_RE.test(String(ticketId || '')) ? String(ticketId) : '';
    if (!id) throw adminError('TICKET_NOT_FOUND');
    const text = typeof body === 'string' ? body.trim() : '';
    if (!text) throw adminError('MESSAGE_REQUIRED');
    if (text.length > MAX_MESSAGE) throw adminError('MESSAGE_TOO_LONG');
    const after = nextStatus === undefined || nextStatus === null || nextStatus === '' ? 'waiting_user' : nextStatus;
    if (!isInternal && !REPLY_NEXT_STATUSES.has(after)) throw adminError('INVALID_STATUS');
    const admin = normalizeUsername(adminUsername) || 'admin';
    await this.withTransaction(async (connection) => {
      const current = await this.lockTicket(connection, id);
      if (!isInternal && expectedUpdatedAt && !sameInstant(current.updated_at, expectedUpdatedAt)) throw adminError('TICKET_CONFLICT');
      const timestamp = this.clock();
      await connection.query(
        `INSERT INTO app_support_messages (message_id, ticket_id, author_type, author_id, body, is_internal, created_at)
         VALUES (?, ?, 'admin', ?, ?, ?, ?)`,
        [uuidv4(), id, admin, text, isInternal ? 1 : 0, timestamp]
      );
      // Internal notes are invisible to the user and must not alter ticket status/ordering/version.
      if (isInternal) return;
      const status = after === 'keep' ? current.status : after;
      const assignee = current.assigned_admin_username || admin;
      const resolvedAt = status === current.status ? (current.resolved_at || null) : (['resolved', 'closed'].includes(status) ? timestamp : null);
      await connection.query(
        `UPDATE app_support_tickets SET status = ?, assigned_admin_username = ?, resolved_at = ?, updated_at = ?, last_message_at = ?
         WHERE ticket_id = ?`,
        [status, assignee, resolvedAt, timestamp, timestamp, id]
      );
      const events = [];
      if (!current.assigned_admin_username) events.push(describeChange(admin, 'assignee', null, admin));
      // A plain reply implies "waiting for user"; only explicit transitions are logged as events.
      if (status !== current.status && status !== 'waiting_user') events.push(describeChange(admin, 'status', current.status, status));
      await this.insertEvents(connection, id, admin, events, timestamp);
    });
    return this.getTicketDetail(id);
  }

  async bulkUpdate(ids, adminUsername, action, value) {
    if (!BULK_ACTIONS.has(action)) throw adminError('INVALID_BULK_ACTION');
    if (!Array.isArray(ids)) throw adminError('INVALID_IDS');
    const unique = [...new Set(ids.map((item) => String(item || '').trim()))];
    if (!unique.length || unique.length > MAX_BULK_IDS || unique.some((item) => !UUID_RE.test(item))) throw adminError('INVALID_IDS');
    let changes;
    if (action === 'assign_me') changes = normalizeTicketChanges({ assignToMe: true }, adminUsername);
    else if (action === 'status') changes = normalizeTicketChanges({ status: value }, adminUsername);
    else if (action === 'priority') changes = normalizeTicketChanges({ priority: value }, adminUsername);
    else changes = normalizeTicketChanges({ assignee: value }, adminUsername);
    const updated = [];
    const unchanged = [];
    const failed = [];
    for (const id of unique) {
      try {
        const result = await this.updateTicket(id, adminUsername, changes);
        (result.changed ? updated : unchanged).push(id);
      } catch (error) {
        failed.push({ id, error: error?.message || 'FAILED' });
      }
    }
    return { updated, unchanged, failed, changes };
  }

  // ---- Reply templates ----
  async listTemplates() {
    const [rows] = await this.db.query(
      `SELECT * FROM app_support_reply_templates ORDER BY title ASC LIMIT ${MAX_TEMPLATES}`
    );
    return (rows || []).map(mapTemplate);
  }

  async getTemplate(id) {
    if (!UUID_RE.test(String(id || ''))) return null;
    const [rows] = await this.db.query('SELECT * FROM app_support_reply_templates WHERE template_id = ? LIMIT 1', [String(id)]);
    return rows?.[0] ? mapTemplate(rows[0]) : null;
  }

  async createTemplate(input, adminUsername) {
    const clean = normalizeTemplateInput(input);
    const [countRows] = await this.db.query('SELECT COUNT(*) AS total FROM app_support_reply_templates');
    if (Number(countRows?.[0]?.total || 0) >= MAX_TEMPLATES) throw adminError('TEMPLATE_LIMIT_REACHED');
    const id = uuidv4();
    const timestamp = this.clock();
    await this.db.query(
      `INSERT INTO app_support_reply_templates (template_id, title, body, category, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, clean.title, clean.body, clean.category, normalizeUsername(adminUsername) || null, timestamp, timestamp]
    );
    return this.getTemplate(id);
  }

  async updateTemplate(id, input) {
    if (!UUID_RE.test(String(id || ''))) throw adminError('TEMPLATE_NOT_FOUND');
    const clean = normalizeTemplateInput(input, { partial: true });
    const sets = [];
    const params = [];
    for (const key of ['title', 'body', 'category']) {
      if (clean[key] !== undefined) { sets.push(`${key} = ?`); params.push(clean[key]); }
    }
    sets.push('updated_at = ?');
    params.push(this.clock(), String(id));
    const [result] = await this.db.query(`UPDATE app_support_reply_templates SET ${sets.join(', ')} WHERE template_id = ?`, params);
    if (Number(result?.affectedRows) !== 1) throw adminError('TEMPLATE_NOT_FOUND');
    return this.getTemplate(id);
  }

  async deleteTemplate(id) {
    if (!UUID_RE.test(String(id || ''))) throw adminError('TEMPLATE_NOT_FOUND');
    const [result] = await this.db.query('DELETE FROM app_support_reply_templates WHERE template_id = ?', [String(id)]);
    if (Number(result?.affectedRows) !== 1) throw adminError('TEMPLATE_NOT_FOUND');
    return true;
  }
}

module.exports = {
  SupportAdminRepository,
  parseListFilters,
  buildListQuery,
  mapAdminTicket,
  normalizeTicketChanges,
  normalizeTemplateInput,
  parseExpectedVersion,
  describeChange,
  csvCell,
  PRIORITIES,
  ACTIVE_STATUSES,
  SUPPORT_SLA_HOURS,
  MAX_BULK_IDS,
  EXPORT_LIMIT,
  MAX_MESSAGE,
  STATUS_LABELS,
  PRIORITY_LABELS,
  CATEGORY_LABELS
};
