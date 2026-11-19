'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const fse = require('fs-extra');
const { createFakeDb } = require('../testing/fake-db');
const { ConversationRepository } = require('./ConversationRepository');
const { UserRepository } = require('./UserRepository');
const { createConversationMemoryService } = require('../modules/conversation-memory/conversation-memory.service');
const { createAiController } = require('../modules/ai/ai.controller');
const { createConversationsService } = require('../modules/conversations/service');

// P1: a UUID that was used once can never be claimed again by somebody else just because its
// conversation rows are gone. A missing registry row is NOT proof that an id is unused.
// REAL: repositories, memory service (files in a temp dir), chat controller. FAKE: the database
// (in memory, schema uniqueness kept), the model and billing. The SQL is not run on MariaDB/MySQL.

const X = '11111111-aaaa-4aaa-8aaa-111111111111';
const Y = '22222222-bbbb-4bbb-8bbb-222222222222';
const Z = '33333333-cccc-4ccc-8ccc-333333333333';
const SECRET = 'SECRET-MEMORY-OF-A';

function world(t, options = {}) {
  const db = createFakeDb({ hooks: { beforeQuery: options.beforeQuery } });
  for (const id of ['A', 'B', 'C']) db.state.users.push({ user_id: `user-${id}`, name: id, age: 10, phone: `0900000000${id.charCodeAt(0) - 64}`, is_banned: 0 });
  const conversations = new ConversationRepository(db);
  const users = new UserRepository(db);
  conversations.ownership.setLegacyClaimProvider(async () => false);
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'danoa-orphan-'));
  t.after(() => fse.removeSync(storageRoot));
  const memory = createConversationMemoryService({ db, fileStore: fse, storageRoot, logger: { log() {}, warn() {}, error() {} } });
  return { db, state: db.state, conversations, users, memory, storageRoot };
}

// A legacy conversation: its rows exist (written before the registry), the registry has nothing, and
// the memory document holds A's private notes.
async function legacyConversationWithMemory(w, id = X, owner = 'user-A') {
  w.state.conversations.push({ id: w.state.nextId++, user_id: owner, conversation_id: id, messages: '[]' });
  await w.memory.readForConversation(id, { userId: owner }, { createIfMissing: true }).catch(() => undefined);
  // The registry does not know it: write the document the way the old code did (no registry row).
  const storageKey = `${id}.memory.md`;
  fs.writeFileSync(path.join(w.storageRoot, storageKey), `# Conversation Document\n\n## Conversation ID\n${id}\n\n## Confirmed Facts\n- ${SECRET}\n`);
  w.state.documents.push({ conversation_id: id, storage_key: storageKey, version: 3, status: 'ready' });
  w.state.owners = w.state.owners.filter((o) => o.conversation_id !== id);
}

async function establish(w, user, id) {
  w.conversations.ownership.generateId = () => id;
  await w.conversations.createNewConversation(user);
}

const ownerRow = (w, id) => w.state.owners.find((o) => o.conversation_id === id.toLowerCase());
const noOneCanUse = async (w, id, users = ['user-A', 'user-B', 'user-C']) => {
  for (const user of users) {
    await assert.rejects(() => w.conversations.ensureConversation(user, id), { code: 'CONVERSATION_NOT_FOUND' }, `ensure ${user}`);
    await assert.rejects(() => w.conversations.saveConversationMessages(user, id, [{ id: 'm', role: 'user', content: 'x' }]), { code: 'CONVERSATION_NOT_FOUND' }, `save ${user}`);
    await assert.rejects(() => w.memory.readForConversation(id, { userId: user }, { createIfMissing: true }), { code: 'CONVERSATION_NOT_FOUND' }, `memory read ${user}`);
    await assert.rejects(() => w.memory.createInitialForConversation(id, { userId: user }), { code: 'CONVERSATION_NOT_FOUND' }, `memory create ${user}`);
    await assert.rejects(() => w.memory.reset(id, { userId: user }), { code: 'CONVERSATION_NOT_FOUND' }, `memory reset ${user}`);
    assert.deepEqual(await w.conversations.getConversationMessages(user, id), [], `history ${user}`);
  }
  assert.equal(w.state.owners.some((o) => o.conversation_id === id.toLowerCase() && o.status === 'active'), false, 'nobody became the owner');
};

// ─── the reported attack, step by step ─────────────────────────────────────

