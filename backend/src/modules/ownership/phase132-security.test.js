'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('fs-extra');
const { EventEmitter } = require('node:events');
const { createFakeDb } = require('../../testing/fake-db');
const { ConversationRepository } = require('../../repositories/ConversationRepository');
const { UserRepository } = require('../../repositories/UserRepository');
const { createConversationMemoryService } = require('../conversation-memory/conversation-memory.service');
const { createAiController } = require('../ai/ai.controller');
const { createFollowupSuggestionsService } = require('../ai/followup-suggestions.service');
const { runHistoricalOwnershipAudit } = require('./historical-ownership-audit');
const { createConversationsService } = require('../conversations/service');
const { createPrincipalResolver } = require('../auth/principal');
const jwt = require('jsonwebtoken');
const X = '11111111-aaaa-4aaa-8aaa-111111111111';
const secret = 'SYNTHETIC_PREVIOUS_OWNER_MEMORY';
const quiet = { log() {}, warn() {}, error() {} };
function world() {
  const db = createFakeDb();
  db.state.users.push({ user_id: 'A', is_banned: 0 }, { user_id: 'B', is_banned: 0 });
  return { db, conversations: new ConversationRepository(db), users: new UserRepository(db) };
}
async function memoryWorld(t) {
  const w = world();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'danoa-132-'));
  t.after(() => fs.remove(root));
  let failMain = false;
  const main = path.join(root, X + '.memory.md');
  const fileStore = { ...fs, readFile: async (p, ...args) => {
    if (failMain && p === main) throw Object.assign(new Error('synthetic read failure'), { code: 'EIO' });
    return fs.readFile(p, ...args);
  } };
  return { ...w, root, main, failPrimary() { failMain = true; }, memory: createConversationMemoryService({ db: w.db, fileStore, storageRoot: root, logger: quiet }) };
}
for (const artifact of ['primary', 'backup']) test('unregistered orphan ' + artifact + ' cannot be claimed or overwritten', async t => {
  const w = await memoryWorld(t);
  const file = artifact === 'primary' ? w.main : path.join(w.root, X + '.memory.v42.md');
  await fs.writeFile(file, secret);
  await assert.rejects(w.conversations.ensureConversation('B', X), { code: 'CONVERSATION_NOT_FOUND' });
  w.failPrimary();
  await assert.rejects(w.memory.readForConversation(X, { userId: 'B' }), { code: 'CONVERSATION_NOT_FOUND' });
  assert.equal(await fs.readFile(file, 'utf8'), secret);
});
test('a turn-only UUID remains reserved after legacy account deletion', async () => {
  const w = world();
  w.db.state.chatTurns = [{ user_id: 'A', conversation_id: X, turn_id: 'old-turn' }];
  await w.users.deleteUserAndConversations('A');
  await assert.rejects(w.conversations.ensureConversation('B', X), { code: 'CONVERSATION_NOT_FOUND' });
  assert.equal(w.db.state.owners.find(o => o.conversation_id === X).status, 'tombstone');
});
test('legacy flag cannot turn a single contaminated row into ownership', async () => {
  const w = world();
  w.db.state.conversations.push({ id: 1, user_id: 'B', conversation_id: X, messages: '[]' });
  w.conversations.ownership.setLegacyClaimProvider(async () => true);
  await assert.rejects(w.conversations.ensureConversation('B', X), { code: 'CONVERSATION_NOT_FOUND' });
  assert.equal(w.db.state.owners.some(o => o.status === 'active'), false);
});
function response() {
  return Object.assign(new EventEmitter(), { locals: {}, statusCode: 200, events: [],
    status(n) { this.statusCode = n; return this; }, json(p) { this.payload = p; return this; },
    setHeader() {}, flushHeaders() {}, write(c) { this.events.push(JSON.parse(String(c))); return true; }, end() { this.writableEnded = true; } });
}
for (const stream of [false, true]) for (const status of ['quarantined', 'tombstone', 'foreign', 'missing']) for (const turnStatus of ['completed', 'failed', 'cancelled', 'streaming', 'needs_review']) test(`stored turn authorization: stream=${stream}, ${status}, turn=${turnStatus}`, async () => {
  const w = world();
  if (status !== 'missing') w.db.state.owners.push({ conversation_id: X, scope_user_id: '', owner_user_id: status === 'foreign' ? 'A' : null, status: status === 'foreign' ? 'active' : status });
  const turn = { turn_id: 'turn-security-0001', user_id: 'B', conversation_id: X, status: turnStatus, intent: 'chat', reply: secret };
  let writes = 0;
  const controller = createAiController({ aiService: {}, conversationsRepository: w.conversations,
    chatTurnsRepository: { getTurn: async () => turn, beginTurn: async () => { writes++; throw new Error('unexpected write'); } },
    noaBillingService: { reserve: async () => { writes++; throw new Error('unexpected reserve'); } },
    principalResolver: { resolve: async () => ({ principal: { userId: 'B', profile: { id: 'B' } }, supplied: { bearer: true } }) },
    errorsRepository: { logError: async () => {} } });
  const req = Object.assign(new EventEmitter(), { headers: { accept: stream ? 'application/x-ndjson' : 'application/json' }, cookies: {}, body: { message: 'hello', conversationId: 'default', turnId: turn.turn_id, attemptId: 'attempt-security-0001' } });
  const res = response();
  await controller.postChat(req, res);
  assert.equal(res.statusCode, 404);
  assert.equal(JSON.stringify([res.payload, res.events]).includes(secret), false);
  assert.equal(writes, 0);
});
test('followups authorize again before using a cache entry or making a model call', async () => {
  const w = world();
  const row = { conversation_id: X, scope_user_id: '', owner_user_id: 'B', status: 'active' };
  w.db.state.owners.push(row);
  let calls = 0;
  const service = createFollowupSuggestionsService({ conversationsRepository: w.conversations,
    chatTurnsRepository: { getTurn: async () => ({ user_id: 'B', conversation_id: X, status: 'completed', intent: 'chat', reply: secret.repeat(4) }) },
    usersRepository: w.users, aiService: { callOpenAI: async () => { calls++; return { reply: '{"suggestions":["پرسش بعدی چیست؟"]}' }; } }, logger: quiet });
  await service.suggestForTurn({ userId: 'B', turnId: 'old-turn' });
  row.status = 'quarantined';
  await assert.rejects(service.suggestForTurn({ userId: 'B', turnId: 'old-turn' }), { code: 'TURN_NOT_FOUND' });
  assert.equal(calls, 1);
});
test('a turn inserted by a racing request is authorized before claiming execution or reserving Noa', async () => {
  const w = world();
  let sideEffects = 0;
  const turn = { turn_id: 'turn-racing-00001', user_id: 'B', conversation_id: X, status: 'failed', reply: secret };
  const controller = createAiController({ aiService: {}, conversationsRepository: w.conversations, errorsRepository: { logError: async () => {} },
    principalResolver: { resolve: async () => ({ principal: { userId: 'B', profile: { id: 'B' } }, supplied: { bearer: true } }) },
    chatTurnsRepository: { getTurn: async () => null, beginTurn: async () => ({ turn, created: false }), claimTurnForExecution: async () => { sideEffects++; return true; } },
    noaBillingService: { reserve: async () => { sideEffects++; throw new Error('unexpected charge'); } } });
  const req = Object.assign(new EventEmitter(), { headers: {}, cookies: {}, body: { message: 'hello', conversationId: 'default', turnId: turn.turn_id, attemptId: 'attempt-racing-00001' } });
  const res = response();
  await controller.postChat(req, res);
  assert.equal(res.statusCode, 404);
  assert.equal(sideEffects, 0);
});
test('audit explicitly reports a missing registry even when UUID conversation rows exist', async () => {
  const db = { query: async sql => {
    if (sql.includes('FROM conversation_owners')) throw Object.assign(new Error('synthetic missing registry'), { code: 'ER_NO_SUCH_TABLE', errno: 1146 });
    if (sql.includes('FROM app_conversations WHERE conversation_id >')) return [[{ conversation_id: X, holders: 1, only_user: 'A' }]];
    if (sql.includes('FROM app_conversations WHERE id >')) return [[]];
    if (sql.includes('FROM uploaded_images')) throw Object.assign(new Error('synthetic missing images registry'), { code: 'ER_NO_SUCH_TABLE' });
    return [[]];
  } };
  const { report } = await runHistoricalOwnershipAudit({ db });
  assert.equal(report.registry.present, false);
});

