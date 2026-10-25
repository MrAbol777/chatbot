'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const svc = require('./user-timeline.service');
const { createMonitoringRouter } = require('./routes');

const { createUserTimelineService } = svc;
const NOW = new Date('2026-10-25T12:00:00.000Z');
const d = (iso) => new Date(iso);

const userRow = (o = {}) => ({
  user_id: 'u1', name: 'Ali', age: 15, phone: '09121234567', is_banned: 0,
  registered_at: d('2026-10-01T08:00:00Z'), last_active: d('2026-10-25T11:00:00Z'), ...o
});

const emptySummary = { requests: {}, errors: {}, chat: {}, images: {}, videos: {}, tickets: {}, lastError: null };
const fakeRepo = (o = {}) => ({
  calls: [],
  async getUser() { return userRow(); },
  async listUsers(args) { this.calls.push(['listUsers', args]); return { rows: [], total: 0 }; },
  async fetchAccountEvents() { return []; },
  async fetchChatFailures() { return []; },
  async fetchImages() { return []; },
  async fetchVideos() { return []; },
  async fetchFailedRequests() { return []; },
  async fetchErrors() { return []; },
  async fetchReceipts() { return []; },
  async fetchNoaCharges() { return []; },
  async fetchTickets() { return []; },
  async getSummary() { return emptySummary; },
  ...o
});
const makeService = (repo) => createUserTimelineService({ repository: repo, clock: () => NOW });

test('maskPhone keeps first 4 and last 4 only', () => {
  assert.equal(svc.maskPhone('09121234567'), '0912***4567');
  assert.equal(svc.maskPhone(null), null);
  assert.equal(svc.maskPhone(''), null);
  assert.equal(svc.maskPhone('123'), '***');
  assert.ok(!svc.maskPhone('12345678').includes('345678'));
});

test('health thresholds', () => {
  const h = (e, g, r) => svc.computeHealth({ errors7d: e, failedGenerations7d: g, failedRequests7d: r });
  assert.equal(h(0, 0, 0), 'healthy');
  assert.equal(h(1, 0, 0), 'warning');
  assert.equal(h(0, 2, 0), 'warning');
  assert.equal(h(0, 0, 4), 'warning');
  assert.equal(h(3, 0, 0), 'problem');
  assert.equal(h(0, 3, 0), 'problem');
  assert.equal(h(0, 0, 5), 'problem');
});

test('listUsers maps rows, clamps limit, normalizes filter and passes thresholds', async () => {
  const repo = fakeRepo({
    async listUsers(args) {
      this.calls.push(args);
      return { total: 1, rows: [{ ...userRow(), errors_7d: '3', failed_requests_7d: 0, failed_generations_7d: 0 }] };
    }
  });
  const out = await makeService(repo).listUsers({ q: ' ali ', filter: 'weird', limit: '9999', offset: '-4' });
  assert.deepEqual(out.meta, { total: 1, generatedAt: NOW.toISOString() });
  assert.deepEqual(out.items[0], {
    userId: 'u1', name: 'Ali', phoneMasked: '0912***4567',
    registeredAt: '2026-10-01T08:00:00.000Z', lastActive: '2026-10-25T11:00:00.000Z', isBanned: false,
    errors7d: 3, failedRequests7d: 0, failedGenerations7d: 0, health: 'problem'
  });
  const args = repo.calls[0];
  assert.equal(args.q, 'ali');
  assert.equal(args.filter, 'all');
  assert.equal(args.limit, 100);
  assert.equal(args.offset, 0);
  assert.equal(args.since.getTime(), NOW.getTime() - 7 * 24 * 3600 * 1000);
  assert.deepEqual(args.thresholds, { errors: 3, generations: 3, serverErrors: 5 });
  assert.ok(!JSON.stringify(out).includes('09121234567'));
});

