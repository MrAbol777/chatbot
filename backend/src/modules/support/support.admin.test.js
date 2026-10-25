const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const {
  SupportAdminRepository, parseListFilters, buildListQuery, mapAdminTicket, normalizeTicketChanges,
  normalizeTemplateInput, parseExpectedVersion, csvCell, EXPORT_LIMIT
} = require('./support.admin.repository');
const { SupportRepository, mapTicketForUser } = require('./support.repository');
const { createSupportAdminRouter } = require('./support.routes');
const { ensureSupportAdminSchema, SUPPORT_ADMIN_INDEXES } = require('./support.schema');

const TID = '11111111-1111-4111-8111-111111111111';
const TID2 = '22222222-2222-4222-8222-222222222222';
const TPL = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-10-25T12:00:00.000Z');
const UPDATED = new Date('2026-10-25T10:00:00.000Z');
const norm = (sql) => sql.replace(/\s+/g, ' ').trim();

/**
 * Programmable fake pool: `routes` is a list of [regex, (params, state) => result].
 * Unmatched statements return { affectedRows: 1 }. Every statement is logged.
 */
function createFakeDb(routes = [], initial = {}) {
  const log = [];
  const state = { events: [], ...initial };
  const run = async (sql, params = []) => {
    const text = norm(sql);
    log.push({ sql: text, params });
    for (const [pattern, handler] of routes) {
      if (pattern.test(text)) return handler(params, state, text);
    }
    return [{ affectedRows: 1 }];
  };
  const connection = {
    beginTransaction: async () => { state.events.push('begin'); },
    commit: async () => { state.events.push('commit'); },
    rollback: async () => { state.events.push('rollback'); },
    release: () => { state.events.push('release'); },
    query: run
  };
  return { db: { query: run, getConnection: async () => connection }, log, state };
}

const ticketRow = (overrides = {}) => ({
  ticket_id: TID, ticket_code: 'SUP-ABCD1234', user_id: 'user-1', subject: 'مشکل ورود', category: 'technical',
  priority: 'normal', status: 'open', assigned_admin_username: null, context: null,
  last_message_at: UPDATED, created_at: new Date('2026-10-20T10:00:00.000Z'), updated_at: UPDATED, resolved_at: null,
  user_name: 'علی', user_phone: '09121234567', user_age: 22, awaiting_since: new Date('2026-10-24T08:00:00.000Z'), last_admin_reply_at: null,
  ...overrides
});

// Routes shared by most repository tests: locked row, detail queries and admins table.
function ticketRoutes({ lock = {}, admins = [{ username: 'root', role: 'superadmin' }, { username: 'sara', role: 'support' }] } = {}) {
  return [
    [/FOR UPDATE$/, () => [[{ ticket_id: TID, status: 'open', priority: 'normal', category: 'technical', assigned_admin_username: null, updated_at: UPDATED, resolved_at: null, ...lock }]]],
    [/FROM app_admins/, () => [admins]],
    [/FROM app_support_tickets t JOIN app_users u ON u.user_id = t.user_id WHERE t.ticket_id = \? LIMIT 1$/, () => [[ticketRow(lock)]]],
    [/^SELECT \* FROM app_support_messages WHERE ticket_id = \?/, () => [[]]],
    [/^SELECT ticket_id, ticket_code, subject, status/, () => [[]]],
    [/^SELECT COUNT\(\*\) AS total FROM app_support_tickets WHERE user_id/, () => [[{ total: 0 }]]]
  ];
}
const messageInserts = (log) => log.filter((entry) => /^INSERT INTO app_support_messages/.test(entry.sql));
const ticketUpdates = (log) => log.filter((entry) => /^UPDATE app_support_tickets/.test(entry.sql));
const repoWith = (fake) => new SupportAdminRepository(fake.db, { clock: () => new Date(NOW) });