test('REPORTED ATTACK: A owns a legacy UUID with memory, A is deleted, B submits the same UUID: B gets nothing', async (t) => {
  const w = world(t);
  await legacyConversationWithMemory(w);
  assert.equal(ownerRow(w, X), undefined, 'precondition: the registry has no record of this UUID');

  await w.users.deleteUserAndConversations('user-A');
  assert.equal(w.state.conversations.some((c) => c.conversation_id === X), false, 'precondition: the conversation rows are gone');
  assert.equal(w.state.documents.length >= 1, true, 'precondition: the memory document remains');

  assert.equal(ownerRow(w, X).status, 'tombstone', 'deletion reserved the id');
  assert.equal(ownerRow(w, X).claim_source, 'deleted_owner');
  await noOneCanUse(w, X, ['user-B', 'user-C']);
  // and the notes never reach a response
  const attempt = await w.memory.readForConversation(X, { userId: 'user-B' }, { createIfMissing: true }).then(() => 'read', (e) => e.code);
  assert.equal(attempt, 'CONVERSATION_NOT_FOUND');
});

test('the same attack when the deletion did NOT reserve the id (rows removed by an older code path): the surviving memory blocks the claim', async (t) => {
  const w = world(t);
  await legacyConversationWithMemory(w);
  w.state.conversations = w.state.conversations.filter((c) => c.user_id !== 'user-A'); // rows cascaded away, nothing reserved
  assert.equal(w.state.owners.length, 0);
  await noOneCanUse(w, X);
  assert.equal(ownerRow(w, X), undefined);
  assert.equal(ownerRow(w, X), undefined);
  assert.equal(ownerRow(w, X), undefined);
  // quarantine is permanent: asking again changes nothing
  await noOneCanUse(w, X);
  assert.equal(w.state.owners.filter((o) => o.conversation_id === X).length, 0);
});

test('orphan memory without any conversation row or registry record is not claimable', async (t) => {
  const w = world(t);
  w.state.documents.push({ conversation_id: Y, storage_key: `${Y}.memory.md`, version: 1, status: 'ready' });
  await noOneCanUse(w, Y);
  assert.equal(ownerRow(w, Y), undefined);
});

test('other surviving traces count too: memory update history and chat messages', async (t) => {
  const w = world(t);
  w.state.documentUpdates.push({ conversation_id: Y });
  w.state.chatRows.push({ conversation_id: Z, user_id: 'user-A' });
  await noOneCanUse(w, Y);
  await noOneCanUse(w, Z);
});

test('trace lookup is case-insensitive, like the registry', async (t) => {
  const w = world(t);
  w.state.documents.push({ conversation_id: Y.toUpperCase(), storage_key: 'x', version: 1, status: 'ready' });
  await noOneCanUse(w, Y);
});

test('a tombstoned UUID stays closed for everybody, forever', async (t) => {
  const w = world(t);
  await establish(w, 'user-A', X);
  await w.users.deleteUserAndConversations('user-A');
  assert.equal(ownerRow(w, X).status, 'tombstone');
  await noOneCanUse(w, X, ['user-B', 'user-C']);
  assert.equal(ownerRow(w, X).status, 'tombstone');
  assert.equal(ownerRow(w, X).owner_user_id, 'user-A', 'the tombstone keeps the original owner id; nobody else gets it');
});

test('an ambiguous legacy UUID (several holders) is quarantined, not given to anybody', async (t) => {
  const w = world(t);
  for (const user of ['user-A', 'user-B']) w.state.conversations.push({ id: w.state.nextId++, user_id: user, conversation_id: X, messages: '[]' });
  await noOneCanUse(w, X);
  assert.equal(ownerRow(w, X), undefined);
});

test('a UUID used by another account stays that account\'s: no other claim succeeds while it exists or after it is gone', async (t) => {
  const w = world(t);
  await establish(w, 'user-A', X);
  await assert.rejects(() => w.conversations.ensureConversation('user-B', X), { code: 'CONVERSATION_NOT_FOUND' });
  await w.users.deleteUserAndConversations('user-A');
  await assert.rejects(() => w.conversations.ensureConversation('user-B', X), { code: 'CONVERSATION_NOT_FOUND' });
});

