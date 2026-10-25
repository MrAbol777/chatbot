'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createErrorFingerprint } = require('./error-fingerprint');
const { createRequestContextMiddleware, getRequestContext } = require('./request-context');
const { createRequestMetricsMiddleware } = require('./request-metrics.middleware');
const { ErrorRepository } = require('../../repositories/ErrorRepository');
const { MonitoringRepository } = require('../../repositories/MonitoringRepository');

const runInRequest = (req, res, fn) => new Promise((resolve, reject) => {
  createRequestContextMiddleware()(req, res, () => Promise.resolve().then(fn).then(resolve, reject));
});

test('fingerprint groups same type+route and ignores volatile ids in generic errors', () => {
  const a = createErrorFingerprint({ errorType: 'openai_timeout', route: '/api/chat', statusCode: 504, message: 'a' });
  const b = createErrorFingerprint({ errorType: 'openai_timeout', route: '/api/chat', statusCode: 504, message: 'totally different' });
  assert.equal(a, b);
  assert.equal(a.length, 40);

  const g1 = createErrorFingerprint({ errorType: 'unknown', route: '/api/x', statusCode: 500, message: 'Row 123 missing\n at foo' });
  const g2 = createErrorFingerprint({ errorType: 'unknown', route: '/api/x', statusCode: 500, message: 'Row 987 missing\n at bar' });
  const g3 = createErrorFingerprint({ errorType: 'unknown', route: '/api/x', statusCode: 500, message: 'Other failure' });
  assert.equal(g1, g2);
  assert.notEqual(g1, g3);
});

test('request context exposes requestId and lazily resolved userId', async () => {
  assert.equal(getRequestContext(), null);
  const req = { method: 'POST', originalUrl: '/api/chat', path: '/api/chat' };
  const res = { locals: { requestId: 'req-1' } };
  const seen = await runInRequest(req, res, async () => {
    const before = getRequestContext();
    req.user = { id: 'user-9' }; // set later, like the auth middleware does
    await new Promise((resolve) => setImmediate(resolve));
    return { before, after: getRequestContext() };
  });
  assert.equal(seen.before.userId, null);
  assert.equal(seen.after.userId, 'user-9');
  assert.equal(seen.after.requestId, 'req-1');
  assert.equal(seen.after.route, '/api/chat');
});

test('logError attaches request context and fingerprint to the stored row', async () => {
  const queries = [];
  const repo = new ErrorRepository({ init: async () => {}, query: async (sql, params) => { queries.push({ sql, params }); } });
  const req = { method: 'POST', originalUrl: '/api/chat', path: '/api/chat', user: { id: 'u-1' } };
  await runInRequest(req, { locals: { requestId: 'rid-7' } }, () => repo.logError('openai_timeout', '/api/chat', 504, 'late'));

  const [row] = queries;
  assert.match(row.sql, /user_id, request_id, fingerprint/);
  assert.equal(row.params[0], 'openai_timeout');
  assert.equal(row.params[5], 'u-1');
  assert.equal(row.params[6], 'rid-7');
  assert.equal(row.params[7].length, 40);
});

test('logError works outside a request and falls back when new columns are missing', async () => {
  const queries = [];
  const repo = new ErrorRepository({
    init: async () => {},
    query: async (sql, params) => {
      queries.push({ sql, params });
      if (/fingerprint/.test(sql)) throw Object.assign(new Error('bad field'), { code: 'ER_BAD_FIELD_ERROR' });
    }
  });
  await repo.logError('unknown', null, undefined, { a: 1 });
  assert.equal(queries.length, 2);
  assert.equal(queries[1].params.length, 5);
  assert.equal(queries[1].params[3], '{"a":1}');
});

test('logError masks personal data and caps details before storing', async () => {
  const queries = [];
  const repo = new ErrorRepository({ init: async () => {}, query: async (sql, params) => { queries.push(params); } });
  await repo.logError('openai_upstream_error', '/api/chat', 500, `phone 09123456789 mail a@b.com ${'x'.repeat(5000)}`);
  const stored = queries[0][3];
  assert.ok(!stored.includes('09123456789'));
  assert.ok(!stored.includes('a@b.com'));
  assert.ok(stored.length <= 1500);
});

test('request metrics middleware forwards the authenticated user id', async () => {
  const records = [];
  const middleware = createRequestMetricsMiddleware({ repository: { recordRequest: async (entry) => records.push(entry) } });
  const req = { originalUrl: '/api/chat', path: '/api/chat', method: 'POST' };
  const res = new EventEmitter();
  res.locals = { requestId: 'r' };
  res.statusCode = 502;
  await new Promise((resolve) => middleware(req, res, () => {
    req.user = { id: 'user-5' };
    res.emit('finish');
    setImmediate(resolve);
  }));
  assert.equal(records[0].userId, 'user-5');
  assert.equal(records[0].statusCode, 502);
});

test('purgeExpired batches deletes, is throttled, and covers both tables', async () => {
  const deletes = [];
  const repo = new MonitoringRepository({
    init: async () => {},
    query: async (sql) => {
      deletes.push(sql);
      return [{ affectedRows: deletes.length === 1 ? 5000 : 10 }];
    }
  });
  await repo.purgeExpired();
  assert.equal(deletes.length, 3); // table 1 needs two batches, table 2 one
  assert.match(deletes[0], /app_request_metrics.*INTERVAL 30 DAY/);
  assert.match(deletes[2], /app_app_errors.*INTERVAL 90 DAY/);
  await repo.purgeExpired();
  assert.equal(deletes.length, 3);
});
