'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const http = require('node:http'), express = require('express'), jwt = require('jsonwebtoken');
const { createFakeDb } = require('../../testing/fake-db');
const { UserRepository } = require('../../repositories/UserRepository');
const { ConversationRepository } = require('../../repositories/ConversationRepository');
const { createPrincipalResolver } = require('../auth/principal');
const { createAiRouter } = require('../ai/ai.routes');
const X = '11111111-aaaa-4aaa-8aaa-111111111111';
for (const auth of ['jwt', 'cookie']) for (const endpoint of ['followups', 'feedback']) test(`real HTTP ${endpoint} checks stored conversation for ${auth} before cache/model/write`, async t => {
  const db = createFakeDb();
  db.state.users.push({ user_id: 'B', is_banned: 0 });
  const owner = { conversation_id: X, scope_user_id: '', owner_user_id: 'B', status: 'active' };
  db.state.owners.push(owner);
  const users = new UserRepository(db), conversations = new ConversationRepository(db), secret = 'synthetic-route-key';
  const principalResolver = createPrincipalResolver({ jwt, jwtSecret: secret, usersRepository: users, sessionCookieName: 'sid', sessionRepository: { resolve: async () => ({ userId: 'B', profile: { id: 'B' } }) } });
  let calls = 0;
  const app = express();
  app.use(express.json());
  app.use(require('cookie-parser')());
  app.use(createAiRouter({ aiService: { callOpenAI: async () => { calls++; return { reply: '{"suggestions":["پرسش بعدی چیست؟"]}' }; } }, conversationsRepository: conversations, usersRepository: users, principalResolver,
    chatTurnsRepository: { getTurn: async () => ({ turn_id: 'old-turn', user_id: 'B', conversation_id: X, status: 'completed', intent: 'chat', reply: 'synthetic authorized stored reply '.repeat(5) }) },
    chatFeedbackRepository: { setFeedback: async () => { calls++; return { rating: 'up' }; } } }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const send = () => fetch(`http://127.0.0.1:${server.address().port}/api/chat/${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth === 'jwt' ? { Authorization: 'Bearer ' + jwt.sign({ sub: 'B', type: 'user' }, secret) } : { Cookie: 'sid=synthetic' }) }, body: JSON.stringify({ turnId: 'old-turn', rating: 'up' }) });
  assert.equal((await send()).status, 200);
  const before = calls;
  for (const status of ['quarantined', 'tombstone']) {
    owner.status = status;
    assert.equal((await send()).status, 404);
    assert.equal(calls, before);
  }
});