test('legitimate new conversations still work: first claim, one trace lookup, and the memory document follows', async (t) => {
  const w = world(t);
  const before = w.state.counts.evidenceSelects || 0;
  await establish(w, 'user-A', Z);
  assert.equal(ownerRow(w, Z).owner_user_id, 'user-A');
  assert.equal(ownerRow(w, Z).claim_source, 'server_created');
  assert.equal(w.state.counts.evidenceSelects || 0, before, 'absence-of-evidence is never used as authority');
  const doc = await w.memory.readForConversation(Z, { userId: 'user-A' }, { createIfMissing: true });
  assert.ok(doc);
  // The owner can keep using it; it is not re-checked against traces (the registry row exists now).
  const mid = w.state.counts.evidenceSelects;
  await w.conversations.ensureConversation('user-A', Z);
  await w.conversations.saveConversationMessages('user-A', Z, [{ id: 'm', role: 'user', content: 'hi' }]);
  assert.equal(w.state.counts.evidenceSelects, mid, 'no trace lookup once the id is registered');
  assert.equal((await w.conversations.getConversationMessages('user-A', Z)).length, 1);
  await assert.rejects(() => w.memory.readForConversation(Z, { userId: 'user-B' }), { code: 'CONVERSATION_NOT_FOUND' });
});

// ─── races ─────────────────────────────────────────────────────────────────

test('two users claim an orphaned UUID at the same moment: both are refused, nobody wins', async (t) => {
  let waiting = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const w = world(t, {
    beforeQuery: async (sql) => {
      if (!sql.startsWith('SELECT conversation_id, owner_user_id, status FROM conversation_owners WHERE scope_user_id')) return;
      waiting += 1;
      if (waiting === 2) release();
      await gate;
    }
  });
  w.state.documents.push({ conversation_id: X, storage_key: `${X}.memory.md`, version: 1, status: 'ready' });
  const outcomes = await Promise.allSettled([w.conversations.ensureConversation('user-B', X), w.conversations.ensureConversation('user-C', X)]);
  assert.equal(waiting, 2, 'both really were in flight together');
  assert.deepEqual(outcomes.map((o) => o.reason?.code), ['CONVERSATION_NOT_FOUND', 'CONVERSATION_NOT_FOUND']);
  assert.equal(w.state.owners.filter((o) => o.conversation_id === X).length, 0);
  assert.equal(ownerRow(w, X), undefined);
});

test('account deletion racing with a claim: whichever order, B never ends up owning A\'s UUID', async (t) => {
  // B has read the registry (nothing) and is about to look at who held the id; A's deletion runs to the end in between.
  let paused = false;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let reached;
  const arrived = new Promise((resolve) => { reached = resolve; });
  const w = world(t, {
    beforeQuery: async (sql, params) => {
      if (!sql.startsWith('SELECT conversation_id, owner_user_id, status FROM conversation_owners WHERE scope_user_id') || paused) return;
      if (!(Array.isArray(params[0]) ? params[0] : [params[0]]).includes(X)) return;
      paused = true;
      reached();
      await gate;
    }
  });
  w.state.conversations.push({ id: w.state.nextId++, user_id: 'user-A', conversation_id: X, messages: '[]' }); // legacy A, no memory
  const claim = w.conversations.ensureConversation('user-B', X).then(() => 'claimed', (e) => e.code);
  await arrived;
  await w.users.deleteUserAndConversations('user-A'); // rows cascade away; the reservation commits with them
  release();
  assert.equal(await claim, 'CONVERSATION_NOT_FOUND');
  assert.equal(w.state.owners.some((o) => o.conversation_id === X && o.status === 'active'), false);
  assert.equal(ownerRow(w, X).status, 'tombstone');
});

test('deletion that fails part-way reserves nothing and keeps the account (one transaction)', async (t) => {
  let fail = false;
  const w = world(t, { beforeQuery: async (sql) => { if (fail && sql.startsWith('DELETE FROM app_users')) throw new Error('simulated failure'); } });
  w.state.conversations.push({ id: w.state.nextId++, user_id: 'user-A', conversation_id: X, messages: '[]' });
  fail = true;
  await assert.rejects(() => w.users.deleteUserAndConversations('user-A'), /simulated failure/);
  assert.equal(w.state.owners.length, 0, 'the reservation was rolled back with the rest');
  assert.equal(w.state.users.some((u) => u.user_id === 'user-A'), true);
});

// ─── memory service: no silent "no owner, no check" ────────────────────────

test('memory access without an owner is refused, except for the explicit administrative opt-out', async (t) => {
  const w = world(t);
  await establish(w, 'user-A', X);
  await assert.rejects(() => w.memory.readForConversation(X), { code: 'MEMORY_OWNER_REQUIRED' });
  await assert.rejects(() => w.memory.readForConversation(X, null, { createIfMissing: true }), { code: 'MEMORY_OWNER_REQUIRED' });
  await assert.rejects(() => w.memory.createInitialForConversation(X), { code: 'MEMORY_OWNER_REQUIRED' });
  await assert.rejects(() => w.memory.reset(X), { code: 'MEMORY_OWNER_REQUIRED' });
  await assert.rejects(() => w.memory.readForConversation(X, { userId: '' }), { code: 'MEMORY_OWNER_REQUIRED' });
  assert.ok(await w.memory.readForConversation(X, null, { systemAccess: true, createIfMissing: true }), 'the admin path is explicit');
  assert.ok(await w.memory.reset(X, null, { systemAccess: true }));
});

