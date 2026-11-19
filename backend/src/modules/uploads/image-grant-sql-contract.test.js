'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createFakeDb } = require('../../testing/fake-db');
const { ImageOwnershipRepository } = require('../../repositories/ImageOwnershipRepository');
const { createImageAuthorizationService } = require('./image-authorization.service');

// The recipient predicate of the image-grant SQL, tested three independent ways:
//   1. STRUCTURE: the text of every statement that must name the recipient really does (this fails if a
//      predicate is deleted, whatever the fake database does).
//   2. REPOSITORY, TWO RECIPIENTS: the repository's result for one recipient never contains another
//      recipient's grant. The fake database takes its join condition FROM THE SQL TEXT, so it adds nothing
//      the SQL does not say.
//   3. AUTHORIZATION, DEFENSE IN DEPTH: even if a result carried another recipient's grant, it is not used.
// None of this proves the predicate on a real engine: that is the two-recipient case in
// docs/ownership-integration-testing.md (NOT VERIFIED ON REAL DATABASE).

const IMAGE = '99999999-9999-4999-8999-999999999999';
const squash = (sql) => String(sql).replace(/\s+/g, ' ').trim();

function world() {
  const db = createFakeDb();
  db.state.images.push({ image_id: IMAGE, owner_user_id: 'owner', storage_key: `${IMAGE}.png`, mime_type: 'image/png', size_bytes: 5, status: 'active' });
  const statements = [];
  const original = db.query;
  db.query = (sql, params) => { statements.push({ sql: squash(sql), params }); return original(sql, params); };
  const repo = new ImageOwnershipRepository(db);
  return { db, repo, statements, auth: createImageAuthorizationService({ imageRepository: repo }) };
}
const sqlOf = (w, pattern) => w.statements.filter((s) => pattern.test(s.sql));

test('STRUCTURE: the grant lookup joins ONLY the requesting recipient, with the parameters in that order', async () => {
  const w = world();
  await w.repo.getImagesWithGrantFor([IMAGE], 'recipient-B');
  const [statement] = sqlOf(w, /LEFT JOIN image_access_grants/);
  assert.match(statement.sql, /LEFT JOIN image_access_grants g ON g\.image_id = i\.image_id AND g\.grantee_user_id = \?/);
  assert.match(statement.sql, /WHERE i\.image_id IN \(\?\)/);
  assert.deepEqual(statement.params, ['recipient-B', [IMAGE]], 'the recipient is the FIRST placeholder, the ids the second');
  assert.match(statement.sql, /g\.grantee_user_id/, 'the recipient column is selected so a foreign row can be recognised');
});

test('STRUCTURE: every grant read or change is scoped to image AND recipient, and never reads a revoked grant as live', async () => {
  const w = world();
  await w.repo.upsertGrant({ imageId: IMAGE, granteeUserId: 'B', grantedByUserId: 'owner', canView: true, canUseInChat: false });
  await w.repo.getGrant(IMAGE, 'B');
  await w.repo.updateGrant({ imageId: IMAGE, granteeUserId: 'B', canView: false, canUseInChat: true });
  await w.repo.revokeGrant({ imageId: IMAGE, granteeUserId: 'B' });
  const read = sqlOf(w, /^SELECT .* FROM image_access_grants WHERE image_id = \?/)[0];
  assert.match(read.sql, /WHERE image_id = \? AND grantee_user_id = \? LIMIT 1/);
  const update = sqlOf(w, /^UPDATE image_access_grants SET can_view = COALESCE/)[0];
  assert.match(update.sql, /WHERE image_id = \? AND grantee_user_id = \? AND revoked_at IS NULL/);
  const revoke = sqlOf(w, /^UPDATE image_access_grants SET revoked_at = \?/)[0];
  assert.match(revoke.sql, /WHERE image_id = \? AND grantee_user_id = \? AND revoked_at IS NULL/);
  const upsert = sqlOf(w, /^INSERT INTO image_access_grants/)[0];
  assert.match(upsert.sql, /ON DUPLICATE KEY UPDATE/);
});