// ---------- filters / query building ----------
test('parseListFilters whitelists every filter and clamps pagination', () => {
  const filters = parseListFilters({
    status: 'open,bogus,resolved,open', category: 'billing,DROP', priority: ['urgent', 'x'],
    assignee: 'me', q: `  ${'a'.repeat(300)} `, sort: 'evil', page: '-3', pageSize: '5000',
    overdue: '1', unanswered: 'true', from: '2026-10-01', to: '2026-10-10'
  }, 'root');
  assert.deepEqual(filters.statuses, ['open', 'resolved']);
  assert.deepEqual(filters.categories, ['billing']);
  assert.deepEqual(filters.priorities, ['urgent']);
  assert.deepEqual(filters.assignee, { type: 'user', username: 'root', me: true });
  assert.equal(filters.query.length, 120);
  assert.equal(filters.sort, 'activity');
  assert.equal(filters.page, 1);
  assert.equal(filters.pageSize, 100);
  assert.equal(filters.overdue, true);
  assert.equal(filters.unanswered, true);
  // date-only "to" includes that whole day
  assert.equal(filters.to.toISOString(), '2026-10-11T00:00:00.000Z');

  assert.deepEqual(parseListFilters({ assignee: 'unassigned' }).assignee, { type: 'unassigned' });
  assert.equal(parseListFilters({ assignee: "x' OR 1=1 --" }).assignee, null);
  assert.equal(parseListFilters({ from: 'not-a-date' }).from, null);
  const swapped = parseListFilters({ from: '2026-10-10T00:00:00Z', to: '2026-10-01T00:00:00Z' });
  assert.ok(swapped.from < swapped.to);
  assert.equal(parseListFilters({ sort: 'unanswered' }).sort, 'unanswered');
});

test('buildListQuery is fully parameterised, escapes LIKE and normalises Persian digits', () => {
  const filters = parseListFilters({ status: 'open,in_progress', q: '50%_۰۹۱۲', assignee: 'unassigned', priority: 'high', category: 'account' });
  const q = buildListQuery(filters, { now: NOW });
  assert.doesNotMatch(q.listSql, /50%|۰۹۱۲|0912/);
  assert.match(q.listSql, /t\.status IN \(\?, \?\)/);
  assert.match(q.listSql, /t\.assigned_admin_username IS NULL/);
  assert.match(q.listSql, /t\.priority IN \(\?\)/);
  assert.match(q.listSql, /sm\.body LIKE \?/);
  assert.match(q.listSql, /u\.phone LIKE \?/);
  assert.ok(q.listParams.includes('%50\\%\\_۰۹۱۲%'), 'message/subject LIKE is escaped');
  assert.ok(q.listParams.includes('%500912%'), 'phone search uses latin digits only');
  assert.deepEqual(q.listParams.slice(-2), [25, 0]);
  assert.equal(q.countParams.length, q.listParams.length - 2);
  assert.equal(q.exportParams.at(-1), EXPORT_LIMIT);
});

test('buildListQuery applies overdue SLA cutoff, unanswered and sort options', () => {
  const overdue = buildListQuery(parseListFilters({ overdue: '1' }), { now: NOW, slaHours: 24 });
  assert.match(overdue.listSql, /x\.awaiting_since IS NOT NULL AND x\.awaiting_since < \?/);
  assert.equal(overdue.listParams[0].toISOString(), '2026-10-24T12:00:00.000Z');
  const unanswered = buildListQuery(parseListFilters({ unanswered: '1', sort: 'unanswered' }), { now: NOW });
  assert.match(unanswered.listSql, /x\.status IN \('open', 'in_progress', 'waiting_user'\) AND x\.awaiting_since IS NOT NULL/);
  assert.match(unanswered.listSql, /ORDER BY x\.awaiting_since IS NULL, x\.awaiting_since ASC/);
  assert.match(buildListQuery(parseListFilters({ sort: 'priority' })).listSql, /FIELD\(x\.priority, 'urgent', 'high', 'normal'\)/);
  assert.match(buildListQuery(parseListFilters({ sort: 'created' })).listSql, /ORDER BY x\.created_at DESC/);
  const me = buildListQuery(parseListFilters({ assignee: 'me' }, 'root'));
  assert.ok(me.listParams.includes('root'));
});

test('mapAdminTicket derives unanswered/overdue only for active tickets', () => {
  const overdue = mapAdminTicket(ticketRow(), { now: NOW, slaHours: 24 });
  assert.equal(overdue.unanswered, true);
  assert.equal(overdue.overdue, true);
  assert.equal(overdue.awaitingSince, '2026-10-24T08:00:00.000Z');
  const fresh = mapAdminTicket(ticketRow({ awaiting_since: new Date('2026-10-25T11:00:00.000Z') }), { now: NOW, slaHours: 24 });
  assert.equal(fresh.unanswered, true);
  assert.equal(fresh.overdue, false);
  const resolved = mapAdminTicket(ticketRow({ status: 'resolved' }), { now: NOW });
  assert.equal(resolved.unanswered, false);
  assert.equal(resolved.overdue, false);
  assert.equal(resolved.awaitingSince, null);
});