test('server creation establishes ownership; clients cannot claim a supplied UUID via sync', async () => {
  const w = world();
  w.conversations.ownership.generateId = () => X;
  const service = createConversationsService({ conversationsRepository: w.conversations });
  const result = await service.createConversation({ userId: 'A' });
  assert.equal(result.conversationId, X);
  assert.equal(w.db.state.owners[0].claim_source, 'server_created');
  assert.equal(await w.conversations.authorizeConversation({ conversationId: X, userId: 'A' }), 'owner');
  const rejected = [];
  assert.equal(await w.conversations.replaceUserConversations('B', [{ conversation_id: X, messages: [] }], { rejected }), 0);
  assert.deepEqual(rejected, [X]);
});
test('concurrent client claims of an unknown UUID both fail without creating any owner', async () => {
  const w = world();
  const results = await Promise.allSettled(['A', 'B'].map(u => w.conversations.ensureConversation(u, X)));
  assert.deepEqual(results.map(r => r.status), ['rejected', 'rejected']);
  assert.equal(w.db.state.owners.length, 0);
});
test('server allocation collision cannot overwrite an existing tombstone', async () => {
  const w = world();
  w.db.state.owners.push({ conversation_id: X, scope_user_id: '', owner_user_id: 'A', status: 'tombstone' });
  w.conversations.ownership.generateId = () => X;
  await assert.rejects(w.conversations.createNewConversation('A'), { code: 'CONVERSATION_ALLOCATION_CONFLICT' });
  assert.equal(w.db.state.owners[0].status, 'tombstone');
});
test('a principal whose account was deleted cannot establish a fresh owner', async () => {
  const w = world();
  await w.users.deleteUserAndConversations('A');
  await assert.rejects(w.conversations.createNewConversation('A'), { code: 'AUTHENTICATED_USER_REQUIRED' });
  assert.equal(w.db.state.owners.length, 0);
});
for (const artifact of ['primary', 'backup']) test('an active legacy registry row does not attest orphan ' + artifact + ' bytes', async t => {
  const w = await memoryWorld(t);
  w.db.state.owners.push({ conversation_id: X, scope_user_id: '', owner_user_id: 'B', status: 'active', claim_source: 'first_use' });
  const file = artifact === 'primary' ? w.main : path.join(w.root, X + '.memory.v42.md');
  await fs.writeFile(file, secret);
  await assert.rejects(w.memory.readForConversation(X, { userId: 'B' }), { code: 'MEMORY_PROVENANCE_REQUIRED' });
  assert.equal(await fs.readFile(file, 'utf8'), secret);
});
test('backup fallback verifies exact owner and bytes, skips an orphan backup, and rechecks revocation', async t => {
  const w = await memoryWorld(t);
  w.conversations.ownership.generateId = () => X;
  await w.conversations.createNewConversation('A');
  const first = await w.memory.readForConversation(X, { userId: 'A' });
  for (const version of [42, 43, 44]) await fs.writeFile(path.join(w.root, X + `.memory.v${version}.md`), secret);
  await w.memory.saveUpdatedDocument({ conversationId: X, owner: { userId: 'A' }, content: first.content.replace('هنوز مشخص نشده است.', 'موضوع ساختگی') });
  w.failPrimary();
  const recovered = await w.memory.readForConversation(X, { userId: 'A' });
  assert.equal(recovered.content, first.content);
  assert.equal(recovered.content.includes(secret), false);
  await assert.rejects(w.memory.readForConversation(X, { userId: 'B' }), { code: 'CONVERSATION_NOT_FOUND' });
  w.db.state.owners[0].status = 'tombstone';
  await assert.rejects(w.memory.readForConversation(X, { userId: 'A' }), { code: 'CONVERSATION_NOT_FOUND' });
});
test('a changed primary hash is denied and the file is preserved', async t => {
  const w = await memoryWorld(t);
  w.conversations.ownership.generateId = () => X;
  await w.conversations.createNewConversation('A');
  await w.memory.readForConversation(X, { userId: 'A' });
  await fs.writeFile(w.main, secret);
  await assert.rejects(w.memory.readForConversation(X, { userId: 'A' }), { code: 'MEMORY_PROVENANCE_REQUIRED' });
  assert.equal(await fs.readFile(w.main, 'utf8'), secret);
});
for (const auth of ['jwt', 'cookie']) for (const stream of [false, true]) test(`real ${auth} resolver: legitimate replay and cross-conversation denial, stream=${stream}`, async () => {
  const w = world(), key = 'synthetic-only-secret';
  w.db.state.owners.push({ conversation_id: X, scope_user_id: '', owner_user_id: 'B', status: 'active' });
  const principalResolver = createPrincipalResolver({ jwt, jwtSecret: key, usersRepository: w.users, sessionCookieName: 'sid', sessionRepository: { resolve: async () => ({ userId: 'B', profile: { id: 'B' } }) } });
  const turn = { turn_id: 'turn-retry-00001', user_id: 'B', conversation_id: X, status: 'completed', intent: 'chat', reply: 'synthetic-authorized-reply' };
  const controller = createAiController({ aiService: {}, conversationsRepository: w.conversations, chatTurnsRepository: { getTurn: async () => turn }, principalResolver, errorsRepository: { logError: async () => {} } });
  for (const [conversationId, expected] of [[X, 200], ['default', 404]]) {
    const req = Object.assign(new EventEmitter(), { headers: { accept: stream ? 'application/x-ndjson' : 'application/json', ...(auth === 'jwt' ? { authorization: 'Bearer ' + jwt.sign({ sub: 'B', type: 'user' }, key) } : {}) }, cookies: auth === 'cookie' ? { sid: 'synthetic-session' } : {}, body: { message: 'hello', conversationId, turnId: turn.turn_id, attemptId: 'attempt-retry-0001' } });
    const res = response();
    await controller.postChat(req, res);
    assert.equal(res.statusCode, expected);
    assert.equal(JSON.stringify([res.payload, res.events]).includes(turn.reply), expected === 200);
  }
});
