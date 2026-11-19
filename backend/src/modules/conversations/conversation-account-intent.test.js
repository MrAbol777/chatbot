'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');
const { createFakeDb } = require('../../testing/fake-db');
const { ConversationRepository } = require('../../repositories/ConversationRepository');
const { UserRepository } = require('../../repositories/UserRepository');
const { createConversationsModule } = require('./index');
const { createPrincipalResolver } = require('../auth/principal');

// Account-intent binding of the conversation APIs. REAL: HTTP, jsonwebtoken verification, the principal
// resolver, controller, service and repositories. FAKE: the database (in memory) and the session store.
// The client says which account it MEANT (`expectedAccountId`, captured from a server-verified identity); the
// server compares it with the authenticated principal BEFORE writing. The claim is not authentication and
// never overrides the principal: it can only make a request fail.

const SECRET = 'synthetic-test-secret';
const A_SECRET = 'محتوای محرمانه حساب الف';
const tokenFor = (sub, extra = {}) => jwt.sign({ sub, type: 'user', ...extra }, SECRET, { expiresIn: '5m' });

async function world(t) {
  const db = createFakeDb();
  for (const id of ['user-A', 'user-B']) db.state.users.push({ user_id: id, name: id, age: 12, phone: `0900${id.slice(-1).charCodeAt(0)}`, is_banned: 0 });
  const users = new UserRepository(db);
  const conversations = new ConversationRepository(db);
  const principalResolver = createPrincipalResolver({
    jwt, jwtSecret: SECRET, usersRepository: users, sessionCookieName: 'sid',
    sessionRepository: { resolve: async (raw) => (raw === 'cookie-A' ? { userId: 'user-A', provider: 'viana', profile: { id: 'user-A' } } : raw === 'cookie-B' ? { userId: 'user-B', provider: 'viana', profile: { id: 'user-B' } } : null) }
  });
  const { router } = createConversationsModule({
    usersRepository: { ensureUserExists: (...a) => users.ensureUserExists(...a) },
    conversationsRepository: {
      getUserConversations: (...a) => conversations.getUserConversations(...a),
      replaceUserConversations: (...a) => conversations.replaceUserConversations(...a),
      ensureConversation: (...a) => conversations.ensureConversation(...a),
      createNewConversation: (...a) => conversations.createNewConversation(...a),
      setManualTitle: (...a) => conversations.setManualTitle(...a),
      conversationExists: (...a) => conversations.conversationExists(...a)
    },
    errorsRepository: { logError: async () => {} },
    now: () => new Date().toISOString(),
    resolveOwner: async (req) => {
      const resolution = await principalResolver.resolve(req);
      if (resolution.error) return { error: resolution.error };
      return resolution.principal ? { userId: resolution.principal.userId, type: 'authenticated' } : null;
    }
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.cookies = Object.fromEntries(String(req.headers.cookie || '').split(';').map((p) => p.trim().split('=')).filter((p) => p[0])); next(); });
  app.use('/api/conversations', router);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, { bearer = null, cookie = null, body = {} } = {}) => new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const headers = { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) };
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    if (cookie) headers.cookie = `sid=${cookie}`;
    const request = http.request(`${base}${path}`, { method: 'POST', headers }, (response) => {
      const chunks = [];
      response.on('data', (c) => chunks.push(c));
      response.on('end', () => resolve({ status: response.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }));
    });
    request.on('error', reject);
    request.write(payload);
    request.end();
  });
  const item = (id, text) => ({ id, title: 't', pinned: false, createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z', messages: [{ id: `m-${id}`, role: 'user', content: text, timestamp: '2026-11-01T10:00:00.000Z' }] });
  const stored = () => JSON.stringify(db.state.conversations);
  const sync = (auth, expectedAccountId, extra = {}) => call('/api/conversations/sync', { ...auth, body: { profile: { id: 'user-A', phone: '09000000001' }, items: [item('default', A_SECRET)], ...(expectedAccountId === undefined ? {} : { expectedAccountId }), ...extra } });
  return { db, call, sync, stored, item };
}

test('ORIGINAL ATTACK: A\'s pending sync goes out with B\'s credentials and no account intent: it is refused and nothing is written', async (t) => {
  const w = await world(t);
  // the token/profile gap: the request carries A's local conversations (and A's profile) but B's Bearer token
  const res = await w.sync({ bearer: tokenFor('user-B') }, undefined);
  assert.equal(res.status, 400);
  assert.equal(res.json.error, 'ACCOUNT_INTENT_REQUIRED');
  assert.equal(w.stored().includes(A_SECRET), false, 'nothing of A was stored under B');
  assert.deepEqual(w.db.state.writes.conversationInserts, []);
  assert.deepEqual(w.db.state.writes.conversationSaves, []);
});

test('A to B in the gap: intent says A, credentials are B => 409, no insert and no update', async (t) => {
  const w = await world(t);
  const res = await w.sync({ bearer: tokenFor('user-B') }, 'user-A');
  assert.equal(res.status, 409);
  assert.equal(res.json.error, 'ACCOUNT_MISMATCH');
  assert.equal(JSON.stringify(res.json).includes(A_SECRET), false);
  assert.equal(w.db.state.conversations.length, 0);
  assert.deepEqual(w.db.state.writes.conversationInserts.concat(w.db.state.writes.conversationSaves), []);
});

test('B to A is refused the same way', async (t) => {
  const w = await world(t);
  const res = await w.sync({ bearer: tokenFor('user-A') }, 'user-B', { items: [w.item('default', 'محتوای ب')] });
  assert.equal(res.status, 409);
  assert.equal(w.db.state.conversations.length, 0);
});

test('a matching intent syncs under the PRINCIPAL (JWT), and token rotation for the same account keeps working', async (t) => {
  const w = await world(t);
  const first = await w.sync({ bearer: tokenFor('user-A') }, 'user-A');
  assert.equal(first.status, 200);
  const rotated = await w.sync({ bearer: tokenFor('user-A', { jti: 'rotated' }) }, 'user-A');
  assert.equal(rotated.status, 200);
  assert.deepEqual([...new Set(w.db.state.conversations.map((c) => c.user_id))], ['user-A']);
  assert.equal(w.db.state.conversations.length, 1);
});

test('cookie-only sessions: matching intent succeeds, mismatch is refused without writes', async (t) => {
  const w = await world(t);
  assert.equal((await w.sync({ cookie: 'cookie-A' }, 'user-A')).status, 200);
  const before = w.stored();
  const res = await w.sync({ cookie: 'cookie-B' }, 'user-A');
  assert.equal(res.status, 409);
  assert.equal(w.stored(), before, 'B\'s session wrote nothing');
  assert.equal(w.db.state.conversations.some((c) => c.user_id === 'user-B'), false);
});

test('conflicting Bearer and Cookie credentials are refused before any intent matters', async (t) => {
  const w = await world(t);
  const res = await w.sync({ bearer: tokenFor('user-A'), cookie: 'cookie-B' }, 'user-A');
  assert.equal(res.status, 401);
  assert.equal(w.db.state.conversations.length, 0);
});

test('the intent is a claim, not authentication: no credentials, a wrong-purpose token or a forged intent never authenticate', async (t) => {
  const w = await world(t);
  assert.equal((await w.sync({}, 'user-A')).status, 401);
  assert.equal((await w.sync({ bearer: jwt.sign({ sub: 'user-A', purpose: 'video-content' }, SECRET) }, 'user-A')).status, 401);
  assert.equal((await w.sync({ bearer: 'not-a-token' }, 'user-A')).status, 401);
  assert.equal(w.db.state.conversations.length, 0);
});

test('malformed intents are refused: empty, whitespace, number, object, array, null, oversized', async (t) => {
  const w = await world(t);
  for (const bad of ['', '   ', 5, {}, ['user-A'], null, 'x'.repeat(300)]) {
    const res = await w.sync({ bearer: tokenFor('user-A') }, bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.equal(res.json.error, 'ACCOUNT_INTENT_REQUIRED');
  }
  assert.equal(w.db.state.conversations.length, 0);
});

test('a client-editable profile id or phone never substitutes for the intent or the principal', async (t) => {
  const w = await world(t);
  // profile says B, intent says A, principal is B: still a mismatch
  assert.equal((await w.sync({ bearer: tokenFor('user-B') }, 'user-A', { profile: { id: 'user-B', phone: '09000000002' } })).status, 409);
  // profile says A (matches the intent), principal is B: still a mismatch
  assert.equal((await w.sync({ bearer: tokenFor('user-B') }, 'user-A', { profile: { id: 'user-A' } })).status, 409);
  // no intent but a matching profile id is not an intent
  assert.equal((await w.sync({ bearer: tokenFor('user-A') }, undefined, { profile: { id: 'user-A' } })).status, 400);
  assert.equal(w.db.state.conversations.length, 0);
});

test('load and create: a mismatching intent is refused with nothing returned or created; an absent intent keeps the old contract', async (t) => {
  const w = await world(t);
  await w.sync({ bearer: tokenFor('user-A') }, 'user-A');
  const mismatch = await w.call('/api/conversations/load', { bearer: tokenFor('user-B'), body: { profile: {}, expectedAccountId: 'user-A' } });
  assert.equal(mismatch.status, 409);
  assert.equal(JSON.stringify(mismatch.json).includes(A_SECRET), false);
  const before = w.db.state.conversations.length;
  const created = await w.call('/api/conversations', { bearer: tokenFor('user-B'), body: { profile: {}, expectedAccountId: 'user-A' } });
  assert.equal(created.status, 409);
  assert.equal(w.db.state.conversations.length, before);
  assert.equal(w.db.state.owners.length, 0, 'no ownership was claimed for a refused create');
  // backwards compatible for read/create without an intent
  assert.equal((await w.call('/api/conversations/load', { bearer: tokenFor('user-B'), body: { profile: {} } })).status, 200);
  assert.equal((await w.call('/api/conversations', { bearer: tokenFor('user-B'), body: { profile: {} } })).status, 201);
});