test('listTickets returns items, total and pagination', async () => {
  const fake = createFakeDb([
    [/^SELECT COUNT\(\*\) AS total FROM \(/, () => [[{ total: 41 }]]],
    [/^SELECT \* FROM \(/, () => [[ticketRow(), ticketRow({ ticket_id: TID2, status: 'closed' })]]]
  ]);
  const result = await repoWith(fake).listTickets(parseListFilters({ page: '2', pageSize: '20' }));
  assert.equal(result.total, 41);
  assert.equal(result.page, 2);
  assert.equal(result.items.length, 2);
  assert.deepEqual(fake.log[1].params.slice(-2), [20, 20]);
});

test('getStats aggregates status counts, unanswered, overdue, mine and first response', async () => {
  const fake = createFakeDb([
    [/GROUP BY x\.status$/, () => [[
      { status: 'open', total: 5, unanswered: 4, overdue: 2, mine: 1, unassigned: 3 },
      { status: 'waiting_user', total: 3, unanswered: 0, overdue: 0, mine: 2, unassigned: 0 },
      { status: 'resolved', total: 7, unanswered: 0, overdue: 0, mine: 0, unassigned: 0 }
    ]]],
    [/AVG\(TIMESTAMPDIFF/, () => [[{ avg_seconds: '5400.4', sample: 6 }]]]
  ]);
  const stats = await repoWith(fake).getStats('root');
  assert.deepEqual(stats.byStatus, { open: 5, in_progress: 0, waiting_user: 3, resolved: 7, closed: 0 });
  assert.equal(stats.active, 8);
  assert.equal(stats.unanswered, 4);
  assert.equal(stats.overdue, 2);
  assert.equal(stats.mine, 3);
  assert.equal(stats.unassigned, 3);
  assert.deepEqual(stats.firstResponse, { averageSeconds: 5400, sample: 6, windowDays: 30 });
  assert.equal(stats.slaHours, 24);
  assert.equal(fake.log[0].params[0].toISOString(), '2026-10-24T12:00:00.000Z');
  assert.equal(fake.log[0].params[1], 'root');
});

test('getTicketDetail returns kinds, sanitised context and the user\'s other tickets', async () => {
  const fake = createFakeDb([
    [/WHERE t\.ticket_id = \? LIMIT 1$/, () => [[ticketRow({ context: JSON.stringify({ pageUrl: 'https://x.ir/a?token=1', evil: 'x' }) })]]],
    [/^SELECT \* FROM app_support_messages/, () => [[
      { message_id: 'm1', author_type: 'user', author_id: 'user-1', body: 'سلام', is_internal: 0, created_at: UPDATED },
      { message_id: 'm2', author_type: 'admin', author_id: 'root', body: 'پاسخ', is_internal: 0, created_at: UPDATED },
      { message_id: 'm3', author_type: 'admin', author_id: 'root', body: 'یادداشت', is_internal: 1, created_at: UPDATED },
      { message_id: 'm4', author_type: 'system', author_id: 'root', body: 'root وضعیت را تغییر داد.', is_internal: 1, created_at: UPDATED },
      { message_id: 'm5', author_type: 'system', author_id: null, body: 'باز شد', is_internal: 0, created_at: UPDATED }
    ]]],
    [/^SELECT ticket_id, ticket_code/, () => [[{ ticket_id: TID2, ticket_code: 'SUP-2', subject: 'قبلی', status: 'closed', created_at: UPDATED, last_message_at: UPDATED }]]],
    [/^SELECT COUNT\(\*\) AS total FROM app_support_tickets WHERE user_id/, () => [[{ total: 3 }]]]
  ]);
  const item = await repoWith(fake).getTicketDetail(TID);
  assert.deepEqual(item.messages.map((m) => m.kind), ['user', 'reply', 'note', 'event', 'system']);
  assert.deepEqual(item.context, { pageUrl: 'https://x.ir/a' });
  assert.equal(item.userTicketCount, 3);
  assert.equal(item.userTickets[0].code, 'SUP-2');
  assert.equal(await repoWith(fake).getTicketDetail('not-a-uuid'), null);
});

// ---------- updates / audit events ----------
test('updateTicket records one admin-only system event per changed field in a transaction', async () => {
  const fake = createFakeDb(ticketRoutes());
  const result = await repoWith(fake).updateTicket(TID, 'root', { status: 'resolved', priority: 'urgent', assignee: 'sara' }, { expectedUpdatedAt: new Date(UPDATED) });
  assert.equal(result.changed, true);
  const [update] = ticketUpdates(fake.log);
  assert.deepEqual(update.params.slice(0, 4), ['resolved', 'urgent', 'technical', 'sara']);
  assert.equal(update.params[4].toISOString(), NOW.toISOString(), 'resolved_at set');
  const events = messageInserts(fake.log);
  assert.equal(events.length, 3);
  for (const event of events) {
    assert.match(event.sql, /'system', \?, \?, 1, \?/);
    assert.equal(event.params[2], 'root');
  }
  assert.match(events[0].params[3], /حل‌شده/);
  assert.match(events[2].params[3], /sara/);
  assert.deepEqual(fake.state.events.slice(0, 1), ['begin']);
  assert.ok(fake.state.events.includes('commit'));
});

test('updateTicket rejects a stale version with TICKET_CONFLICT and rolls back', async () => {
  const fake = createFakeDb(ticketRoutes());
  await assert.rejects(
    repoWith(fake).updateTicket(TID, 'root', { status: 'closed' }, { expectedUpdatedAt: new Date('2026-10-25T09:00:00.000Z') }),
    { message: 'TICKET_CONFLICT' }
  );
  assert.equal(ticketUpdates(fake.log).length, 0);
  assert.ok(fake.state.events.includes('rollback'));
});

test('updateTicket is a no-op when nothing changes and validates assignees against app_admins', async () => {
  let fake = createFakeDb(ticketRoutes());
  const result = await repoWith(fake).updateTicket(TID, 'root', { status: 'open' });
  assert.equal(result.changed, false);
  assert.equal(ticketUpdates(fake.log).length, 0);
  assert.equal(messageInserts(fake.log).length, 0);

  fake = createFakeDb(ticketRoutes());
  await assert.rejects(repoWith(fake).updateTicket(TID, 'root', { assignee: 'ghost' }), { message: 'ASSIGNEE_NOT_FOUND' });

  // Admins bootstrapped outside the table: format validation only.
  fake = createFakeDb(ticketRoutes({ admins: [] }));
  assert.equal((await repoWith(fake).updateTicket(TID, 'root', { assignee: 'ghost' })).changed, true);

  fake = createFakeDb([[/FOR UPDATE$/, () => [[]]]]);
  await assert.rejects(repoWith(fake).updateTicket(TID, 'root', { status: 'closed' }), { message: 'TICKET_NOT_FOUND' });
});

test('reopening via admin clears resolved_at', async () => {
  const fake = createFakeDb(ticketRoutes({ lock: { status: 'resolved', resolved_at: UPDATED } }));
  await repoWith(fake).updateTicket(TID, 'root', { status: 'in_progress' });
  assert.equal(ticketUpdates(fake.log)[0].params[4], null);
});

test('normalizeTicketChanges / parseExpectedVersion whitelist inputs', () => {
  assert.throws(() => normalizeTicketChanges({ status: 'deleted' }), { message: 'INVALID_STATUS' });
  assert.throws(() => normalizeTicketChanges({ priority: 'p0' }), { message: 'INVALID_PRIORITY' });
  assert.throws(() => normalizeTicketChanges({ category: 'x' }), { message: 'INVALID_CATEGORY' });
  assert.throws(() => normalizeTicketChanges({ assignee: 'a b' }), { message: 'INVALID_ASSIGNEE' });
  assert.throws(() => normalizeTicketChanges({ assignee: 5 }), { message: 'INVALID_ASSIGNEE' });
  assert.throws(() => normalizeTicketChanges({ foo: 1 }), { message: 'NO_CHANGES' });
  assert.deepEqual(normalizeTicketChanges({ assignToMe: true }, 'root'), { assignee: 'root' });
  assert.deepEqual(normalizeTicketChanges({ assignee: null }), { assignee: null });
  assert.deepEqual(normalizeTicketChanges({ status: 'closed', priority: 'high' }), { status: 'closed', priority: 'high' });
  assert.equal(parseExpectedVersion(undefined), null);
  assert.throws(() => parseExpectedVersion('yesterday'), { message: 'INVALID_VERSION' });
  assert.equal(parseExpectedVersion(UPDATED.toISOString()).getTime(), UPDATED.getTime());
});

test('addReply: internal notes never touch the ticket; public replies set status, auto-assign and log', async () => {
  let fake = createFakeDb(ticketRoutes());
  await repoWith(fake).addReply(TID, 'root', { body: 'note', isInternal: true, expectedUpdatedAt: new Date('2020-01-01') });
  assert.equal(ticketUpdates(fake.log).length, 0, 'internal note does not update the ticket (nor conflict)');
  assert.equal(messageInserts(fake.log).length, 1);
  assert.equal(messageInserts(fake.log)[0].params[4], 1);

  fake = createFakeDb(ticketRoutes());
  await repoWith(fake).addReply(TID, 'root', { body: 'reply' });
  let [update] = ticketUpdates(fake.log);
  assert.equal(update.params[0], 'waiting_user');
  assert.equal(update.params[1], 'root');
  let inserts = messageInserts(fake.log);
  assert.equal(inserts.length, 2, 'reply + auto-assign event; implicit waiting_user is not logged');
  assert.match(inserts[1].params[3], /برداشت/);

  fake = createFakeDb(ticketRoutes({ lock: { assigned_admin_username: 'sara' } }));
  await repoWith(fake).addReply(TID, 'root', { body: 'done', nextStatus: 'resolved' });
  [update] = ticketUpdates(fake.log);
  assert.equal(update.params[0], 'resolved');
  assert.equal(update.params[1], 'sara', 'existing assignee is kept');
  assert.ok(update.params[2] instanceof Date);
  inserts = messageInserts(fake.log);
  assert.equal(inserts.length, 2);
  assert.match(inserts[1].params[3], /حل‌شده/);

  fake = createFakeDb(ticketRoutes({ lock: { status: 'in_progress', assigned_admin_username: 'root' } }));
  await repoWith(fake).addReply(TID, 'root', { body: 'fyi', nextStatus: 'keep' });
  assert.equal(ticketUpdates(fake.log)[0].params[0], 'in_progress');
});

test('addReply validates length, status and version', async () => {
  const fake = createFakeDb(ticketRoutes());
  const repo = repoWith(fake);
  await assert.rejects(repo.addReply(TID, 'root', { body: '   ' }), { message: 'MESSAGE_REQUIRED' });
  await assert.rejects(repo.addReply(TID, 'root', { body: 'x'.repeat(10001) }), { message: 'MESSAGE_TOO_LONG' });
  await assert.rejects(repo.addReply(TID, 'root', { body: 'x', nextStatus: 'closed' }), { message: 'INVALID_STATUS' });
  await assert.rejects(repo.addReply(TID, 'root', { body: 'x', expectedUpdatedAt: new Date('2020-01-01') }), { message: 'TICKET_CONFLICT' });
  await assert.rejects(repo.addReply('bad', 'root', { body: 'x' }), { message: 'TICKET_NOT_FOUND' });
  assert.equal(messageInserts(fake.log).length, 0);
});

test('admin-only system events never reach the user API', async () => {
  const detail = {
    id: TID, code: 'SUP-1', subject: 's', status: 'open', userPhone: '0912', userAge: 1, userName: 'u', assignedAdminUsername: 'root',
    messages: [
      { id: 'm1', authorType: 'user', authorName: 'u', body: 'hi', isInternal: false, createdAt: 'x' },
      { id: 'm2', authorType: 'system', authorName: 'دانوآ', authorId: 'root', body: 'root وضعیت را تغییر داد.', isInternal: true, createdAt: 'x' },
      { id: 'm3', authorType: 'system', authorName: 'دانوآ', body: 'reopened', isInternal: false, createdAt: 'x' }
    ]
  };
  const safe = mapTicketForUser(detail);
  assert.deepEqual(safe.messages.map((m) => m.id), ['m1', 'm3']);
  assert.equal(JSON.stringify(safe).includes('root'), false);
  // ...and the user query itself excludes internal rows at the SQL level.
  const fake = createFakeDb([[/^SELECT \* FROM app_support_tickets WHERE ticket_id/, () => [[{ ticket_id: TID, user_id: 'u' }]]], [/^SELECT \* FROM app_support_messages/, () => [[]]]]);
  await new SupportRepository(fake.db).getForUser(TID, 'u');
  assert.match(fake.log.find((e) => /FROM app_support_messages/.test(e.sql)).sql, /is_internal = 0/);
});

test('bulkUpdate validates ids/action and reports per-ticket results', async () => {
  const repo = repoWith(createFakeDb(ticketRoutes()));
  await assert.rejects(repo.bulkUpdate([TID], 'root', 'delete'), { message: 'INVALID_BULK_ACTION' });
  await assert.rejects(repo.bulkUpdate('x', 'root', 'status', 'open'), { message: 'INVALID_IDS' });
  await assert.rejects(repo.bulkUpdate([], 'root', 'status', 'open'), { message: 'INVALID_IDS' });
  await assert.rejects(repo.bulkUpdate(['nope'], 'root', 'status', 'open'), { message: 'INVALID_IDS' });
  const many = Array.from({ length: 101 }, (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`);
  await assert.rejects(repo.bulkUpdate(many, 'root', 'status', 'open'), { message: 'INVALID_IDS' });
  await assert.rejects(repo.bulkUpdate([TID], 'root', 'priority', 'p0'), { message: 'INVALID_PRIORITY' });

  const fake = createFakeDb([
    [/FOR UPDATE$/, (params) => (params[0] === TID2 ? [[]] : [[{ ticket_id: params[0], status: 'open', priority: 'normal', category: 'technical', assigned_admin_username: null, updated_at: UPDATED }]])],
    ...ticketRoutes().slice(1)
  ]);
  const result = await repoWith(fake).bulkUpdate([TID, TID2, TID], 'root', 'assign_me');
  assert.deepEqual(result.updated, [TID]);
  assert.deepEqual(result.failed, [{ id: TID2, error: 'TICKET_NOT_FOUND' }]);
  assert.equal(messageInserts(fake.log).length, 1);
});

// ---------- templates ----------
test('normalizeTemplateInput validates title/body/category', () => {
  assert.throws(() => normalizeTemplateInput({ body: 'b' }), { message: 'TEMPLATE_TITLE_REQUIRED' });
  assert.throws(() => normalizeTemplateInput({ title: 't'.repeat(121), body: 'b' }), { message: 'TEMPLATE_TITLE_TOO_LONG' });
  assert.throws(() => normalizeTemplateInput({ title: 't' }), { message: 'TEMPLATE_BODY_REQUIRED' });
  assert.throws(() => normalizeTemplateInput({ title: 't', body: 'b'.repeat(10001) }), { message: 'TEMPLATE_BODY_TOO_LONG' });
  assert.throws(() => normalizeTemplateInput({ title: 't', body: 'b', category: 'nope' }), { message: 'INVALID_CATEGORY' });
  assert.deepEqual(normalizeTemplateInput({ title: ' سلام ', body: ' متن {{code}} ', category: '' }), { title: 'سلام', body: 'متن {{code}}', category: null });
  assert.deepEqual(normalizeTemplateInput({ category: 'billing' }, { partial: true }), { category: 'billing' });
  assert.throws(() => normalizeTemplateInput({}, { partial: true }), { message: 'NO_CHANGES' });
});

test('template CRUD uses parameterised SQL, caps the count and reports missing rows', async () => {
  const row = { template_id: TPL, title: 't', body: 'b', category: null, created_by: 'root', created_at: NOW, updated_at: NOW };
  let fake = createFakeDb([
    [/^SELECT COUNT\(\*\) AS total FROM app_support_reply_templates/, () => [[{ total: 3 }]]],
    [/^SELECT \* FROM app_support_reply_templates WHERE template_id/, () => [[row]]]
  ]);
  const created = await repoWith(fake).createTemplate({ title: 't', body: 'b' }, 'root');
  assert.equal(created.title, 't');
  const insert = fake.log.find((e) => /^INSERT INTO app_support_reply_templates/.test(e.sql));
  assert.equal(insert.params[1], 't');
  assert.equal(insert.params[4], 'root');

  fake = createFakeDb([[/^SELECT COUNT/, () => [[{ total: 200 }]]]]);
  await assert.rejects(repoWith(fake).createTemplate({ title: 't', body: 'b' }, 'root'), { message: 'TEMPLATE_LIMIT_REACHED' });

  fake = createFakeDb([[/^UPDATE app_support_reply_templates/, () => [{ affectedRows: 0 }]], [/^DELETE/, () => [{ affectedRows: 0 }]]]);
  await assert.rejects(repoWith(fake).updateTemplate(TPL, { title: 'x' }), { message: 'TEMPLATE_NOT_FOUND' });
  await assert.rejects(repoWith(fake).deleteTemplate(TPL), { message: 'TEMPLATE_NOT_FOUND' });
  await assert.rejects(repoWith(fake).deleteTemplate('1 OR 1=1'), { message: 'TEMPLATE_NOT_FOUND' });
  const update = fake.log.find((e) => /^UPDATE app_support_reply_templates/.test(e.sql));
  assert.match(update.sql, /SET title = \?, updated_at = \? WHERE template_id = \?$/);
});

// ---------- schema ----------
test('ensureSupportAdminSchema creates the template table and only missing indexes', async () => {
  const existing = new Set(['idx_support_tickets_last_message']);
  const fake = createFakeDb([[/information_schema\.STATISTICS/, (params) => [existing.has(params[1]) ? [{ 1: 1 }] : []]]]);
  await ensureSupportAdminSchema(fake.db);
  assert.ok(fake.log.some((e) => /CREATE TABLE IF NOT EXISTS app_support_reply_templates/.test(e.sql)));
  const alters = fake.log.filter((e) => /^ALTER TABLE/.test(e.sql));
  assert.equal(alters.length, SUPPORT_ADMIN_INDEXES.length - 1);
  assert.ok(alters.every((e) => !/idx_support_tickets_last_message`/.test(e.sql)));
});

test('csvCell quotes values and neutralises formula injection', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('a\nb'), '"a b"');
  assert.equal(csvCell(null), '""');
  const csv = SupportAdminRepository.toCsv([mapAdminTicket(ticketRow(), { now: NOW })], (p) => `${p.slice(0, 4)}***`);
  assert.ok(csv.startsWith('﻿'));
  assert.match(csv, /"0912\*\*\*"/);
  assert.doesNotMatch(csv, /09121234567/);
});

// ---------- HTTP ----------
function stubRepository(overrides = {}) {
  const calls = [];
  const record = (name, value) => async (...args) => { calls.push({ name, args }); return typeof value === 'function' ? value(...args) : value; };
  const detail = { id: TID, code: 'SUP-1', userPhone: '09121234567', messages: [] };
  return {
    calls,
    repo: {
      listTickets: record('listTickets', { items: [{ id: TID, userPhone: '09121234567' }], total: 1, page: 1, pageSize: 25 }),
      getStats: record('getStats', { byStatus: {}, unanswered: 0 }),
      listAssignableAdmins: record('listAssignableAdmins', [{ username: 'root', role: 'superadmin' }]),
      exportTickets: record('exportTickets', [mapAdminTicket(ticketRow({ subject: '=cmd' }), { now: NOW })]),
      bulkUpdate: record('bulkUpdate', { updated: [TID], unchanged: [], failed: [], changes: {} }),
      listTemplates: record('listTemplates', []),
      createTemplate: record('createTemplate', { id: TPL }),
      updateTemplate: record('updateTemplate', { id: TPL }),
      deleteTemplate: record('deleteTemplate', true),
      getTicketDetail: record('getTicketDetail', (id) => (id === TID ? detail : null)),
      getTicketPhone: record('getTicketPhone', { phone: '09121234567' }),
      addReply: record('addReply', detail),
      updateTicket: record('updateTicket', { changed: true, item: detail }),
      ...overrides
    }
  };
}

async function withAdminServer(repo, { role = 'support', username = 'root' } = {}, fn) {
  const audits = [];
  const app = express();
  app.use(express.json());
  app.use('/api/admin', createSupportAdminRouter({
    requireAdminAuth: (req, _res, next) => { req.admin = { username, role }; next(); },
    requireAdminRole: (req, res, next) => (['admin', 'support', 'superadmin'].includes(req.admin.role) ? next() : res.status(403).json({ error: 'INSUFFICIENT_PERMISSIONS' })),
    adminRepository: repo,
    appendAudit: async (entry) => { audits.push(entry); }
  }));
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/admin`;
  try { await fn(base, audits); } finally { await new Promise((resolve) => server.close(resolve)); }
}
const send = (url, method, body) => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

test('HTTP: list masks phones, passes whitelisted filters and static routes are not swallowed by /:id', async () => {
  const { repo, calls } = stubRepository();
  await withAdminServer(repo, { role: 'admin' }, async (base) => {
    const res = await fetch(`${base}/support?status=open,junk&assignee=me&q=test&sort=unanswered`);
    const json = await res.json();
    assert.equal(json.items[0].userPhone, '0912***4567');
    assert.equal(json.items[0].canRevealPhone, true);
    const filters = calls.find((c) => c.name === 'listTickets').args[0];
    assert.deepEqual(filters.statuses, ['open']);
    assert.equal(filters.assignee.username, 'root');
    assert.equal(filters.sort, 'unanswered');
    assert.equal((await fetch(`${base}/support/stats`)).status, 200);
    assert.equal((await fetch(`${base}/support/admins`)).status, 200);
    assert.equal((await fetch(`${base}/support/templates`)).status, 200);
    assert.equal(calls.some((c) => c.name === 'getTicketDetail'), false);
    assert.equal((await fetch(`${base}/support/${TID2}`)).status, 404);
  });
});

test('HTTP: detail masks phone; reveal is role-gated and audited', async () => {
  const { repo } = stubRepository();
  await withAdminServer(repo, { role: 'support' }, async (base, audits) => {
    const detail = await (await fetch(`${base}/support/${TID}`)).json();
    assert.equal(detail.item.userPhone, '0912***4567');
    assert.equal(detail.item.canRevealPhone, false);
    const res = await fetch(`${base}/support/${TID}/phone`);
    assert.equal(res.status, 403);
    assert.match((await res.json()).message, /[؀-ۿ]/);
    assert.equal(audits.length, 0);
  });
  await withAdminServer(repo, { role: 'admin' }, async (base, audits) => {
    const res = await fetch(`${base}/support/${TID}/phone`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).phone, '09121234567');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(audits[0].action, 'support_user_phone_revealed');
  });
});

test('HTTP: PATCH validates fields, maps conflict to 409 and stays compatible with {status}', async () => {
  const { repo, calls } = stubRepository({
    updateTicket: async (_id, _admin, changes, opts) => {
      if (opts.expectedUpdatedAt && opts.expectedUpdatedAt.getTime() === 0) throw new Error('TICKET_CONFLICT');
      return { changed: true, item: { id: TID, userPhone: '0912', changes } };
    }
  });
  await withAdminServer(repo, {}, async (base, audits) => {
    let res = await send(`${base}/support/${TID}`, 'PATCH', { status: 'resolved' });
    assert.equal(res.status, 200);
    assert.equal(audits[0].action, 'support_ticket_updated');
    for (const body of [{ status: 'gone' }, { priority: 'p0' }, { category: 'x' }, { assignee: 'a b' }, {}, { status: 'open', expectedUpdatedAt: 'nope' }]) {
      res = await send(`${base}/support/${TID}`, 'PATCH', body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.match((await res.json()).message, /[؀-ۿ]/);
    }
    res = await send(`${base}/support/${TID}`, 'PATCH', { status: 'open', expectedUpdatedAt: new Date(0).toISOString() });
    assert.equal(res.status, 409);
    assert.match((await res.json()).message, /در همین حین تغییر کرده/);
    res = await send(`${base}/support/${TID}`, 'PATCH', { assignToMe: true });
    assert.equal((await res.json()).item.changes.assignee, 'root');
  });
  assert.equal(calls.length, 0);
});

test('HTTP: replies, bulk and templates map errors to Persian 4xx', async () => {
  const fail = (code) => async () => { throw new Error(code); };
  const { repo } = stubRepository({
    addReply: fail('MESSAGE_TOO_LONG'), bulkUpdate: fail('INVALID_IDS'), createTemplate: fail('TEMPLATE_TITLE_REQUIRED'),
    updateTemplate: fail('TEMPLATE_NOT_FOUND'), deleteTemplate: fail('TEMPLATE_NOT_FOUND')
  });
  await withAdminServer(repo, {}, async (base) => {
    const cases = [
      [`${base}/support/${TID}/messages`, 'POST', { body: 'x' }, 400],
      [`${base}/support/bulk`, 'POST', { ids: [], action: 'status' }, 400],
      [`${base}/support/templates`, 'POST', {}, 400],
      [`${base}/support/templates/${TPL}`, 'PATCH', { title: 'x' }, 404],
      [`${base}/support/templates/${TPL}`, 'DELETE', undefined, 404]
    ];
    for (const [url, method, body, status] of cases) {
      const res = await send(url, method, body);
      assert.equal(res.status, status, `${method} ${url}`);
      assert.match((await res.json()).message, /[؀-ۿ]/);
    }
  });
  const ok = stubRepository();
  await withAdminServer(ok.repo, {}, async (base, audits) => {
    assert.equal((await send(`${base}/support/${TID}/messages`, 'POST', { body: 'hi', isInternal: true })).status, 201);
    const reply = ok.calls.find((c) => c.name === 'addReply');
    assert.equal(reply.args[2].isInternal, true);
    assert.equal((await send(`${base}/support/bulk`, 'POST', { ids: [TID], action: 'assign_me' })).status, 200);
    assert.equal((await send(`${base}/support/templates`, 'POST', { title: 't', body: 'b' })).status, 201);
    assert.equal((await send(`${base}/support/templates/${TPL}`, 'DELETE')).status, 200);
    assert.deepEqual(audits.map((a) => a.action), ['support_message_created', 'support_tickets_bulk_updated', 'support_template_created', 'support_template_deleted']);
  });
});

test('HTTP: CSV export is admin-role gated, masks phones and caps via repository', async () => {
  const { repo } = stubRepository();
  await withAdminServer(repo, { role: 'support' }, async (base) => {
    assert.equal((await fetch(`${base}/support/export.csv`)).status, 403);
  });
  await withAdminServer(repo, { role: 'admin' }, async (base, audits) => {
    const res = await fetch(`${base}/support/export.csv?status=open`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/csv/);
    const text = await res.text();
    assert.match(text, /0912\*\*\*4567/);
    assert.doesNotMatch(text, /09121234567/);
    assert.match(text, /"'=cmd"/);
    assert.equal(audits[0].action, 'support_tickets_exported');
  });
});

test('HTTP: audit failure does not turn a committed change into an error', async () => {
  const { repo } = stubRepository();
  const app = express();
  app.use(express.json());
  app.use('/api/admin', createSupportAdminRouter({
    requireAdminAuth: (req, _res, next) => { req.admin = { username: 'root', role: 'support' }; next(); },
    requireAdminRole: (_req, _res, next) => next(),
    adminRepository: repo,
    appendAudit: async () => { throw new Error('audit down'); }
  }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    const res = await send(`http://127.0.0.1:${server.address().port}/api/admin/support/${TID}`, 'PATCH', { status: 'closed' });
    assert.equal(res.status, 200);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
