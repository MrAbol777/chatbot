'use strict';

const { redactFirstLine } = require('./redact');

const USER_ID_PATTERN = /^[A-Za-z0-9._:@-]{1,191}$/;
const RANGES = { '24h': 24 * 3600 * 1000, '7d': 7 * 24 * 3600 * 1000, '30d': 30 * 24 * 3600 * 1000, '90d': 90 * 24 * 3600 * 1000 };
const DEFAULT_RANGE = '7d';
const KINDS = new Set(['account', 'chat', 'image', 'video', 'payment', 'support', 'request', 'error']);
const USER_FILTERS = new Set(['all', 'problems', 'inactive']);

const DEFAULT_TIMELINE_LIMIT = 100;
const MAX_TIMELINE_LIMIT = 200;
const DEFAULT_USERS_LIMIT = 50;
const MAX_USERS_LIMIT = 100;

// Health thresholds over the trailing HEALTH_WINDOW_MS.
const HEALTH_WINDOW_MS = 7 * 24 * 3600 * 1000;
const PROBLEM_ERRORS_THRESHOLD = 3;
const PROBLEM_FAILED_GENERATIONS_THRESHOLD = 3;
const PROBLEM_SERVER_ERRORS_THRESHOLD = 5;
const HEALTH_THRESHOLDS = Object.freeze({
  errors: PROBLEM_ERRORS_THRESHOLD,
  generations: PROBLEM_FAILED_GENERATIONS_THRESHOLD,
  serverErrors: PROBLEM_SERVER_ERRORS_THRESHOLD
});

const httpError = (statusCode, code) => Object.assign(new Error(code), { statusCode, code });