test('mapping per source uses allow-listed details only', () => {
  const t0 = d('2026-10-25T10:00:00Z');
  const t1 = d('2026-10-25T10:00:05Z');
  const images = svc.mapImages([
    { id: 1, status: 'ERROR', operation: 'generate', provider: 'p', model_runtime_value: 'm', error: 'boom for 09121234567\nstack', prompt: 'SECRET', created_at: t0, updated_at: t1 },
    { id: 2, status: 'COMPLETED', operation: 'edit', provider: 'p', model_runtime_value: 'm', error: null, created_at: t0, updated_at: t1 },
    { id: 3, status: 'RUNNING', operation: 'generate', created_at: t0, updated_at: t0 }
  ]);
  assert.deepEqual(images.map((e) => e.type), [
    'image_requested', 'image_failed', 'image_edit_requested', 'image_completed', 'image_requested'
  ]);
  const failed = images[1];
  assert.equal(failed.severity, 'error');
  assert.equal(failed.detail.errorCode, 'boom for [phone]');
  assert.equal(failed.detail.durationMs, 5000);
  assert.equal(images[3].detail.durationMs, 5000);
  assert.equal(new Set(images.map((e) => e.id)).size, images.length);

  const videos = svc.mapVideos([
    { id: 'v1', status: 'failed', provider: 'x', model_key: 'k', safe_error_code: 'PROVIDER_TIMEOUT', created_at: t0, failed_at: t1, updated_at: t1 },
    { id: 'v2', status: 'succeeded', provider: 'x', model_key: 'k', created_at: t0, completed_at: t1, updated_at: t1 }
  ]);
  assert.deepEqual(videos.map((e) => e.type), ['video_requested', 'video_failed', 'video_requested', 'video_completed']);
  assert.equal(videos[1].detail.errorCode, 'PROVIDER_TIMEOUT');

  const [req500, req404] = svc.mapFailedRequests([
    { id: 1, request_id: 'r1', method: 'POST', route: '/api/chat', status_code: 502, duration_ms: 90, created_at: t0 },
    { id: 2, request_id: 'r2', method: 'GET', route: '/x', status_code: 404, duration_ms: 3, created_at: t0 }
  ]);
  assert.equal(req500.severity, 'error');
  assert.equal(req404.severity, 'warning');
  assert.deepEqual(req500.detail, { method: 'POST', route: '/api/chat', statusCode: 502, durationMs: 90, requestId: 'r1' });

  const [err] = svc.mapErrors([{ id: 9, request_id: 'r1', fingerprint: 'f'.repeat(40), error_type: 'TypeError', endpoint: '/api/chat', status_code: 500, details: 'Failed for a@b.com token=abcdef123456\nat stack', created_at: t0 }]);
  assert.equal(err.id, 'error:9');
  assert.equal(err.detail.message, 'Failed for [email] token=[redacted]');
  assert.equal(err.detail.errorType, 'TypeError');

  const chat = svc.mapChatFailures([{ message_id: 4, model: 'gpt', response_time_ms: 1200, error_code: 'TIMEOUT', content: 'SECRET', created_at: t0 }]);
  assert.deepEqual(chat[0].detail, { errorCode: 'TIMEOUT', model: 'gpt', responseTimeMs: 1200 });

  const receipts = svc.mapReceipts([
    { receipt_id: 'a', status: 'approved', declared_toman: '50000.00', approved_noa: '10.000000', submitted_at: t0, reviewed_at: t1, override_reason: 'SECRET' },
    { receipt_id: 'b', status: 'rejected', declared_toman: '1000', submitted_at: t0, reviewed_at: t1 },
    { receipt_id: 'c', status: 'pending', declared_toman: '1', submitted_at: t0, reviewed_at: null }
  ]);
  assert.deepEqual(receipts.map((e) => e.type), [
    'receipt_submitted', 'receipt_approved', 'receipt_submitted', 'receipt_rejected', 'receipt_submitted'
  ]);
  assert.deepEqual(receipts[1].detail, { declaredToman: 50000, approvedNoa: 10 });

  const [charge] = svc.mapNoaCharges([{ transaction_id: 'tx', amount: '2.5', action_key: 'text_chat', created_at: t0 }]);
  assert.equal(charge.type, 'noa_charged');
  assert.deepEqual(charge.detail, { amount: 2.5, actionKey: 'text_chat' });

  const tickets = svc.mapTickets([{ ticket_id: 't', ticket_code: 'TK-1', category: 'technical', status: 'resolved', subject: 'SECRET', created_at: t0, resolved_at: t1 }]);
  assert.deepEqual(tickets.map((e) => e.type), ['ticket_created', 'ticket_resolved']);
  assert.deepEqual(tickets[0].detail, { ticketCode: 'TK-1', category: 'technical', status: 'resolved' });

  const acct = svc.mapAccountEvents([
    { id: 1, event_type: 'message_sent', category: 'chat', created_at: t0 },
    { id: 2, event_type: 'supervised_otp_verified', category: null, created_at: t0 },
    { id: 3, event_type: 'image_generation_requested', category: null, created_at: t0 }
  ]);
  assert.deepEqual(acct.map((e) => [e.type, e.kind]), [['message_sent', 'chat'], ['login_verified', 'account']]);
});

