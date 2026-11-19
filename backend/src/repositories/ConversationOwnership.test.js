'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const fse = require('fs-extra');
const { createFakeDb } = require('../testing/fake-db');
const { ConversationRepository } = require('./ConversationRepository');
const { UserRepository } = require('./UserRepository');
const { ConversationOwnershipRepository } = require('./ConversationOwnershipRepository');
const { createConversationMemoryService } = require('../modules/conversation-memory/conversation-memory.service');
const { assertConversationAccess } = require('../modules/conversations/conversation-access');
const { createConversationsService } = require('../modules/conversations/service');

// The conversation ownership registry, with the REAL repositories over an in-memory database that keeps
// the schema's uniqueness rules. The SQL itself is not run against MariaDB/MySQL here (no database was
// authorized for tests): these tests prove the logic and the statements the repositories send.

const X = '11111111-aaaa-4aaa-8aaa-111111111111';
const Y = '22222222-bbbb-4bbb-8bbb-222222222222';
const Z = '33333333-cccc-4ccc-8ccc-333333333333';

function world(options = {}) {
  const log = [];
  const db = createFakeDb({
    hooks: {
      beforeQuery: async (sql, params) => {
        log.push(sql);
        if (options.beforeQuery) await options.beforeQuery(sql, params);
      }
    }
  });
  for (const id of ['A', 'B', 'C']) db.state.users.push({ user_id: `user-${id}`, name: id, age: 10, phone: `0900000000${id.charCodeAt(0) - 64}`, is_banned: 0 });
  const conversations = new ConversationRepository(db);
  const users = new UserRepository(db);
  const settingsReads = [];
  conversations.ownership.setLegacyClaimProvider(async () => { settingsReads.push(1); return Boolean(options.legacyClaim); });
  return { db, state: db.state, conversations, users, log, settingsReads };
}

async function establish(w, user, id) {
  if (!w.state.owners.some(o => o.conversation_id === id)) {
    w.conversations.ownership.generateId = () => id;
    await w.conversations.createNewConversation(user);
  } else await w.conversations.ensureConversation(user, id);
}

const ownerOf = (w, id) => w.state.owners.find((o) => o.conversation_id === id.toLowerCase());
const message = (text) => [{ id: `m-${text}`, role: 'user', content: text }];

test('A creates a UUID conversation: A owns it, once, and A can use it', async () => {
  const w = world();
  await establish(w, 'user-A', X);
  assert.equal(await w.conversations.getConversationOwnerId(X), 'user-A');
  assert.deepEqual(ownerOf(w, X) && [ownerOf(w, X).owner_user_id, ownerOf(w, X).status, ownerOf(w, X).claim_source], ['user-A', 'active', 'server_created']);
  await w.conversations.saveConversationMessages('user-A', X, message('hello'));
  assert.equal((await w.conversations.getConversationMessages('user-A', X)).length, 1);
  await assertConversationAccess({ conversationsRepository: w.conversations, userId: 'user-A', conversationId: X });
  assert.equal(w.state.owners.length, 1);
});

test('B cannot use A\'s conversation: no row is created, nothing is written, nothing is read', async () => {
  const w = world();
  await establish(w, 'user-A', X);
  await w.conversations.saveConversationMessages('user-A', X, message('private'));
  const before = JSON.stringify([w.state.conversations, w.state.owners]);
  await assert.rejects(() => w.conversations.ensureConversation('user-B', X), { code: 'CONVERSATION_NOT_FOUND', statusCode: 404 });
  await assert.rejects(() => w.conversations.saveConversationMessages('user-B', X, message('hijack')), { code: 'CONVERSATION_NOT_FOUND' });
  await assert.rejects(() => assertConversationAccess({ conversationsRepository: w.conversations, userId: 'user-B', conversationId: X }), { code: 'CONVERSATION_NOT_FOUND' });
  assert.deepEqual(await w.conversations.getConversationMessages('user-B', X), [], 'B reads only B\'s own rows');
  assert.equal(JSON.stringify([w.state.conversations, w.state.owners]), before);
});