const toDate = (value) => {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};
const toIso = (value) => toDate(value)?.toISOString() ?? null;
const toNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const optNumber = (value) => (value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const optString = (value, max = 120) => (value == null || value === '' ? null : String(value).slice(0, max));

/** 09121234567 -> 0912***4567. Never returns the full number. */
function maskPhone(phone) {
  if (phone == null) return null;
  const text = String(phone).trim();
  if (!text) return null;
  if (text.length <= 4) return '***';
  if (text.length <= 8) return `${text.slice(0, 2)}***`;
  return `${text.slice(0, 4)}***${text.slice(-4)}`;
}

function computeHealth({ errors7d = 0, failedRequests7d = 0, failedGenerations7d = 0 }) {
  if (
    errors7d >= PROBLEM_ERRORS_THRESHOLD
    || failedGenerations7d >= PROBLEM_FAILED_GENERATIONS_THRESHOLD
    || failedRequests7d >= PROBLEM_SERVER_ERRORS_THRESHOLD
  ) return 'problem';
  if (errors7d > 0 || failedGenerations7d > 0 || failedRequests7d > 0) return 'warning';
  return 'healthy';
}

function mapUserRow(row) {
  const counters = {
    errors7d: toNumber(row.errors_7d),
    failedRequests7d: toNumber(row.failed_requests_7d),
    failedGenerations7d: toNumber(row.failed_generations_7d)
  };
  return {
    userId: String(row.user_id),
    name: row.name == null ? null : String(row.name),
    phoneMasked: maskPhone(row.phone),
    registeredAt: toIso(row.registered_at),
    lastActive: toIso(row.last_active),
    isBanned: Boolean(Number(row.is_banned)),
    ...counters,
    health: computeHealth(counters)
  };
}

// ---- Event mapping: pure functions with an explicit allow-list of detail fields. ----

const ev = (source, pk, timestamp, kind, type, severity, detail) => {
  const iso = toIso(timestamp);
  return iso ? { id: `${source}:${pk}`, timestamp: iso, kind, type, severity, detail } : null;
};

const EVENT_TYPE_MAP = {
  message_sent: 'message_sent',
  message_received: 'message_received',
  supervised_otp_verified: 'login_verified'
};

function mapAccountEvents(rows) {
  return rows.map((row) => {
    const type = EVENT_TYPE_MAP[row.event_type];
    if (!type) return null;
    return ev('event', row.id, row.created_at, type === 'login_verified' ? 'account' : 'chat', type, 'info',
      { category: optString(row.category, 60) });
  }).filter(Boolean);
}

function mapRegistered(user) {
  return [ev('account', user.user_id, user.registered_at, 'account', 'registered', 'info', {})].filter(Boolean);
}

function mapChatFailures(rows) {
  return rows.map((row) => ev('chat', row.message_id, row.created_at, 'chat', 'chat_failed', 'error', {
    errorCode: optString(row.error_code, 100),
    model: optString(row.model, 191),
    responseTimeMs: optNumber(row.response_time_ms)
  })).filter(Boolean);
}

const durationMs = (start, end) => {
  const a = toDate(start);
  const b = toDate(end);
  return a && b ? Math.max(0, b.getTime() - a.getTime()) : null;
};

function mapImages(rows) {
  const out = [];
  for (const row of rows) {
    const isEdit = row.operation === 'edit';
    const base = { operation: isEdit ? 'edit' : 'generate', provider: optString(row.provider, 64), model: optString(row.model_runtime_value, 191) };
    out.push(ev('image', row.id, row.created_at, 'image', isEdit ? 'image_edit_requested' : 'image_requested', 'info', base));
    if (row.status === 'ERROR') {
      out.push(ev('image', `${row.id}:end`, row.updated_at, 'image', isEdit ? 'image_edit_failed' : 'image_failed', 'error',
        { ...base, errorCode: optString(redactFirstLine(row.error, 100), 100), durationMs: durationMs(row.created_at, row.updated_at) }));
    } else if (row.status === 'COMPLETED') {
      out.push(ev('image', `${row.id}:end`, row.updated_at, 'image', 'image_completed', 'info',
        { ...base, durationMs: durationMs(row.created_at, row.updated_at) }));
    }
  }
  return out.filter(Boolean);
}

function mapVideos(rows) {
  const out = [];
  for (const row of rows) {
    const base = { provider: optString(row.provider, 64), model: optString(row.model_key, 64) };
    out.push(ev('video', row.id, row.created_at, 'video', 'video_requested', 'info', base));
    if (row.status === 'succeeded') {
      const end = row.completed_at || row.updated_at;
      out.push(ev('video', `${row.id}:end`, end, 'video', 'video_completed', 'info', { ...base, durationMs: durationMs(row.created_at, end) }));
    } else if (row.status === 'failed') {
      const end = row.failed_at || row.updated_at;
      out.push(ev('video', `${row.id}:end`, end, 'video', 'video_failed', 'error',
        { ...base, errorCode: optString(row.safe_error_code, 100), durationMs: durationMs(row.created_at, end) }));
    }
  }
  return out.filter(Boolean);
}

function mapFailedRequests(rows) {
  return rows.map((row) => {
    const statusCode = toNumber(row.status_code);
    return ev('request', row.id, row.created_at, 'request', 'request_failed', statusCode >= 500 ? 'error' : 'warning', {
      method: optString(row.method, 12),
      route: optString(row.route, 191),
      statusCode,
      durationMs: optNumber(row.duration_ms),
      requestId: optString(row.request_id, 64)
    });
  }).filter(Boolean);
}

function mapErrors(rows) {
  return rows.map((row) => ev('error', row.id, row.created_at, 'error', 'error_logged', 'error', {
    errorType: optString(row.error_type, 100),
    endpoint: optString(row.endpoint, 255),
    statusCode: optNumber(row.status_code),
    requestId: optString(row.request_id, 64),
    fingerprint: optString(row.fingerprint, 40),
    message: redactFirstLine(row.details, 160) || null
  })).filter(Boolean);
}

function mapReceipts(rows) {
  const out = [];
  for (const row of rows) {
    out.push(ev('receipt', row.receipt_id, row.submitted_at, 'payment', 'receipt_submitted', 'info',
      { declaredToman: optNumber(row.declared_toman) }));
    if (row.status === 'approved' && row.reviewed_at) {
      out.push(ev('receipt', `${row.receipt_id}:review`, row.reviewed_at, 'payment', 'receipt_approved', 'info',
        { declaredToman: optNumber(row.declared_toman), approvedNoa: optNumber(row.approved_noa) }));
    } else if (row.status === 'rejected' && row.reviewed_at) {
      out.push(ev('receipt', `${row.receipt_id}:review`, row.reviewed_at, 'payment', 'receipt_rejected', 'warning',
        { declaredToman: optNumber(row.declared_toman) }));
    }
  }
  return out.filter(Boolean);
}

// entry_type 'capture' = NOA actually spent after a reservation (reserve/release are not charges).
function mapNoaCharges(rows) {
  return rows.map((row) => ev('noa', row.transaction_id, row.created_at, 'payment', 'noa_charged', 'info', {
    amount: optNumber(row.amount),
    actionKey: optString(row.action_key, 64)
  })).filter(Boolean);
}

// Ticket subject/body are user-written free text and are deliberately never read.
function mapTickets(rows) {
  const out = [];
  for (const row of rows) {
    const detail = { ticketCode: optString(row.ticket_code, 32), category: optString(row.category, 32), status: optString(row.status, 32) };
    out.push(ev('ticket', row.ticket_id, row.created_at, 'support', 'ticket_created', 'info', detail));
    if (row.resolved_at) out.push(ev('ticket', `${row.ticket_id}:resolved`, row.resolved_at, 'support', 'ticket_resolved', 'info', detail));
  }
  return out.filter(Boolean);
}

/** Newest first; ties broken by id so the order is stable across pages. */
function compareEvents(a, b) {
  if (a.timestamp !== b.timestamp) return a.timestamp < b.timestamp ? 1 : -1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? 1 : -1;
}

function parseKinds(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const kinds = raw.split(',').map((k) => k.trim()).filter((k) => KINDS.has(k));
  return kinds.length ? new Set(kinds) : null;
}

const normalizeRange = (range) => (Object.prototype.hasOwnProperty.call(RANGES, range) ? range : DEFAULT_RANGE);

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function createUserTimelineService({ repository, clock = () => new Date() }) {
  async function listUsers({ q = '', filter = 'all', limit, offset } = {}) {
    const now = clock();
    const cleanFilter = USER_FILTERS.has(filter) ? filter : 'all';
    const cleanLimit = clampInt(limit, DEFAULT_USERS_LIMIT, 1, MAX_USERS_LIMIT);
    const cleanOffset = clampInt(offset, 0, 0, 1000000);
    const query = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    const { rows, total } = await repository.listUsers({
      q: query,
      filter: cleanFilter,
      limit: cleanLimit,
      offset: cleanOffset,
      since: new Date(now.getTime() - HEALTH_WINDOW_MS),
      thresholds: HEALTH_THRESHOLDS
    });
    return { items: rows.map(mapUserRow), meta: { total, generatedAt: now.toISOString() } };
  }

  /**
   * Pagination: every source is fetched newest-first with the same time window
   * (created_at < before, LIMIT limit+1). Any event that belongs in the first
   * `limit` merged events is therefore within the top limit+1 of its own source,
   * so the merge is exact for the first page. For sources that emit two events
   * per row (image/video/receipt/ticket) rows are ordered by their later
   * timestamp, and events outside [from, before) are dropped after mapping.
   * Events sharing the exact cursor timestamp may be skipped on the next page.
   */
  async function getTimeline({ userId, range, kinds, before, limit } = {}) {
    if (typeof userId !== 'string' || !USER_ID_PATTERN.test(userId)) throw httpError(400, 'INVALID_USER_ID');
    const now = clock();
    const cleanRange = normalizeRange(range);
    const cleanLimit = clampInt(limit, DEFAULT_TIMELINE_LIMIT, 1, MAX_TIMELINE_LIMIT);
    // Cursor is "<ISO timestamp>|<last event id>". Timestamps alone are not
    // unique (DATETIME columns have 1s resolution), so the id lets the next
    // page resume exactly after the last returned event instead of skipping ties.
    let beforeDate = null;
    let lastSeen = null;
    if (before != null && before !== '') {
      const separator = String(before).indexOf('|');
      const rawTimestamp = separator === -1 ? String(before) : String(before).slice(0, separator);
      beforeDate = toDate(rawTimestamp);
      if (!beforeDate) throw httpError(400, 'INVALID_CURSOR');
      if (separator !== -1) lastSeen = { timestamp: beforeDate.toISOString(), id: String(before).slice(separator + 1) };
    }
    const user = await repository.getUser(userId);
    if (!user) throw httpError(404, 'USER_NOT_FOUND');

    const from = new Date(now.getTime() - RANGES[cleanRange]);
    // `to` is exclusive; add 1ms so just-created rows are included on the first page.
    // A composite cursor is inclusive of its own timestamp (ties are resolved by id below).
    const cursorEnd = beforeDate && lastSeen ? new Date(beforeDate.getTime() + 1) : beforeDate;
    const to = cursorEnd && cursorEnd < now ? cursorEnd : new Date(now.getTime() + 1);
    const wanted = parseKinds(kinds);
    const want = (...ks) => !wanted || ks.some((k) => wanted.has(k));
    const win = { from, before: to, limit: cleanLimit };

    const jobs = [];
    const add = (enabled, fetcher, mapper) => { if (enabled) jobs.push(Promise.resolve(fetcher()).then((rows) => mapper(rows || []))); };
    add(want('account', 'chat'), () => repository.fetchAccountEvents(userId, win), mapAccountEvents);
    add(want('account'), () => [user], ([row]) => mapRegistered(row));
    add(want('chat'), () => repository.fetchChatFailures(userId, win), mapChatFailures);
    add(want('image'), () => repository.fetchImages(userId, win), mapImages);
    add(want('video'), () => repository.fetchVideos(userId, win), mapVideos);
    add(want('request'), () => repository.fetchFailedRequests(userId, win), mapFailedRequests);
    add(want('error'), () => repository.fetchErrors(userId, win), mapErrors);
    add(want('payment'), () => repository.fetchReceipts(userId, win), mapReceipts);
    add(want('payment'), () => repository.fetchNoaCharges(userId, win), mapNoaCharges);
    add(want('support'), () => repository.fetchTickets(userId, win), mapTickets);

    const [groups, summaryRaw] = await Promise.all([
      Promise.all(jobs),
      repository.getSummary(userId, { from, to: new Date(now.getTime() + 1) })
    ]);

    const fromIso = from.toISOString();
    const toIsoCursor = to.toISOString();
    const merged = groups.flat()
      .filter((e) => (!wanted || wanted.has(e.kind)) && e.timestamp >= fromIso && e.timestamp < toIsoCursor)
      .filter((e) => !lastSeen || compareEvents(e, lastSeen) > 0)
      .sort(compareEvents);
    const events = merged.slice(0, cleanLimit);
    const lastEvent = events[events.length - 1];
    const nextCursor = merged.length > cleanLimit ? `${lastEvent.timestamp}|${lastEvent.id}` : null;

    const s = summaryRaw || {};
    const last = s.lastError;
    return {
      user: {
        userId: String(user.user_id),
        name: user.name == null ? null : String(user.name),
        phoneMasked: maskPhone(user.phone),
        age: Number(user.age) > 0 ? Number(user.age) : null,
        registeredAt: toIso(user.registered_at),
        lastActive: toIso(user.last_active),
        isBanned: Boolean(Number(user.is_banned))
      },
      summary: {
        requests: toNumber(s.requests?.requests),
        failedRequests: toNumber(s.requests?.failed),
        serverErrors: toNumber(s.requests?.server),
        errorsLogged: toNumber(s.errors?.total),
        chatMessagesSent: toNumber(s.chat?.total),
        images: { total: toNumber(s.images?.total), failed: toNumber(s.images?.failed) },
        videos: { total: toNumber(s.videos?.total), failed: toNumber(s.videos?.failed) },
        supportTickets: toNumber(s.tickets?.total),
        lastError: last ? {
          timestamp: toIso(last.created_at),
          type: optString(last.error_type, 100),
          endpoint: optString(last.endpoint, 255),
          requestId: optString(last.request_id, 64)
        } : null
      },
      events,
      nextCursor
    };
  }

  return { listUsers, getTimeline };
}

module.exports = {
  createUserTimelineService,
  maskPhone,
  computeHealth,
  normalizeRange,
  mapUserRow,
  mapAccountEvents,
  mapRegistered,
  mapChatFailures,
  mapImages,
  mapVideos,
  mapFailedRequests,
  mapErrors,
  mapReceipts,
  mapNoaCharges,
  mapTickets,
  compareEvents,
  parseKinds,
  USER_ID_PATTERN,
  HEALTH_THRESHOLDS
};
