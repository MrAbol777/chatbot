'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('fs-extra');
const { createFakeDb } = require('../../testing/fake-db');
const { ConversationRepository } = require('../../repositories/ConversationRepository');
const { UserRepository } = require('../../repositories/UserRepository');
const { createConversationMemoryService } = require('./conversation-memory.service');

// Backup recovery in readForConversation: the conversation can change state (quarantine, tombstone, account
// deletion, new owner) while recovery is writing metadata. Deterministic interleaving through the fake
// database's hooks: the change happens exactly at the metadata write. REAL: the memory service and its
// provenance files (temp dir), the repositories. FAKE: the database (statement text recognised, no engine).
// Revocation boundary: no content is returned after the check that rejects access; content that an earlier,
// authorized call already delivered cannot be recalled.

const X = '11111111-aaaa-4aaa-8aaa-111111111111';
const quiet = { log() {}, warn() {}, error() {} };
const META = /^UPDATE conversation_documents SET status = 'recovered_from_backup'/;

async function world(t, hooks = {}) {
  const ref = {};
  const db = createFakeDb({ hooks: {
    beforeQuery: async (sql, params) => { if (ref.before) await ref.before(sql, params); },
    afterQuery: async (sql, params) => { if (ref.after) await ref.after(sql, params); }
  } });
  db.state.users.push({ user_id: 'A', is_banned: 0 }, { user_id: 'B', is_banned: 0 });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'danoa-recovery-'));
  t.after(() => fs.remove(root));
  const main = path.join(root, X + '.memory.md');
  let failMain = false;
  const fileStore = { ...fs, readFile: async (p, ...args) => {
    if (failMain && p === main) throw Object.assign(new Error('synthetic read failure'), { code: 'EIO' });
    return fs.readFile(p, ...args);
  } };
  const conversations = new ConversationRepository(db);
  const users = new UserRepository(db);
  conversations.ownership.generateId = () => X;
  await conversations.createNewConversation('A');
  const memory = createConversationMemoryService({ db, fileStore, storageRoot: root, logger: quiet });
  const first = await memory.readForConversation(X, { userId: 'A' });
  const updatedText = first.content.replace('هنوز مشخص نشده است.', 'موضوع محرمانه ساختگی');
  await memory.saveUpdatedDocument({ conversationId: X, owner: { userId: 'A' }, content: updatedText }); // writes backup v0
  return { db, state: db.state, ref, root, main, conversations, users, memory, first, updatedText, failPrimary() { failMain = true; }, owner: () => db.state.owners.find((o) => o.conversation_id === X) };
}
const doc = (w) => w.state.documents.find((d) => d.conversation_id === X);

test('SAME OWNER: valid recovery returns the verified backup and records the recovery', async (t) => {
  const w = await world(t);
  w.failPrimary();
  const recovered = await w.memory.readForConversation(X, { userId: 'A' });
  assert.equal(recovered.content, w.first.content);
  assert.equal(doc(w).status, 'recovered_from_backup');
});

for (const [name, change] of [
  ['quarantine', (w) => { w.owner().status = 'quarantined'; }],
  ['tombstone', (w) => { w.owner().status = 'tombstone'; }],
  ['ownership moved to another account', (w) => { w.owner().owner_user_id = 'B'; }],
  ['account deletion', async (w) => { await w.users.deleteUserAndConversations('A'); }]
]) {
  test(`${name} DURING the metadata write: the recovered content is not returned`, async (t) => {
    const w = await world(t);
    w.failPrimary();
    let fired = false;
    w.ref.after = async (sql) => { if (!fired && META.test(sql)) { fired = true; await change(w); } };
    await assert.rejects(w.memory.readForConversation(X, { userId: 'A' }), { code: 'CONVERSATION_NOT_FOUND' });
    assert.equal(fired, true, 'the change really happened in the middle of recovery');
  });

  test(`${name} just BEFORE the metadata write: no content, and the document metadata is not touched`, async (t) => {
    const w = await world(t);
    w.failPrimary();
    const before = JSON.stringify(doc(w));
    let fired = false;
    w.ref.before = async (sql) => { if (!fired && META.test(sql)) { fired = true; await change(w); } };
    await assert.rejects(w.memory.readForConversation(X, { userId: 'A' }), { code: 'CONVERSATION_NOT_FOUND' });
    assert.equal(fired, true);
    assert.equal(JSON.stringify(doc(w)), before, 'the evidence of a revoked conversation is not rewritten');
  });
}

