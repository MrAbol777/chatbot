const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const {
  SupportRepository, sanitizeContext, mapTicketForUser, REOPEN_SYSTEM_MESSAGE
} = require('./support.repository');
const { createSupportUserRouter, createSupportBodyParser, createBurstLimiter } = require('./support.routes');

const UID = 'user-1';
const TID = '11111111-1111-4111-8111-111111111111';

// Minimal in-memory fake of the pool/connection used by the repository.
function createFakeDb({ ticketStatus = 'open', recentTickets = 0, activeTickets = 0, recentMessages = 0, failOn = null } = {}) {
  const log = [];
  const state = { events: [], ticketStatus };
  const run = async (sql, params) => {
    const text = sql.replace(/\s+/g, ' ').trim();
    log.push({ sql: text, params });
    if (failOn && failOn.test(text)) throw new Error('DB_FAIL');
    if (/SELECT COUNT\(\*\) AS total FROM app_support_tickets WHERE user_id = \? AND created_at/.test(text)) return [[{ total: recentTickets }]];
    if (/SELECT COUNT\(\*\) AS total FROM app_support_tickets WHERE user_id = \? AND status NOT IN/.test(text)) return [[{ total: activeTickets }]];
    if (/SELECT COUNT\(\*\) AS total FROM app_support_messages/.test(text)) return [[{ total: recentMessages }]];
    if (/^SELECT ticket_id FROM app_support_tickets/.test(text)) return [[{ ticket_id: TID }]];
    if (/^SELECT status FROM app_support_tickets/.test(text)) return [[{ status: state.ticketStatus }]];
    if (/^UPDATE app_support_tickets SET status = 'open'/.test(text)) return [{ affectedRows: 1 }];
    if (/^SELECT \* FROM app_support_tickets WHERE ticket_id/.test(text)) {
      return [[{ ticket_id: TID, ticket_code: 'SUP-1', user_id: UID, subject: 's', category: 'technical', priority: 'normal', status: 'open', assigned_admin_username: 'root', context: null }]];
    }
    if (/^SELECT \* FROM app_support_messages/.test(text)) {
      return [[
        { message_id: 'm1', author_type: 'user', author_id: UID, body: 'hi', is_internal: 0 },
        { message_id: 'm2', author_type: 'admin', author_id: 'root', body: 'reply', is_internal: 0 },
        { message_id: 'm3', author_type: 'admin', author_id: 'root', body: 'secret', is_internal: 1 }
      ]];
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

const inserts = (log) => log.filter((entry) => /^INSERT INTO app_support_messages/.test(entry.sql));

test('sanitizeContext keeps only whitelisted string fields and strips query/hash', () => {
  const result = sanitizeContext({
    sourcePath: `/chat?token=abc#frag${'x'.repeat(400)}`,
    pageUrl: 'https://danoa.ir/chat/1?access_token=secret#x',
    userAgent: 'u'.repeat(900),
    viewport: '1920x1080-extra-long-value',
    token: 'leak',
    nested: { a: 1 },
    extra: 5
  });
  assert.deepEqual(Object.keys(result).sort(), ['pageUrl', 'sourcePath', 'userAgent', 'viewport']);
  assert.equal(result.sourcePath, '/chat');
  assert.equal(result.pageUrl, 'https://danoa.ir/chat/1');
  assert.equal(result.userAgent.length, 400);
  assert.equal(result.viewport.length, 20);
  assert.equal(sanitizeContext({ sourcePath: 5, pageUrl: {} }), null);
  assert.equal(sanitizeContext('x'), null);
  assert.equal(sanitizeContext([1]), null);
});

test('createTicket stores only sanitized context', async () => {
  const { db, log } = createFakeDb();
  await new SupportRepository(db).createTicket({
    userId: UID, subject: 's', message: 'm', context: { pageUrl: 'https://a.b/c?t=1', secret: 'x' }
  });
  const insert = log.find((entry) => /^INSERT INTO app_support_tickets/.test(entry.sql));
  assert.equal(insert.params[4], JSON.stringify({ pageUrl: 'https://a.b/c' }));
});

test('createTicket enforces hourly ticket limit, active cap and message quota', async () => {
  let fake = createFakeDb({ recentTickets: 5 });
  await assert.rejects(new SupportRepository(fake.db).createTicket({ userId: UID, subject: 's', message: 'm' }), { message: 'TICKET_RATE_LIMITED' });
  assert.ok(fake.state.events.includes('rollback'));
  assert.equal(fake.log.some((entry) => /^INSERT/.test(entry.sql)), false);

  fake = createFakeDb({ activeTickets: 10 });
  await assert.rejects(new SupportRepository(fake.db).createTicket({ userId: UID, subject: 's', message: 'm' }), { message: 'TOO_MANY_OPEN_TICKETS' });

  fake = createFakeDb({ recentMessages: 30 });
  await assert.rejects(new SupportRepository(fake.db).createTicket({ userId: UID, subject: 's', message: 'm' }), { message: 'MESSAGE_RATE_LIMITED' });

  fake = createFakeDb({ recentTickets: 4, activeTickets: 9, recentMessages: 29 });
  const item = await new SupportRepository(fake.db).createTicket({ userId: UID, subject: 's', message: 'm' });
  assert.ok(item);
  assert.ok(fake.state.events.includes('commit'));
});

test('addUserMessage rejects over the hourly message limit', async () => {
  const fake = createFakeDb({ recentMessages: 30 });
  await assert.rejects(new SupportRepository(fake.db).addUserMessage(TID, UID, 'hello'), { message: 'MESSAGE_RATE_LIMITED' });
  assert.equal(inserts(fake.log).length, 0);
  assert.ok(fake.state.events.includes('rollback'));
});

test('addUserMessage on a resolved ticket reopens it with a system message in one transaction', async () => {
  for (const status of ['resolved', 'closed']) {
    const fake = createFakeDb({ ticketStatus: status });
    await new SupportRepository(fake.db).addUserMessage(TID, UID, 'hello');
    const rows = inserts(fake.log);
    assert.equal(rows.length, 2);
    assert.match(rows[0].sql, /'user'/);
    assert.match(rows[1].sql, /'system'/);
    assert.equal(rows[1].params[2], REOPEN_SYSTEM_MESSAGE);
    assert.deepEqual(fake.state.events.slice(0, 1), ['begin']);
    assert.ok(fake.state.events.indexOf('commit') > fake.state.events.indexOf('begin'));
    assert.equal(fake.state.events.includes('rollback'), false);
  }
});

test('addUserMessage on an active ticket adds no system message', async () => {
  const fake = createFakeDb({ ticketStatus: 'waiting_user' });
  await new SupportRepository(fake.db).addUserMessage(TID, UID, 'hello');
  assert.equal(inserts(fake.log).length, 1);
});

test('addUserMessage rolls back when the INSERT fails', async () => {
  const fake = createFakeDb({ failOn: /^INSERT INTO app_support_messages/ });
  await assert.rejects(new SupportRepository(fake.db).addUserMessage(TID, UID, 'hello'), { message: 'DB_FAIL' });
  assert.ok(fake.state.events.includes('rollback'));
  assert.equal(fake.state.events.includes('commit'), false);
  assert.ok(fake.state.events.includes('release'));
});

test('addUserMessage for unknown ticket throws TICKET_NOT_FOUND and rolls back', async () => {
  const fake = createFakeDb();
  const original = fake.db.getConnection;
  fake.db.getConnection = async () => {
    const connection = await original();
    const query = connection.query;
    connection.query = async (sql, params) => (/^SELECT status/.test(sql.trim()) ? [[]] : query(sql, params));
    return connection;
  };
  await assert.rejects(new SupportRepository(fake.db).addUserMessage(TID, UID, 'hello'), { message: 'TICKET_NOT_FOUND' });
  assert.ok(fake.state.events.includes('rollback'));
});

test('getForUser hides admin identity, phone/age and internal notes', async () => {
  const fake = createFakeDb();
  const item = await new SupportRepository(fake.db).getForUser(TID, UID);
  assert.equal(item.assignedAdminUsername, undefined);
  assert.equal(item.userPhone, undefined);
  assert.equal(item.userAge, undefined);
  assert.equal(item.messages.length, 2);
  assert.equal(item.messages.some((m) => m.isInternal !== undefined || m.authorId !== undefined), false);
  assert.equal(item.messages[0].authorName, 'شما');
  assert.equal(item.messages[1].authorName, 'پشتیبانی دانوآ');
  assert.equal(JSON.stringify(item).includes('root'), false);
  assert.equal(JSON.stringify(item).includes('secret'), false);
  assert.equal(mapTicketForUser(null), null);
});

test('admin message author shows the user name instead of "شما" while admin API shape is preserved', async () => {
  const fake = createFakeDb();
  const original = fake.db.query;
  fake.db.query = async (sql, params) => {
    if (/FROM app_support_tickets t JOIN app_users u/.test(sql)) {
      return [[{ ticket_id: TID, ticket_code: 'SUP-1', user_id: UID, user_name: 'علی', user_phone: '0912', user_age: 20, assigned_admin_username: 'root', status: 'open' }]];
    }
    return original(sql, params);
  };
  const item = await new SupportRepository(fake.db).getForAdmin(TID);
  assert.equal(item.messages[0].authorName, 'علی');
  assert.equal(item.messages[2].isInternal, true);
  assert.equal(item.userPhone, '0912');
  assert.equal(item.assignedAdminUsername, 'root');
});

test('internal admin notes never change ticket status; public replies set waiting_user', async () => {
  let fake = createFakeDb();
  await new SupportRepository(fake.db).addAdminMessage(TID, 'root', 'note', true);
  assert.equal(fake.log.some((entry) => /^UPDATE app_support_tickets/.test(entry.sql)), false);
  assert.equal(inserts(fake.log).length, 1);

  fake = createFakeDb();
  await new SupportRepository(fake.db).addAdminMessage(TID, 'root', 'reply', false);
  const update = fake.log.find((entry) => /^UPDATE app_support_tickets/.test(entry.sql));
  assert.match(update.sql, /status = 'waiting_user'/);
});

// ---- HTTP level ----
async function withServer(repository, { principal = { userId: UID }, resolution } = {}, fn, burstMax) {
  const app = express();
  app.use('/api/support', createSupportBodyParser());
  app.use(express.json({ limit: '10mb' }));
  app.use(createSupportUserRouter({
    principalResolver: { resolve: async (req) => { const r = resolution || { principal, supplied: {} }; if (r.principal) req.authPrincipal = r.principal; return r; } },
    repository,
    burstLimiter: createBurstLimiter({ max: burstMax || 100 })
  }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { await new Promise((resolve) => server.close(resolve)); }
}

const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('routes map limit errors to 429 with Persian message', async () => {
  for (const code of ['TICKET_RATE_LIMITED', 'TOO_MANY_OPEN_TICKETS', 'MESSAGE_RATE_LIMITED']) {
    const repository = { createTicket: async () => { throw new Error(code); }, addUserMessage: async () => { throw new Error(code); } };
    await withServer(repository, {}, async (base) => {
      const res = await post(`${base}/api/support`, { subject: 's', message: 'm' });
      assert.equal(res.status, 429);
      const json = await res.json();
      assert.equal(json.error, code);
      assert.match(json.message, /[؀-ۿ]/);
      if (code === 'MESSAGE_RATE_LIMITED') assert.equal((await post(`${base}/api/support/${TID}/messages`, { body: 'x' })).status, 429);
    });
  }
});

test('support body parser rejects bodies over 64kb with 413 and Persian message', async () => {
  const repository = { createTicket: async () => ({ id: TID }) };
  await withServer(repository, {}, async (base) => {
    const res = await post(`${base}/api/support`, { subject: 's', message: 'x'.repeat(70 * 1024) });
    assert.equal(res.status, 413);
    assert.match((await res.json()).message, /[؀-ۿ]/);
    const ok = await post(`${base}/api/support`, { subject: 's', message: 'ok' });
    assert.equal(ok.status, 201);
    const bad = await post(`${base}/api/support`, '{not json');
    assert.equal(bad.status, 400);
  });
});

test('burst limiter returns 429 after too many writes per minute', async () => {
  const repository = { createTicket: async () => ({ id: TID }) };
  await withServer(repository, {}, async (base) => {
    assert.equal((await post(`${base}/api/support`, { subject: 's', message: 'm' })).status, 201);
    assert.equal((await post(`${base}/api/support`, { subject: 's', message: 'm' })).status, 201);
    const res = await post(`${base}/api/support`, { subject: 's', message: 'm' });
    assert.equal(res.status, 429);
    assert.match((await res.json()).message, /[؀-ۿ]/);
  }, 2);
});

test('support 401 carries Persian message for expired session and unauthenticated', async () => {
  const repository = { listForUser: async () => [] };
  await withServer(repository, { resolution: { error: 'SESSION_EXPIRED', principal: null, supplied: {} } }, async (base) => {
    const res = await fetch(`${base}/api/support`);
    assert.equal(res.status, 401);
    const json = await res.json();
    assert.equal(json.message, 'نشست شما منقضی شده؛ دوباره وارد شوید.');
    assert.equal(json.error, 'SESSION_EXPIRED');
  });
  await withServer(repository, { resolution: { principal: null, supplied: {} } }, async (base) => {
    const res = await fetch(`${base}/api/support`);
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, 'AUTHENTICATION_REQUIRED');
  });
});
