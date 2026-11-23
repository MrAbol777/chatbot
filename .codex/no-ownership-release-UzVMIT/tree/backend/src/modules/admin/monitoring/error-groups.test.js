'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createErrorGroupsService, buildTimeline, effectiveStatus } = require('./error-groups.service');
const { createMonitoringRouter } = require('./routes');

const FP = 'a'.repeat(40);
const NOW = new Date('2026-10-25T12:30:00.000Z');

const groupRow = (overrides = {}) => ({
  fingerprint: FP,
  total: '5',
  affected_users: '2',
  first_seen: new Date('2026-10-24T10:00:00.000Z'),
  last_seen: new Date('2026-10-25T11:00:00.000Z'),
  error_type: 'TypeError',
  endpoint: '/api/chat',
  status_code: 500,
  sample_details: 'Failed for user@example.com\nat stack',
  ...overrides
});

const fakeRepository = (overrides = {}) => ({
  calls: [],
  async listErrorGroups(args) { this.calls.push(['list', args]); return [groupRow()]; },
  async getErrorGroupOccurrences() { return []; },
  async getErrorGroupTimeline() { return []; },
  async getErrorGroupStatuses() { return []; },
  async getErrorGroupLastSeen() { return []; },
  async setErrorGroupStatus(args) { this.calls.push(['set', args]); },
  ...overrides
});

const makeService = (repository) => createErrorGroupsService({ repository, clock: () => NOW });

test('listGroups maps rows into the contract shape and redacts the sample', async () => {
  const repository = fakeRepository();
  const result = await makeService(repository).listGroups({ range: '30d' });
  assert.deepEqual(result.meta, { range: '30d', generatedAt: NOW.toISOString(), total: 1 });
  assert.deepEqual(result.items[0], {
    fingerprint: FP,
    errorType: 'TypeError',
    endpoint: '/api/chat',
    statusCode: 500,
    count: 5,
    affectedUsers: 2,
    firstSeen: '2026-10-24T10:00:00.000Z',
    lastSeen: '2026-10-25T11:00:00.000Z',
    sampleMessage: 'Failed for [email]',
    status: 'new',
    regressed: false
  });
  const [, args] = repository.calls[0];
  assert.equal(args.to.getTime() - args.from.getTime(), 30 * 24 * 3600 * 1000);
});

test('invalid range falls back to 7d and unknown status to all', async () => {
  const repository = fakeRepository();
  const result = await makeService(repository).listGroups({ range: 'bogus', status: 'weird' });
  assert.equal(result.meta.range, '7d');
  assert.equal(result.items.length, 1);
});

test('status filter applies to the effective status', async () => {
  const repository = fakeRepository({
    async getErrorGroupStatuses() { return [{ fingerprint: FP, status: 'acknowledged', updated_at: new Date('2026-10-20T00:00:00Z') }]; }
  });
  const service = makeService(repository);
  assert.equal((await service.listGroups({ status: 'acknowledged' })).items.length, 1);
  assert.equal((await service.listGroups({ status: 'new' })).items.length, 0);
});

test('effectiveStatus: no row is new, resolved regresses only after updated_at', () => {
  assert.deepEqual(effectiveStatus(undefined, null), { status: 'new', regressed: false });
  const stored = { status: 'resolved', updated_at: new Date('2026-10-25T00:00:00Z') };
  assert.deepEqual(effectiveStatus(stored, new Date('2026-10-24T00:00:00Z')), { status: 'resolved', regressed: false });
  assert.deepEqual(effectiveStatus(stored, new Date('2026-10-25T01:00:00Z')), { status: 'new', regressed: true });
  assert.deepEqual(effectiveStatus({ status: 'acknowledged', updated_at: new Date(0) }, NOW), { status: 'acknowledged', regressed: false });
});

test('resolved group seen again after resolution is reported as regressed', async () => {
  const repository = fakeRepository({
    async getErrorGroupStatuses() { return [{ fingerprint: FP, status: 'resolved', updated_at: new Date('2026-10-25T00:00:00Z') }]; },
    async getErrorGroupLastSeen() { return [{ fingerprint: FP, last_seen: new Date('2026-10-25T11:00:00Z') }]; }
  });
  const [item] = (await makeService(repository).listGroups()).items;
  assert.equal(item.status, 'new');
  assert.equal(item.regressed, true);
});