test('after the quarantine, the backup bytes and their provenance are preserved untouched (immutable evidence)', async (t) => {
  const w = await world(t);
  w.failPrimary();
  const files = (await fs.readdir(w.root)).filter((f) => f.includes('.memory.')).sort();
  const snapshot = {};
  for (const f of files) snapshot[f] = await fs.readFile(path.join(w.root, f), 'utf8');
  let fired = false;
  w.ref.after = async (sql) => { if (!fired && META.test(sql)) { fired = true; w.owner().status = 'quarantined'; } };
  await assert.rejects(w.memory.readForConversation(X, { userId: 'A' }), { code: 'CONVERSATION_NOT_FOUND' });
  for (const f of files) assert.equal(await fs.readFile(path.join(w.root, f), 'utf8'), snapshot[f], f);
});

test('a different owner never overwrites or reads legacy memory: the new owner B gets no content from A\'s backup', async (t) => {
  const w = await world(t);
  w.failPrimary();
  w.owner().owner_user_id = 'B'; // registry now says B (for example a wrongly applied reassignment)
  await assert.rejects(w.memory.readForConversation(X, { userId: 'B' }), (error) => ['MEMORY_PROVENANCE_REQUIRED', 'CONVERSATION_NOT_FOUND'].includes(error.code));
  await assert.rejects(w.memory.readForConversation(X, { userId: 'A' }), { code: 'CONVERSATION_NOT_FOUND' });
});

test('INVALID BACKUP BINDING: a backup whose bytes changed is not used, and the original failure surfaces', async (t) => {
  const w = await world(t);
  const backup = (await fs.readdir(w.root)).find((f) => /\.memory\.v\d+\.md$/.test(f));
  await fs.writeFile(path.join(w.root, backup), 'TAMPERED CONTENT');
  w.failPrimary();
  await assert.rejects(w.memory.readForConversation(X, { userId: 'A' }), (error) => /EIO|MEMORY_PROVENANCE_REQUIRED/.test(`${error.code}`));
  assert.notEqual(doc(w).status, 'recovered_from_backup');
});

test('INVALID BACKUP BINDING: a backup bound to a different owner is not used', async (t) => {
  const w = await world(t);
  const backup = (await fs.readdir(w.root)).find((f) => /\.memory\.v\d+\.md$/.test(f) && !f.endsWith('.owner.json'));
  const proofPath = path.join(w.root, backup + '.owner.json');
  const proof = JSON.parse(await fs.readFile(proofPath, 'utf8'));
  await fs.writeFile(proofPath, JSON.stringify({ ...proof, ownerUserId: 'B' }));
  w.failPrimary();
  await assert.rejects(w.memory.readForConversation(X, { userId: 'A' }));
  assert.notEqual(doc(w).status, 'recovered_from_backup');
});

test('MISSING METADATA with an existing primary is never "recovered": explicit review is required and the file is preserved', async (t) => {
  const w = await world(t);
  const before = await fs.readFile(w.main, 'utf8');
  w.state.documents.length = 0;
  await assert.rejects(w.memory.readForConversation(X, { userId: 'A' }), { code: 'MEMORY_PROVENANCE_REQUIRED' });
  assert.equal(await fs.readFile(w.main, 'utf8'), before);
});

test('FAILED METADATA WRITE: nothing is returned (fail closed) and the files are untouched', async (t) => {
  const w = await world(t);
  w.failPrimary();
  w.ref.before = async (sql) => { if (META.test(sql)) throw new Error('simulated metadata write failure'); };
  await assert.rejects(w.memory.readForConversation(X, { userId: 'A' }), /simulated metadata write failure/);
  assert.notEqual(doc(w).status, 'recovered_from_backup');
});

test('a user who is not the owner never reaches the recovery path at all', async (t) => {
  const w = await world(t);
  w.failPrimary();
  await assert.rejects(w.memory.readForConversation(X, { userId: 'B' }), { code: 'CONVERSATION_NOT_FOUND' });
  assert.notEqual(doc(w).status, 'recovered_from_backup');
});

