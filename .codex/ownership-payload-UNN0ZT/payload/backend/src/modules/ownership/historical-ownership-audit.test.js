'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runHistoricalOwnershipAudit, createReadOnlyQuery } = require('./historical-ownership-audit');

// Read-only audit over a tiny in-memory table set. No database, no files, no network.

const C1 = '11111111-1111-4111-8111-111111111111'; // one holder
const C2 = '22222222-2222-4222-8222-222222222222'; // two holders
const C3 = '33333333-3333-4333-8333-333333333333'; // already registered
const IMG = {
  clean: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  contaminated: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  shared: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  none: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  missing: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
};
const msg = (role, id) => JSON.stringify([{ role, images: [{ url: `/api/uploads/images/${id}` }] }]);

function makeDb() {
  const rows = [
    { id: 1, user_id: 'u1', conversation_id: C1, messages: msg('user', IMG.clean) },
    { id: 2, user_id: 'u1', conversation_id: C2, messages: msg('user', IMG.contaminated) },
    { id: 3, user_id: 'u2', conversation_id: C2, messages: msg('assistant', IMG.shared) },
    { id: 4, user_id: 'u1', conversation_id: C3, messages: msg('user', IMG.shared) },
    { id: 5, user_id: 'u1', conversation_id: 'default', messages: JSON.stringify([]) },
    { id: 6, user_id: 'u3', conversation_id: C1.replace(/1/g, '9'), messages: msg('user', IMG.missing) },
    { id: 7, user_id: 'u1', conversation_id: C1, messages: 'not json' }
  ];
  const statements = [];
  return {
    statements,
    async query(sql, params = []) {
      statements.push(String(sql));
      if (/FROM app_conversations WHERE conversation_id > \?/.test(sql)) {
        const after = params[0];
        const groups = new Map();
        for (const r of rows) {
          if (String(r.conversation_id) <= after) continue;
          const g = groups.get(r.conversation_id) || { conversation_id: r.conversation_id, users: new Set() };
          g.users.add(r.user_id);
          groups.set(r.conversation_id, g);
        }
        const list = [...groups.values()].sort((a, b) => (a.conversation_id < b.conversation_id ? -1 : 1)).slice(0, params[1])
          .map((g) => ({ conversation_id: g.conversation_id, holders: g.users.size, only_user: [...g.users].sort()[0] }));
        return [list];
      }
      if (/FROM conversation_owners/.test(sql)) {
        const ids = params[0];
        return [ids.filter((id) => id === C3).map((id) => ({ conversation_id: id, status: 'active' }))];
      }
      if (/FROM app_conversations WHERE id > \?/.test(sql)) {
        return [rows.filter((r) => r.id > params[0]).slice(0, params[1])];
      }
      throw new Error(`unexpected statement: ${sql}`);
    }
  };
}

const fsApi = (names) => ({ readdir: async () => names });

test('the audit sends SELECT statements only and refuses anything else', async () => {
  const db = makeDb();
  const select = createReadOnlyQuery({ query: async () => [[]] });
  for (const sql of ['DELETE FROM app_conversations', 'UPDATE app_users SET x=1', 'INSERT INTO conversation_owners VALUES (1)', 'DROP TABLE t', '  -- x\nSELECT 1', 'SET @a=1']) {
    await assert.rejects(() => select(sql), /only runs SELECT/);
  }
  await runHistoricalOwnershipAudit({ db, uploadsDir: '/u', fsApi: fsApi([]) });
  assert.ok(db.statements.length > 0);
  assert.ok(db.statements.every((s) => /^\s*SELECT\b/i.test(s)));
});

test('conversations are sorted into registered, single-holder, ambiguous and user-local', async () => {
  const { report } = await runHistoricalOwnershipAudit({ db: makeDb(), batchSize: 10 });
  assert.equal(report.readOnly, true);
  assert.equal(report.conversations.localIdConversations, 1);
  assert.equal(report.conversations.globalIds, 4);
  assert.equal(report.conversations.registered.active, 1);
  assert.equal(report.conversations.unregisteredAmbiguous, 1);
  assert.equal(report.conversations.unregisteredSingleHolder, 2);
});

test('images are matched with chat references: reliable, contaminated, several candidates, none, missing', async () => {
  const names = [IMG.clean, IMG.contaminated, IMG.shared, IMG.none].map((id) => `${id}.png`).concat(['readme.txt', '../x.png']);
  const { report } = await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: fsApi(names), batchSize: 10 });
  assert.equal(report.images.filesOnDisk, 4);
  assert.deepEqual(report.images.oneCandidateOwner, { reliable: 1, contaminated: 0 + 1 });
  assert.equal(report.images.multipleCandidateOwners, 1);
  assert.equal(report.images.filesWithNoReference, 1);
  assert.equal(report.images.referencedButMissingFromDisk, 1);
});

test('the report holds masked examples only; real ids appear only when explicitly requested', async () => {
  const names = [IMG.shared, IMG.none, IMG.clean].map((id) => `${id}.png`);
  const plain = await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: fsApi(names) });
  const text = JSON.stringify(plain);
  for (const secret of [C1, C2, IMG.none, IMG.shared, 'u1', 'u2']) assert.equal(text.includes(secret), false, `leaked ${secret}`);
  assert.equal(plain.candidates, undefined);
  const withIds = await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: fsApi(names), includeIds: true });
  assert.ok(withIds.candidates.multipleOwners.some((c) => c.imageId === IMG.shared));
  assert.equal(JSON.stringify(withIds.report).includes(IMG.shared), false, 'the report itself stays masked');
});

test('an unreadable uploads directory is reported, not fatal; no directory means no image section work', async () => {
  const broken = await runHistoricalOwnershipAudit({ db: makeDb(), uploadsDir: '/u', fsApi: { readdir: async () => { throw new Error('nope'); } } });
  assert.equal(broken.report.images.unreadableDirectory, true);
  const none = await runHistoricalOwnershipAudit({ db: makeDb() });
  assert.equal(none.report.images.filesOnDisk, 0);
});

test('paging covers every row with a small batch size', async () => {
  const small = await runHistoricalOwnershipAudit({ db: makeDb(), batchSize: 10, uploadsDir: '/u', fsApi: fsApi([`${IMG.clean}.png`]) });
  const big = await runHistoricalOwnershipAudit({ db: makeDb(), batchSize: 5000, uploadsDir: '/u', fsApi: fsApi([`${IMG.clean}.png`]) });
  assert.deepEqual(small.report, big.report);
});