test('B cannot claim A\'s conversation through sync; B\'s other conversations in the same call are saved', async () => {
  const w = world();
  await establish(w, 'user-A', X);
  await w.conversations.saveConversationMessages('user-A', X, message('private'));
  const rejected = [];
  const saved = await w.conversations.replaceUserConversations('user-B', [
    { conversation_id: X, title: 'mine now', messages: message('hijack') },
    { conversation_id: Y, title: 'B unregistered', messages: message('b') },
    { conversation_id: 'default', title: 'local', messages: message('local') }
  ], { rejected });
  assert.equal(saved, 1);
  assert.deepEqual(rejected, [X, Y]);
  assert.equal(w.state.conversations.some((c) => c.user_id === 'user-B' && c.conversation_id === X), false);
  assert.equal(await w.conversations.getConversationOwnerId(X), 'user-A');
  assert.equal(await w.conversations.getConversationOwnerId(Y), null, 'sync cannot establish ownership');
  assert.equal((await w.conversations.getConversationMessages('user-A', X))[0].content, 'private');
});

test('the conversations service reports how many conversations a sync skipped', async () => {
  const w = world();
  await establish(w, 'user-A', X);
  const service = createConversationsService({
    usersRepository: {}, conversationsRepository: w.conversations, errorsRepository: { logError: async () => {} }
  });
  const result = await service.syncConversations({ userId: 'user-B', items: [{ id: X, messages: [] }, { id: Y, messages: [] }] });
  assert.deepEqual(result, { success: true, savedCount: 0, rejectedCount: 2 });
});

test('simultaneous claims of one new UUID give exactly one owner, and the loser can neither write nor read', async (t) => {
  // Both claimants pass every read before either one writes: the barrier holds them at the same statement.
  let waiting = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const w = world({
    beforeQuery: async (sql) => {
      if (!sql.startsWith('INSERT INTO conversation_owners') || !sql.includes("'server_created'")) return;
      waiting += 1;
      if (waiting === 2) release();
      await gate;
    }
  });
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'danoa-own-'));
  t.after(() => fse.removeSync(storageRoot));
  const memory = createConversationMemoryService({ db: w.db, fileStore: fse, storageRoot, logger: { log() {}, warn() {}, error() {} } });

  w.conversations.ownership.generateId = () => X;
  // This test models the single atomic unique INSERT, not database transaction
  // scheduling. Real row locks and transaction isolation are an integration gate.
  w.db.getConnection = async () => ({ query: w.db.query, async beginTransaction() {}, async commit() {}, async rollback() {}, release() {} });
  const outcomes = await Promise.allSettled([
    w.conversations.createNewConversation('user-A'),
    w.conversations.createNewConversation('user-B')
  ]);
  assert.ok(waiting >= 2, 'both server allocations really were in flight together');
  assert.deepEqual(outcomes.map((o) => o.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(w.state.owners.filter((o) => o.conversation_id === X).length, 1, 'the unique key allowed one row');
  assert.equal(w.state.writes.ownerInserts.length, 1);
  const winner = ownerOf(w, X).owner_user_id;
  const loser = winner === 'user-A' ? 'user-B' : 'user-A';
  assert.equal(w.state.conversations.some((c) => c.user_id === loser), false, 'the loser created no conversation row');
  await assert.rejects(() => w.conversations.saveConversationMessages(loser, X, message('x')), { code: 'CONVERSATION_NOT_FOUND' });
  await assert.rejects(() => memory.readForConversation(X, { userId: loser }, { createIfMissing: true }), { code: 'CONVERSATION_NOT_FOUND' });
  await memory.readForConversation(X, { userId: winner }, { createIfMissing: true });
});