test('memory read, create, update (via the owner-checked read) and reset for the real owner still work', async (t) => {
  const w = world(t);
  await establish(w, 'user-A', Z);
  await w.memory.createInitialForConversation(Z, { userId: 'user-A' });
  const doc = await w.memory.readForConversation(Z, { userId: 'user-A' });
  assert.ok(doc.content.includes(Z));
  await w.memory.reset(Z, { userId: 'user-A' });
  for (const user of ['user-B', 'user-C']) {
    await assert.rejects(() => w.memory.readForConversation(Z, { userId: user }), { code: 'CONVERSATION_NOT_FOUND' });
    await assert.rejects(() => w.memory.reset(Z, { userId: user }), { code: 'CONVERSATION_NOT_FOUND' });
  }
});

// ─── chat controller: streaming and non-streaming ──────────────────────────

function controllerWorld(w) {
  const noa = [];
  const calls = { ai: 0, turns: 0 };
  const controller = createAiController({
    aiService: {
      async getChatBillingProfile() { return { model: 'm', maxOutputTokens: 1, thinkingBudget: 0, systemPromptChars: 1 }; },
      async streamChatMessage() { calls.ai += 1; return { reply: SECRET, conversationId: X, model: 'm', tokenUsage: null }; },
      async sendChatMessage() { calls.ai += 1; return { reply: SECRET, conversationId: X, model: 'm', tokenUsage: null }; }
    },
    errorsRepository: { logError: async () => {} },
    usersRepository: w.users,
    chatTurnsRepository: {
      async getTurn() { return null; },
      async beginTurn(input) { calls.turns += 1; return { turn: { status: 'streaming', user_id: input.userId, conversation_id: input.conversationId }, created: true }; },
      async beginAttempt() { return true; }, async finishAttempt() { return true; }, async setNoaReservation() { return true; }, async setIntent() { return true; }, async markTurn() {}
    },
    conversationsRepository: w.conversations,
    conversationMemoryService: w.memory,
    intentRouterService: { async route() { return { ok: true, route: { intent: 'chat' }, metadata: null }; } },
    noaBillingService: {
      async reserve(input) { noa.push(['reserve', input.userId]); return { reservationId: 'r', status: 'reserved', pricingMode: 'unit', totalNoa: '1', freeNoa: '0' }; },
      async capture(id) { noa.push(['capture', id]); return { reservationId: id, status: 'captured', pricingMode: 'unit', totalNoa: '1', freeNoa: '0' }; },
      async release(id) { noa.push(['release', id]); return { reservationId: id, status: 'released' }; },
      async recordShadowUsage() {}
    },
    principalResolver: { async resolve() { return { error: null, supplied: { bearer: true, session: false }, principal: { userId: 'user-B', profile: { id: 'user-B' }, authMethods: ['bearer'] } }; } }
  });
  let n = 0;
  const send = async (conversationId, stream) => {
    n += 1;
    const res = Object.assign(new EventEmitter(), {
      locals: { requestId: `q${n}` }, events: [], payload: null, statusCode: 200, destroyed: false, writableEnded: false,
      status(code) { this.statusCode = code; return this; }, setHeader() {}, flushHeaders() {},
      write(chunk) { this.events.push(String(chunk)); return true; }, json(body) { this.payload = body; return this; }, end() { this.writableEnded = true; return this; }
    });
    const req = Object.assign(new EventEmitter(), {
      headers: { authorization: 'Bearer t', ...(stream ? { accept: 'application/x-ndjson' } : {}) }, cookies: {},
      body: { message: 'سلام', conversationId, turnId: `turn-orphan-${String(n).padStart(4, '0')}`, attemptId: `attempt-orphan-${String(n).padStart(4, '0')}` }, aborted: false
    });
    await controller.postChat(req, res);
    return res;
  };
  return { send, noa, calls };
}