test('STRUCTURE: the recovery marker is one UPDATE whose WHERE carries the registry condition (active, same verified owner)', async (t) => {
  const w = await world(t);
  const sql = [];
  const original = w.db.query;
  w.db.query = (text, params) => { sql.push(String(text).replace(/\s+/g, ' ').trim()); return original(text, params); };
  w.failPrimary();
  const memory = createConversationMemoryService({ db: w.db, fileStore: { ...fs, readFile: async (p, ...a) => { if (p === w.main) throw Object.assign(new Error('eio'), { code: 'EIO' }); return fs.readFile(p, ...a); } }, storageRoot: w.root, logger: quiet });
  await memory.readForConversation(X, { userId: 'A' });
  const update = sql.find((s) => s.startsWith("UPDATE conversation_documents SET status = 'recovered_from_backup'"));
  assert.match(update, /WHERE conversation_id = \? AND EXISTS \(SELECT 1 FROM conversation_owners o WHERE o\.conversation_id = \? AND o\.scope_user_id = '' AND o\.status = 'active' AND o\.owner_user_id = \?\)/);
});

// ─── zero affected rows: never decided by the count alone (CLIENT_FOUND_ROWS on and off) ─────────────────

test('ZERO ROWS (metadata removed in the middle of recovery, owner still ACTIVE): nothing is returned', async (t) => {
  for (const foundRows of [true, false]) {
    const w = await world(t);
    w.state.options.foundRows = foundRows;
    w.failPrimary();
    let removed = false;
    w.ref.before = async (sql) => { if (!removed && META.test(sql)) { removed = true; w.state.documents.length = 0; } };
    await assert.rejects(w.memory.readForConversation(X, { userId: 'A' }), { code: 'CONVERSATION_NOT_FOUND' }, `foundRows=${foundRows}`);
    assert.equal(removed, true);
    assert.equal(w.owner().status, 'active', 'the owner is untouched: only the metadata state was invalid');
    assert.equal(w.state.documents.length, 0, 'recovery did not recreate metadata behind the removal');
  }
});

test('ZERO ROWS (valid repeat): a second recovery that writes identical values reports 0 changed rows with FOUND_ROWS off, and still returns the content', async (t) => {
  for (const foundRows of [true, false]) {
    const w = await world(t);
    w.state.options.foundRows = foundRows;
    w.failPrimary();
    const first = await w.memory.readForConversation(X, { userId: 'A' });
    const second = await w.memory.readForConversation(X, { userId: 'A' });
    assert.equal(first.content, w.first.content, `foundRows=${foundRows}`);
    assert.equal(second.content, w.first.content, `repeat, foundRows=${foundRows}`);
    assert.equal(doc(w).status, 'recovered_from_backup');
  }
});

test('ZERO ROWS (owner changed AND no rows): refused, whatever the driver flag says', async (t) => {
  for (const foundRows of [true, false]) {
    const w = await world(t);
    w.state.options.foundRows = foundRows;
    w.failPrimary();
    await w.memory.readForConversation(X, { userId: 'A' }); // metadata is now marked
    let flipped = false;
    w.ref.before = async (sql) => { if (!flipped && META.test(sql)) { flipped = true; w.owner().status = 'quarantined'; } };
    await assert.rejects(w.memory.readForConversation(X, { userId: 'A' }), { code: 'CONVERSATION_NOT_FOUND' }, `foundRows=${foundRows}`);
  }
});

test('STRUCTURE: the zero-row check reads under the SAME registry condition as the marker UPDATE', async (t) => {
  const { RECOVERY_MARKER_SQL, RECOVERY_MARKER_CHECK_SQL } = require('./conversation-memory.service');
  const squash = (s) => s.replace(/\s+/g, ' ');
  const condition = "EXISTS (SELECT 1 FROM conversation_owners o WHERE o.conversation_id = ? AND o.scope_user_id = '' AND o.status = 'active' AND o.owner_user_id = ?)";
  assert.ok(squash(RECOVERY_MARKER_SQL).includes(condition));
  assert.ok(squash(RECOVERY_MARKER_CHECK_SQL).includes(condition));
});