test('forbidden keys and values never appear in a full timeline', async () => {
  const t = d('2026-10-25T10:00:00Z');
  const repo = fakeRepo({
    async fetchChatFailures() { return [{ message_id: 1, content: 'SECRETCONTENT', prompt: 'SECRETPROMPT', error_code: 'E', created_at: t }]; },
    async fetchImages() { return [{ id: 1, status: 'ERROR', prompt: 'SECRETPROMPT', error: 'x', created_at: t, updated_at: t }]; },
    async fetchVideos() { return [{ id: 'v', status: 'failed', prompt: 'SECRETPROMPT', created_at: t, updated_at: t }]; },
    async fetchTickets() { return [{ ticket_id: 't', ticket_code: 'TK', subject: 'SECRETSUBJECT', created_at: t, resolved_at: null }]; },
    async fetchErrors() { return [{ id: 1, details: 'phone 09121234567', created_at: t }]; }
  });
  const out = await makeService(repo).getTimeline({ userId: 'u1' });
  const json = JSON.stringify(out);
  assert.ok(out.events.length > 4);
  for (const word of ['SECRETCONTENT', 'SECRETPROMPT', 'SECRETSUBJECT', '09121234567']) assert.ok(!json.includes(word), word);
  const forbidden = new Set(['content', 'prompt', 'phone', 'subject', 'details', 'token']);
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) { assert.ok(!forbidden.has(k), `forbidden key ${k}`); walk(v); }
    }
  };
  walk(out);
  assert.equal(out.user.phoneMasked, '0912***4567');
});

test('merge order is newest first with stable id tie-break and cursor pagination', async () => {
  const rows = (n, start) => Array.from({ length: n }, (_, i) => ({
    id: start + i, request_id: `r${start + i}`, method: 'GET', route: '/x', status_code: 500, duration_ms: 1,
    created_at: new Date(Date.parse('2026-10-25T10:00:00Z') - (start + i) * 60000)
  }));
  const seen = [];
  const repo = fakeRepo({
    async getUser() { return userRow({ registered_at: d('2026-01-01T00:00:00Z') }); },
    async fetchFailedRequests(_id, win) {
      seen.push(win);
      return rows(10, 0).filter((r) => r.created_at < win.before).slice(0, win.limit + 1);
    },
    async fetchErrors(_id, win) {
      return [{ id: 1, details: 'x', created_at: d('2026-10-25T09:59:00Z') }].filter((r) => r.created_at < win.before);
    }
  });
  const service = makeService(repo);
  const page1 = await service.getTimeline({ userId: 'u1', limit: 3, kinds: 'request,error' });
  assert.deepEqual(page1.events.map((e) => e.id), ['request:0', 'request:1', 'error:1']);
  // request:1 and error:1 share 09:59 -> tie broken by id DESC
  assert.equal(page1.nextCursor, `${page1.events[2].timestamp}|error:1`);
  const page2 = await service.getTimeline({ userId: 'u1', limit: 3, kinds: 'request,error', before: page1.nextCursor });
  assert.ok(page2.events.every((e) => e.timestamp < page1.events[2].timestamp));
  assert.equal(page2.events[0].id, 'request:2');
  const last = await service.getTimeline({ userId: 'u1', limit: 200, kinds: 'request' });
  assert.equal(last.nextCursor, null);
  assert.equal(seen[0].limit, 3);
  for (let i = 1; i < last.events.length; i += 1) assert.ok(last.events[i - 1].timestamp >= last.events[i].timestamp);
});