test('chat, streaming and non-streaming: B sending A\'s deleted legacy UUID gets "not found" before any turn, Noa or model call', async (t) => {
  const w = world(t);
  await legacyConversationWithMemory(w);
  await w.users.deleteUserAndConversations('user-A');
  const { send, noa, calls } = controllerWorld(w);
  for (const stream of [true, false]) {
    const res = await send(X, stream);
    assert.equal(res.statusCode, 404, stream ? 'streaming' : 'non-streaming');
    assert.equal(res.payload.error, 'CONVERSATION_NOT_FOUND');
    assert.equal(JSON.stringify(res.payload).includes(SECRET), false);
    assert.equal(res.events.join('').includes(SECRET), false);
  }
  assert.deepEqual(noa, [], 'nothing reserved, nothing charged');
  assert.equal(calls.ai, 0);
  assert.equal(calls.turns, 0);
  assert.equal(w.state.owners.some((o) => o.status === 'active'), false);
});

test('chat, streaming and non-streaming: a genuinely new UUID is accepted and claimed by the sender', async (t) => {
  const w = world(t);
  const { send, noa, calls } = controllerWorld(w);
  for (const [stream, id] of [[true, Z], [false, Y]]) {
    await establish(w, 'user-B', id);
    const res = await send(id, stream);
    assert.notEqual(res.statusCode, 404, stream ? 'streaming' : 'non-streaming');
    assert.equal(ownerRow(w, id).owner_user_id, 'user-B');
  }
  assert.ok(calls.ai >= 1);
  assert.ok(noa.some(([kind]) => kind === 'reserve'));
});

// ─── one consistent read rule: list, history, title ────────────────────────

test('QUARANTINE RULE: quarantined, tombstoned, unregistered and foreign conversations do not appear in lists, history or titles', async (t) => {
  const w = world(t);
  const conversations = new ConversationRepository(w.db);
  conversations.ownership.setLegacyClaimProvider(async () => false);
  const service = createConversationsService({ usersRepository: w.users, conversationsRepository: conversations, errorsRepository: { logError: async () => {} } });
  const Q = '44444444-dddd-4ddd-8ddd-444444444444';
  const T = '55555555-eeee-4eee-8eee-555555555555';
  const U = '66666666-ffff-4fff-8fff-666666666666';
  const OWN = '77777777-1111-4111-8111-777777777777';
  const FOREIGN = '88888888-2222-4222-8222-888888888888';
  const rows = [Q, T, U, OWN, FOREIGN, 'default', 'legacy-local-id'];
  for (const id of rows) w.state.conversations.push({ id: w.state.nextId++, user_id: 'user-A', conversation_id: id, title: id, messages: '[]' });
  w.state.owners.push(
    { id: 1, conversation_id: Q, scope_user_id: '', owner_user_id: null, status: 'quarantined', claim_source: 'legacy_ambiguous' },
    { id: 2, conversation_id: T, scope_user_id: '', owner_user_id: 'user-A', status: 'tombstone', claim_source: 'first_use' },
    { id: 3, conversation_id: OWN, scope_user_id: '', owner_user_id: 'user-A', status: 'active', claim_source: 'first_use' },
    { id: 4, conversation_id: FOREIGN, scope_user_id: '', owner_user_id: 'user-B', status: 'active', claim_source: 'first_use' }
  );
  w.state.nextOwnerId = 10;
  // U has no registry row at all (history from before the registry, not yet backfilled).

  const listed = (await conversations.getUserConversations('user-A')).map((c) => c.conversation_id).sort();
  assert.deepEqual(listed, [OWN, 'default', 'legacy-local-id'].sort(), 'only the owned UUID and user-local ids are listed');
  for (const id of [Q, T, U, FOREIGN]) {
    assert.deepEqual(await conversations.getConversationMessages('user-A', id), [], `history ${id}`);
    assert.equal(await conversations.setManualTitle('user-A', id, 'x'), false, `title ${id}`);
    assert.equal(await conversations.claimTitleGeneration('user-A', id), false, `auto title ${id}`);
    await assert.rejects(() => service.updateManualTitle({ userId: 'user-A', conversationId: id, title: 'x' }), { code: 'CONVERSATION_NOT_FOUND' }, `service title ${id} is "not found", never "forbidden"`);
  }
  assert.equal(await conversations.setManualTitle('user-A', OWN, 'عنوان'), true);
  assert.equal(await conversations.setManualTitle('user-A', 'default', 'عنوان'), true, 'user-local ids keep working');
  assert.deepEqual((await conversations.getConversationMessages('user-A', 'default')), []);
  // one registry lookup for the whole list, not one per conversation
  const before = w.state.counts.ownerSelects;
  await conversations.getUserConversations('user-A');
  assert.equal(w.state.counts.ownerSelects - before, 1);
});