test('buildTimeline zero-fills hourly buckets and sums counts', () => {
  const from = new Date('2026-10-25T09:00:00.000Z');
  const to = new Date('2026-10-25T12:00:00.000Z');
  const hour = 3600 * 1000;
  const timeline = buildTimeline([{ bucket: String(Date.parse('2026-10-25T10:00:00Z') / 1000), total: '3' }], from, to, hour);
  assert.deepEqual(timeline.map((p) => p.count), [0, 3, 0]);
  assert.equal(timeline[0].timestamp, '2026-10-25T09:00:00.000Z');
});

test('getGroup validates fingerprint, 404s on empty group, redacts occurrences', async () => {
  await assert.rejects(() => makeService(fakeRepository()).getGroup({ fingerprint: 'nope' }), { code: 'INVALID_FINGERPRINT', statusCode: 400 });
  const empty = fakeRepository({ async listErrorGroups() { return []; } });
  await assert.rejects(() => makeService(empty).getGroup({ fingerprint: FP }), { code: 'ERROR_GROUP_NOT_FOUND', statusCode: 404 });

  const repository = fakeRepository({
    async getErrorGroupOccurrences(args) {
      this.limit = args.limit;
      return [{ id: '7', created_at: new Date('2026-10-25T11:00:00Z'), user_id: 'u1', request_id: null, status_code: 500, details: `call 09123456789 ${'x'.repeat(3000)}` }];
    }
  });
  const result = await makeService(repository).getGroup({ fingerprint: FP, range: '24h', limit: '500' });
  assert.equal(repository.limit, 100);
  assert.equal(result.occurrences[0].id, 7);
  assert.equal(result.occurrences[0].requestId, null);
  assert.ok(result.occurrences[0].details.startsWith('call [phone]'));
  assert.ok(result.occurrences[0].details.length <= 2000);
  assert.equal(result.timeline.length, 25); // partial first and last hour buckets
  assert.equal(result.group.fingerprint, FP);
});

test('setStatus validates input and persists with the admin name', async () => {
  const repository = fakeRepository();
  const service = makeService(repository);
  await assert.rejects(() => service.setStatus({ fingerprint: FP, status: 'done' }), { code: 'INVALID_STATUS' });
  await assert.rejects(() => service.setStatus({ fingerprint: 'zz', status: 'new' }), { code: 'INVALID_FINGERPRINT' });
  assert.deepEqual(await service.setStatus({ fingerprint: FP, status: 'resolved', adminUsername: 'root' }), { fingerprint: FP, status: 'resolved' });
  assert.deepEqual(repository.calls[0][1], { fingerprint: FP, status: 'resolved', updatedBy: 'root', updatedAt: NOW });
});

async function withServer(options, run) {
  const app = express();
  app.use(express.json());
  const requireAdminAuth = (req, _res, next) => { req.admin = { username: 'root', role: options.role || 'admin' }; next(); };
  app.use('/api/admin', createMonitoringRouter({
    monitoringService: { getOverview: async () => ({}) },
    errorGroupsService: options.service,
    requireAdminAuth,
    appendAudit: options.appendAudit
  }));
  const server = app.listen(0);
  try {
    await run(`http://127.0.0.1:${server.address().port}/api/admin/monitoring`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('routes: list, detail errors, status write with audit and role guard', async () => {
  const audits = [];
  const service = makeService(fakeRepository());
  const post = (base, fp, body) => fetch(`${base}/error-groups/${fp}/status`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });

  await withServer({ service, appendAudit: async (entry) => audits.push(entry) }, async (base) => {
    const list = await fetch(`${base}/error-groups?range=24h&q=chat`);
    assert.equal(list.status, 200);
    assert.equal((await list.json()).items[0].fingerprint, FP);

    const bad = await fetch(`${base}/error-groups/xyz`);
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), { error: 'INVALID_FINGERPRINT' });

    const badStatus = await post(base, FP, { status: 'nope' });
    assert.equal(badStatus.status, 400);
    assert.deepEqual(await badStatus.json(), { error: 'INVALID_STATUS' });
    assert.equal(audits.length, 0);

    const ok = await post(base, FP, { status: 'acknowledged' });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { fingerprint: FP, status: 'acknowledged' });
    assert.deepEqual(audits, [{ adminUsername: 'root', action: 'error_group.status', target: FP, details: 'acknowledged' }]);
  });

  await withServer({ service, role: 'support' }, async (base) => {
    assert.equal((await post(base, FP, { status: 'new' })).status, 403);
  });

  const broken = createErrorGroupsService({ repository: fakeRepository({ async listErrorGroups() { throw new Error('secret sql detail'); } }), clock: () => NOW });
  await withServer({ service: broken }, async (base) => {
    const res = await fetch(`${base}/error-groups`);
    assert.equal(res.status, 500);
    assert.ok(!JSON.stringify(await res.json()).includes('secret sql detail'));
  });
});
