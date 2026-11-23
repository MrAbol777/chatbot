'use strict';

const { redactText, redactFirstLine } = require('./redact');

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const ERROR_RANGES = {
  '24h': { durationMs: DAY_MS, bucketMs: HOUR_MS },
  '7d': { durationMs: 7 * DAY_MS, bucketMs: DAY_MS },
  '30d': { durationMs: 30 * DAY_MS, bucketMs: DAY_MS },
  '90d': { durationMs: 90 * DAY_MS, bucketMs: DAY_MS }
};
const DEFAULT_RANGE = '7d';
const STATUSES = ['new', 'acknowledged', 'resolved'];
const FINGERPRINT_PATTERN = /^[0-9a-f]{40}$/;
const MAX_GROUPS = 200;

class ErrorGroupsError extends Error {
  constructor(code, statusCode) {
    super(code);
    this.code = code;
    this.statusCode = statusCode;
  }
}

const toIso = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const resolveRange = (range) => (ERROR_RANGES[range] ? range : DEFAULT_RANGE);

// Resolved groups that errored again after being resolved surface as new + regressed.
const effectiveStatus = (stored, lastSeenAll) => {
  if (!stored || !STATUSES.includes(stored.status)) return { status: 'new', regressed: false };
  if (stored.status === 'resolved') {
    const seen = new Date(lastSeenAll || 0).getTime();
    const updated = new Date(stored.updated_at || 0).getTime();
    if (seen > updated) return { status: 'new', regressed: true };
  }
  return { status: stored.status, regressed: false };
};

const buildTimeline = (rows, from, to, bucketMs) => {
  const counts = new Map();
  for (const row of rows) {
    const key = Math.floor((Number(row.bucket) * 1000) / bucketMs) * bucketMs;
    counts.set(key, (counts.get(key) || 0) + Number(row.total || 0));
  }
  const timeline = [];
  for (let cursor = Math.floor(from.getTime() / bucketMs) * bucketMs; cursor < to.getTime(); cursor += bucketMs) {
    timeline.push({ timestamp: new Date(cursor).toISOString(), count: counts.get(cursor) || 0 });
  }
  return timeline;
};

function createErrorGroupsService({ repository, clock = () => new Date() }) {
  const decorate = async (rows) => {
    const fingerprints = rows.map((row) => row.fingerprint);
    const stored = new Map(
      (fingerprints.length ? await repository.getErrorGroupStatuses(fingerprints) : []).map((row) => [row.fingerprint, row])
    );
    const resolved = fingerprints.filter((fp) => stored.get(fp)?.status === 'resolved');
    const lastSeenAll = new Map(
      resolved.length ? (await repository.getErrorGroupLastSeen(resolved)).map((row) => [row.fingerprint, row.last_seen]) : []
    );
    return rows.map((row) => {
      const state = effectiveStatus(stored.get(row.fingerprint), lastSeenAll.get(row.fingerprint));
      return {
        fingerprint: row.fingerprint,
        errorType: row.error_type || 'unknown',
        endpoint: row.endpoint == null ? null : row.endpoint,
        statusCode: row.status_code == null ? null : Number(row.status_code),
        count: Number(row.total || 0),
        affectedUsers: Number(row.affected_users || 0),
        firstSeen: toIso(row.first_seen),
        lastSeen: toIso(row.last_seen),
        sampleMessage: redactFirstLine(row.sample_details, 200),
        status: state.status,
        regressed: state.regressed
      };
    });
  };

  const listGroups = async ({ range, status, q } = {}) => {
    const safeRange = resolveRange(range);
    const safeStatus = STATUSES.includes(status) ? status : 'all';
    const to = clock();
    const from = new Date(to.getTime() - ERROR_RANGES[safeRange].durationMs);
    const search = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    // Status is derived after the query, so over-fetch when filtering by it.
    const fetchLimit = safeStatus === 'all' ? MAX_GROUPS : MAX_GROUPS * 3;
    const rows = await repository.listErrorGroups({ from, to, q: search, limit: fetchLimit });
    let items = await decorate(rows);
    if (safeStatus !== 'all') items = items.filter((item) => item.status === safeStatus);
    items = items.slice(0, MAX_GROUPS);
    return { items, meta: { range: safeRange, generatedAt: to.toISOString(), total: items.length } };
  };

  const getGroup = async ({ fingerprint, range, limit } = {}) => {
    if (!FINGERPRINT_PATTERN.test(String(fingerprint || ''))) throw new ErrorGroupsError('INVALID_FINGERPRINT', 400);
    const safeRange = resolveRange(range);
    const config = ERROR_RANGES[safeRange];
    const to = clock();
    const from = new Date(to.getTime() - config.durationMs);
    const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(limit)) || 50));

    const [groupRows, occurrenceRows, timelineRows] = await Promise.all([
      repository.listErrorGroups({ from, to, fingerprint, limit: 1 }),
      repository.getErrorGroupOccurrences({ from, to, fingerprint, limit: safeLimit }),
      repository.getErrorGroupTimeline({ from, to, fingerprint, bucketSeconds: config.bucketMs / 1000 })
    ]);
    if (groupRows.length === 0) throw new ErrorGroupsError('ERROR_GROUP_NOT_FOUND', 404);
    const [group] = await decorate(groupRows);

    return {
      group,
      occurrences: occurrenceRows.map((row) => ({
        id: Number(row.id),
        createdAt: toIso(row.created_at),
        userId: row.user_id == null ? null : String(row.user_id),
        requestId: row.request_id == null ? null : String(row.request_id),
        statusCode: row.status_code == null ? null : Number(row.status_code),
        details: redactText(row.details, 2000)
      })),
      timeline: buildTimeline(timelineRows, from, to, config.bucketMs)
    };
  };

  const setStatus = async ({ fingerprint, status, adminUsername = null } = {}) => {
    if (!FINGERPRINT_PATTERN.test(String(fingerprint || ''))) throw new ErrorGroupsError('INVALID_FINGERPRINT', 400);
    if (!STATUSES.includes(status)) throw new ErrorGroupsError('INVALID_STATUS', 400);
    await repository.setErrorGroupStatus({ fingerprint, status, updatedBy: adminUsername, updatedAt: clock() });
    return { fingerprint, status };
  };

  return { listGroups, getGroup, setStatus };
}

module.exports = {
  ERROR_RANGES,
  ErrorGroupsError,
  STATUSES,
  buildTimeline,
  createErrorGroupsService,
  effectiveStatus
};