test('deleting the oldest conversation row does not transfer ownership', async () => {
  const w = world();
  await establish(w, 'user-A', X);
  // The residue of the old weakness: B has a row for the same id, made later.
  w.state.conversations.push({ id: w.state.nextId++, user_id: 'user-B', conversation_id: X, messages: '[]' });
  // A's (oldest) row disappears.
  w.state.conversations = w.state.conversations.filter((c) => c.user_id !== 'user-A');
  assert.equal(await w.conversations.getConversationOwnerId(X), 'user-A', 'the registry still says A');
  await assert.rejects(() => assertConversationAccess({ conversationsRepository: w.conversations, userId: 'user-B', conversationId: X }), { code: 'CONVERSATION_NOT_FOUND' });
  await assertConversationAccess({ conversationsRepository: w.conversations, userId: 'user-A', conversationId: X });
});

test('the memory document follows the registry only: a row in app_conversations gives no access', async (t) => {
  const w = world();
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'danoa-own-'));
  t.after(() => fse.removeSync(storageRoot));
  const memory = createConversationMemoryService({ db: w.db, fileStore: fse, storageRoot, logger: { log() {}, warn() {}, error() {} } });
  // A conversation that pre-dates the registry: a row, no registry record.
  w.state.conversations.push({ id: w.state.nextId++, user_id: 'user-A', conversation_id: X, messages: '[]' });
  await assert.rejects(() => memory.readForConversation(X, { userId: 'user-A' }, { createIfMissing: true }), { code: 'CONVERSATION_NOT_FOUND' }, 'no fallback to the oldest row');
  await establish(w, 'user-A', Y);
  await memory.readForConversation(Y, { userId: 'user-A' }, { createIfMissing: true });
  await assert.rejects(() => memory.readForConversation(Y, { userId: 'user-B' }), { code: 'CONVERSATION_NOT_FOUND' });
  // quarantined and tombstoned: nobody, owner included.
  w.state.owners.find((o) => o.conversation_id === Y).status = 'quarantined';
  await assert.rejects(() => memory.readForConversation(Y, { userId: 'user-A' }), { code: 'CONVERSATION_NOT_FOUND' });
  w.state.owners.find((o) => o.conversation_id === Y).status = 'tombstone';
  await assert.rejects(() => memory.readForConversation(Y, { userId: 'user-A' }), { code: 'CONVERSATION_NOT_FOUND' });
});

test('user-local ids ("default", client-made ids) stay per user: A and B each have their own, and no registry row exists', async () => {
  const w = world();
  for (const id of ['default', '1731234567890-1234', 'my chat']) {
    await w.conversations.ensureConversation('user-A', id);
    await w.conversations.ensureConversation('user-B', id);
    await w.conversations.saveConversationMessages('user-A', id, message('from A'));
    await w.conversations.saveConversationMessages('user-B', id, message('from B'));
    assert.equal((await w.conversations.getConversationMessages('user-A', id))[0].content, 'from A');
    assert.equal((await w.conversations.getConversationMessages('user-B', id))[0].content, 'from B');
  }
  assert.equal(w.state.owners.length, 0);
  assert.equal(await w.conversations.authorizeConversation({ conversationId: 'default', userId: 'user-B' }), 'owner');
});

test('ambiguous historical ownership is quarantined: denied to every user, and never decided by age', async () => {
  const w = world();
  // Before the registry: the same UUID held by two users (A's row is the oldest).
  w.state.conversations.push(
    { id: w.state.nextId++, user_id: 'user-A', conversation_id: X, messages: '[]' },
    { id: w.state.nextId++, user_id: 'user-B', conversation_id: X, messages: '[]' }
  );
  for (const user of ['user-A', 'user-B', 'user-C']) {
    await assert.rejects(() => w.conversations.ensureConversation(user, X), { code: 'CONVERSATION_NOT_FOUND' }, user);
  }
  assert.equal(ownerOf(w, X), undefined, 'ambiguous legacy evidence never establishes ownership');
  assert.equal(await w.conversations.getConversationOwnerId(X), null);
  assert.equal(w.state.owners.length, 0);
});