test('cursor never skips events that share the boundary timestamp', async () => {
  const repo = fakeRepo({
    async getUser() { return userRow({ registered_at: d('2026-01-01T00:00:00Z') }); },
    async fetchFailedRequests(_id, win) {
      return [{ id: 1, request_id: 'r1', status_code: 500, created_at: d('2026-10-25T09:59:00Z') }, { id: 2, request_id: 'r2', status_code: 500, created_at: d('2026-10-25T09:59:00Z') }]
        .filter((r) => r.created_at < win.before);
    },
    async fetchErrors(_id, win) {
      return [{ id: 1, details: 'x', created_at: d('2026-10-25T09:59:00Z') }].filter((r) => r.created_at < win.before);
    }
  });
  const service = makeService(repo);
  const collected = [];
  let cursor;
  for (let guard = 0; guard < 10; guard += 1) {
    const page = await service.getTimeline({ userId: 'u1', limit: 1, kinds: 'request,error', before: cursor });
    collected.push(...page.events.map((e) => e.id));
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  assert.deepEqual([...collected].sort(), ['error:1', 'request:1', 'request:2']);
  assert.equal(new Set(collected).size, 3);
});

test('events outside the range are dropped and kinds filter limits sources', async () => {
  const called = [];
  const repo = fakeRepo({
    async fetchFailedRequests() { called.push('request'); return [{ id: 1, status_code: 500, created_at: d('2026-10-25T11:00:00Z') }, { id: 2, status_code: 500, created_at: d('2026-09-01T11:00:00Z') }]; },
    async fetchErrors() { called.push('error'); return []; },
    async fetchImages() { called.push('image'); return []; }
  });
  const out = await makeService(repo).getTimeline({ userId: 'u1', range: '24h', kinds: 'request,bogus' });
  assert.deepEqual(out.events.map((e) => e.id), ['request:1']);
  assert.deepEqual(called, ['request']);
  const all = await makeService(repo).getTimeline({ userId: 'u1', kinds: 'bogus' });
  assert.ok(all.events.some((e) => e.type === 'registered' || e.id === 'request:1'));
  assert.ok(called.includes('image'));
});

test('summary mapping and user block', async () => {
  const repo = fakeRepo({
    async getUser() { return userRow({ age: 0 }); },
    async getSummary() {
      return {
        requests: { requests: '10', failed: '3', server: '2' }, errors: { total: '4' }, chat: { total: '7' },
        images: { total: '5', failed: '1' }, videos: { total: 2, failed: 0 }, tickets: { total: 1 },
        lastError: { error_type: 'TypeError', endpoint: '/api/chat', request_id: 'r1', created_at: d('2026-10-25T11:00:00Z') }
      };
    }
  });
  const out = await makeService(repo).getTimeline({ userId: 'u1' });
  assert.deepEqual(out.summary, {
    requests: 10, failedRequests: 3, serverErrors: 2, errorsLogged: 4, chatMessagesSent: 7,
    images: { total: 5, failed: 1 }, videos: { total: 2, failed: 0 }, supportTickets: 1,
    lastError: { timestamp: '2026-10-25T11:00:00.000Z', type: 'TypeError', endpoint: '/api/chat', requestId: 'r1' }
  });
  assert.equal(out.user.age, null);
  assert.deepEqual(Object.keys(out), ['user', 'summary', 'events', 'nextCursor']);
});

test('invalid ids, unknown user and invalid cursor', async () => {
  const service = makeService(fakeRepo({ async getUser() { return null; } }));
  await assert.rejects(() => service.getTimeline({ userId: 'bad id!' }), { code: 'INVALID_USER_ID', statusCode: 400 });
  await assert.rejects(() => service.getTimeline({ userId: 'x'.repeat(192) }), { code: 'INVALID_USER_ID' });
  await assert.rejects(() => service.getTimeline({ userId: 'ghost' }), { code: 'USER_NOT_FOUND', statusCode: 404 });
  await assert.rejects(() => makeService(fakeRepo()).getTimeline({ userId: 'u1', before: 'nope' }), { code: 'INVALID_CURSOR', statusCode: 400 });
});

test('routes: timeline success audits, errors map, role guard', async () => {
  const audits = [];
  const service = makeService(fakeRepo({ async getUser(id) { return id === 'u1' ? userRow() : null; } }));
  const run = async (role, fn) => {
    const app = express();
    app.use((req, _res, next) => { req.admin = { username: 'root', role }; next(); });
    app.use('/api/admin', createMonitoringRouter({
      monitoringService: {}, userTimelineService: service,
      requireAdminAuth: (_req, _res, next) => next(),
      appendAudit: async (entry) => audits.push(entry)
    }));
    const server = app.listen(0);
    try { await fn(`http://127.0.0.1:${server.address().port}/api/admin/monitoring`); }
    finally { await new Promise((resolve) => server.close(resolve)); }
  };

  await run('support', async (base) => {
    const ok = await fetch(`${base}/users/u1/timeline?range=30d`);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).user.userId, 'u1');
    assert.deepEqual(audits, [{ adminUsername: 'root', action: 'user_timeline.view', target: 'u1', details: '30d' }]);

    const missing = await fetch(`${base}/users/ghost/timeline`);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: 'USER_NOT_FOUND' });
    const bad = await fetch(`${base}/users/${encodeURIComponent('a b')}/timeline`);
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), { error: 'INVALID_USER_ID' });
    assert.equal(audits.length, 1, 'failed fetches are not audited');

    const list = await fetch(`${base}/users?filter=problems`);
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).items, []);
  });
  for (const role of ['superadmin', 'admin']) await run(role, async (base) => assert.equal((await fetch(`${base}/users`)).status, 200));
  for (const role of ['moderator', 'developer', 'finance']) {
    await run(role, async (base) => {
      assert.equal((await fetch(`${base}/users`)).status, 403);
      assert.equal((await fetch(`${base}/users/u1/timeline`)).status, 403);
    });
  }
  assert.equal(audits.length, 1);
});