test('TWO RECIPIENTS (repository): B\'s grant is returned to B and only to B; C and the owner get no grant row', async () => {
  const w = world();
  await w.repo.upsertGrant({ imageId: IMAGE, granteeUserId: 'B', grantedByUserId: 'owner', canView: true, canUseInChat: true });
  const forB = await w.repo.getImagesWithGrantFor([IMAGE], 'B');
  const forC = await w.repo.getImagesWithGrantFor([IMAGE], 'C');
  const forOwner = await w.repo.getImagesWithGrantFor([IMAGE], 'owner');
  assert.equal(forB.length, 1);
  assert.equal(forB[0].grantee_user_id, 'B');
  assert.notEqual(forB[0].grant_id, null);
  for (const [name, rows] of [['C', forC], ['owner', forOwner]]) {
    assert.equal(rows.length, 1, `${name}: one row for the image`);
    assert.equal(rows[0].grant_id, null, `${name} must not receive B's grant through the join`);
    assert.equal(rows[0].can_view, null);
    assert.equal(rows[0].can_use_in_chat, null);
  }
});

test('TWO RECIPIENTS (repository): two active grants on one image stay separate for each recipient', async () => {
  const w = world();
  await w.repo.upsertGrant({ imageId: IMAGE, granteeUserId: 'B', grantedByUserId: 'owner', canView: true, canUseInChat: false });
  await w.repo.upsertGrant({ imageId: IMAGE, granteeUserId: 'C', grantedByUserId: 'owner', canView: false, canUseInChat: true });
  const [b] = await w.repo.getImagesWithGrantFor([IMAGE], 'B');
  const [c] = await w.repo.getImagesWithGrantFor([IMAGE], 'C');
  assert.deepEqual([b.grantee_user_id, Number(b.can_view), Number(b.can_use_in_chat)], ['B', 1, 0]);
  assert.deepEqual([c.grantee_user_id, Number(c.can_view), Number(c.can_use_in_chat)], ['C', 0, 1]);
});

test('TWO RECIPIENTS (authorization): view-only B, chat-only C, nobody D: each gets exactly their own permission', async () => {
  const w = world();
  await w.repo.upsertGrant({ imageId: IMAGE, granteeUserId: 'B', grantedByUserId: 'owner', canView: true, canUseInChat: false });
  await w.repo.upsertGrant({ imageId: IMAGE, granteeUserId: 'C', grantedByUserId: 'owner', canView: false, canUseInChat: true });
  const can = async (user, action) => (await w.auth.authorizeImageAccess(IMAGE, user, action)).allowed;
  assert.deepEqual([await can('B', 'view'), await can('B', 'use_in_chat')], [true, false]);
  assert.deepEqual([await can('C', 'view'), await can('C', 'use_in_chat')], [false, true]);
  assert.deepEqual([await can('D', 'view'), await can('D', 'use_in_chat')], [false, false]);
  assert.deepEqual([await can('owner', 'view'), await can('owner', 'use_in_chat')], [true, true]);
  await w.repo.revokeGrant({ imageId: IMAGE, granteeUserId: 'B' });
  assert.equal(await can('B', 'view'), false);
  assert.equal(await can('C', 'use_in_chat'), true, 'revoking B does not touch C');
});

test('DEFENSE IN DEPTH: a result that carries ANOTHER recipient\'s grant is never used for this user', async () => {
  const foreign = { image_id: IMAGE, owner_user_id: 'owner', storage_key: 'k', mime_type: 'image/png', size_bytes: 5, status: 'active', grant_id: 7, grantee_user_id: 'B', can_view: 1, can_use_in_chat: 1, revoked_at: null };
  const auth = createImageAuthorizationService({ imageRepository: { getImagesWithGrantFor: async () => [foreign] } });
  assert.equal((await auth.authorizeImageAccess(IMAGE, 'C', 'view')).allowed, false, 'C is not B');
  assert.equal((await auth.authorizeImageAccess(IMAGE, 'B', 'view')).allowed, true);
  // several rows for one image (a join that lost its predicate): only the user's own row counts, in any order
  const rows = [{ ...foreign, grant_id: 8, grantee_user_id: 'C', can_view: 0, can_use_in_chat: 1 }, foreign];
  for (const order of [rows, [...rows].reverse()]) {
    const multi = createImageAuthorizationService({ imageRepository: { getImagesWithGrantFor: async () => order } });
    assert.equal((await multi.authorizeImageAccess(IMAGE, 'C', 'view')).allowed, false);
    assert.equal((await multi.authorizeImageAccess(IMAGE, 'C', 'use_in_chat')).allowed, true);
    assert.equal((await multi.authorizeImageAccess(IMAGE, 'D', 'view')).allowed, false);
  }
});