test('historical single-holder conversation stays denied even when the retired setting is on', async () => {
  const off = world({ legacyClaim: false });
  off.state.conversations.push({ id: off.state.nextId++, user_id: 'user-A', conversation_id: X, messages: '[]' });
  await assert.rejects(() => off.conversations.ensureConversation('user-A', X), { code: 'CONVERSATION_NOT_FOUND' });
  await assert.rejects(() => off.conversations.ensureConversation('user-B', X), { code: 'CONVERSATION_NOT_FOUND' });
  assert.equal(off.state.owners.length, 0, 'nothing is registered until an approved backfill');

  const on = world({ legacyClaim: true });
  on.state.conversations.push({ id: on.state.nextId++, user_id: 'user-A', conversation_id: X, messages: '[]' });
  await assert.rejects(() => on.conversations.ensureConversation('user-B', X), { code: 'CONVERSATION_NOT_FOUND' }, 'another user never claims somebody else\'s history');
  assert.equal(on.state.owners.length, 0);
  await assert.rejects(on.conversations.ensureConversation('user-A', X), { code: 'CONVERSATION_NOT_FOUND' });
  assert.equal(on.state.owners.length, 0);
  await assert.rejects(() => on.conversations.ensureConversation('user-B', X), { code: 'CONVERSATION_NOT_FOUND' });
});

test('the legacy-claim setting is read only when a historical conversation needs it, and a failing read denies', async () => {
  const w = world({ legacyClaim: true });
  await establish(w, 'user-A', X);
  await establish(w, 'user-A', X);
  assert.equal(w.settingsReads.length, 0, 'a new id and a known id never consult it');
  const broken = world();
  broken.state.conversations.push({ id: broken.state.nextId++, user_id: 'user-A', conversation_id: Y, messages: '[]' });
  broken.conversations.ownership.setLegacyClaimProvider(async () => { throw new Error('settings down'); });
  await assert.rejects(() => broken.conversations.ensureConversation('user-A', Y), { code: 'CONVERSATION_NOT_FOUND' });
  assert.equal(broken.state.owners.length, 0);
});

test('an existing owner is never replaced: later claims, sync and quarantine inserts all change nothing', async () => {
  const w = world();
  await establish(w, 'user-A', X);
  const before = JSON.stringify(w.state.owners);
  for (const user of ['user-B', 'user-C']) {
    await w.conversations.ownership.resolveMany({ conversationIds: [X], userId: user, claim: true });
  }
  w.state.conversations.push({ id: w.state.nextId++, user_id: 'user-B', conversation_id: X, messages: '[]' });
  await w.conversations.ownership.resolveMany({ conversationIds: [X, X.toUpperCase()], userId: 'user-B', claim: true });
  assert.equal(JSON.stringify(w.state.owners), before);
});

test('a UUID in capital letters is the same conversation', async () => {
  const w = world();
  await establish(w, 'user-A', X);
  await assert.rejects(() => w.conversations.ensureConversation('user-B', X.toUpperCase()), { code: 'CONVERSATION_NOT_FOUND' });
  assert.equal(w.state.owners.length, 1);
});

test('account deletion leaves tombstones: the deleted owner\'s UUIDs can never be claimed again', async (t) => {
  const w = world();
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'danoa-own-'));
  t.after(() => fse.removeSync(storageRoot));
  const memory = createConversationMemoryService({ db: w.db, fileStore: fse, storageRoot, logger: { log() {}, warn() {}, error() {} } });
  await establish(w, 'user-A', X);
  await memory.readForConversation(X, { userId: 'user-A' }, { createIfMissing: true });
  // B had a stray row for the same id (the residue of the old weakness).
  w.state.conversations.push({ id: w.state.nextId++, user_id: 'user-B', conversation_id: X, messages: '[]' });

  const result = await w.users.deleteUserAndConversations('user-A');
  assert.equal(result.deleted, true);
  assert.equal(w.state.users.some((u) => u.user_id === 'user-A'), false);
  assert.equal(ownerOf(w, X).status, 'tombstone', 'the ownership row survived the cascade');
  assert.equal(ownerOf(w, X).owner_user_id, 'user-A');

  for (const user of ['user-B', 'user-C']) {
    await assert.rejects(() => w.conversations.ensureConversation(user, X), { code: 'CONVERSATION_NOT_FOUND' }, user);
    await assert.rejects(() => memory.readForConversation(X, { userId: user }), { code: 'CONVERSATION_NOT_FOUND' }, user);
  }
  assert.equal(ownerOf(w, X).status, 'tombstone');
});

test('account deletion is one transaction: a failure part-way leaves everything as it was', async () => {
  let failDelete = false;
  const w = world({ beforeQuery: async (sql) => { if (failDelete && sql.startsWith('DELETE FROM app_users')) throw new Error('simulated failure'); } });
  await establish(w, 'user-A', X);
  failDelete = true;
  await assert.rejects(() => w.users.deleteUserAndConversations('user-A'), /simulated failure/);
  assert.equal(ownerOf(w, X).status, 'active', 'the tombstone was rolled back with the rest');
  assert.equal(w.state.users.some((u) => u.user_id === 'user-A'), true);
});

test('no N+1: syncing many new conversations costs a fixed number of statements', async () => {
  const w = world();
  const items = Array.from({ length: 60 }, (_, index) => ({
    conversation_id: `${String(index).padStart(8, '0')}-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`,
    messages: message(`m${index}`)
  }));
  w.log.length = 0;
  const saved = await w.conversations.replaceUserConversations('user-A', items);
  assert.equal(saved, 0);
  const ownerStatements = w.log.filter((sql) => /conversation_owners|FROM app_conversations WHERE conversation_id IN/.test(sql));
  assert.ok(ownerStatements.length <= 4, `ownership statements: ${ownerStatements.length}`);
  assert.equal(w.state.owners.length, 0);
  assert.equal(w.log.filter((sql) => sql.startsWith('INSERT INTO conversation_owners')).length, 0, 'sync never inserts owners');
});

test('every write path of the repository is guarded (ensure, save, sync), and reading stays per user', async () => {
  const w = world();
  await establish(w, 'user-A', X);
  const calls = [
    () => w.conversations.ensureConversation('user-B', X),
    () => w.conversations.saveConversationMessages('user-B', X, message('x'))
  ];
  for (const call of calls) await assert.rejects(call, { code: 'CONVERSATION_NOT_FOUND' });
  const rejected = [];
  assert.equal(await w.conversations.replaceUserConversations('user-B', [{ conversation_id: X, messages: [] }], { rejected }), 0);
  assert.deepEqual(rejected, [X]);
});

test('contract: the repository the application wires has the methods the access check needs', () => {
  const w = world();
  assert.equal(typeof w.conversations.authorizeConversation, 'function');
  assert.equal(typeof w.conversations.getConversationOwnerId, 'function');
  assert.ok(w.conversations.ownership instanceof ConversationOwnershipRepository);
});

test('the SQL sent for ownership uses the unique key and never replaces a row', () => {
  const w = world();
  return establish(w, 'user-A', X).then(() => {
    const insert = w.log.find((sql) => sql.startsWith('INSERT INTO conversation_owners'));
    assert.doesNotMatch(insert, /ON DUPLICATE KEY UPDATE|REPLACE/i);
    assert.doesNotMatch(insert, /owner_user_id = VALUES|status = VALUES|REPLACE/i);
    assert.equal(w.log.some((sql) => /^REPLACE/i.test(sql)), false);
  });
});
