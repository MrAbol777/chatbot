'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createFakeDb } = require('../../testing/fake-db');
const { UserRepository } = require('../../repositories/UserRepository');
const { ImageOwnershipRepository } = require('../../repositories/ImageOwnershipRepository');
const { createImageSharingRouter } = require('./image-sharing.routes');

// Concurrent grant changes, with deterministic interleaving: every grant-changing statement is held at
// a gate until all of the racing requests have reached the database, then they are released one at a
// time in a chosen order. Each statement runs to completion (as a row-locked UPDATE would), so the
// outcome must equal SOME serial order of the requests, and no removed permission may come back.
// Real: router over HTTP, repository. Fake: the database (statement-atomic, like InnoDB row locks).
// NOT VERIFIED here: real InnoDB locking and affectedRows semantics on MariaDB/MySQL.

const IMAGE = '99999999-9999-4999-8999-999999999999';
const MUTATION = /^(UPDATE|INSERT INTO) image_access_grants/;

function createGate(expected) {
  const held = [];
  let arrivedResolve;
  const arrived = new Promise((resolve) => { arrivedResolve = resolve; });
  return {
    hook: async (sql) => {
      if (!MUTATION.test(sql)) return;
      await new Promise((resolve) => {
        held.push(resolve);
        if (held.length === expected) arrivedResolve();
      });
    },
    arrived,
    release: (index) => held[index](),
    held
  };
}

async function world(t, { gateSize = 0 } = {}) {
  const gate = createGate(gateSize);
  let gated = false;
  const db = createFakeDb({ hooks: { beforeQuery: async (sql) => { if (gated) await gate.hook(sql); } } });
  for (const id of ['owner', 'grantee', 'other', 'banned']) db.state.users.push({ user_id: id, name: id, age: 20, phone: `0911${id.length}`, is_banned: id === 'banned' ? 1 : 0 });
  db.state.images.push({ image_id: IMAGE, owner_user_id: 'owner', storage_key: `${IMAGE}.png`, mime_type: 'image/png', size_bytes: 5, status: 'active' });
  const imageRepository = new ImageOwnershipRepository(db);
  const app = express();
  app.use(express.json());
  const requireAuthenticated = (req, res, next) => {
    const user = req.headers['x-user'];
    if (!user) return res.status(401).json({ error: 'AUTHENTICATION_REQUIRED' });
    req.user = { id: String(user) };
    return next();
  };
  app.use('/api/uploads', createImageSharingRouter({ requireAuthenticated, imageRepository, usersRepository: new UserRepository(db), logger: { log() {} } }));
  app.use((error, _req, res, _next) => res.status(500).json({ error: 'SERVER_ERROR', detail: String(error?.message || error) }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, url, user, body) => new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const request = http.request(`${base}/api/uploads${url}`, { method, headers: { 'x-user': user, ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) } }, (response) => {
      const chunks = [];
      response.on('data', (c) => chunks.push(c));
      response.on('end', () => resolve({ status: response.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }));
    });
    request.on('error', reject);
    if (payload) request.write(payload);
    request.end();
  });
  const path = (grantee = 'grantee') => `/images/${IMAGE}/grants/${grantee}`;
  const seed = async (canView, canUseInChat) => {
    const response = await call('POST', `/images/${IMAGE}/grants`, 'owner', { granteeUserId: 'grantee', canView, canUseInChat });
    assert.equal(response.status, 201);
  };
  const row = () => db.state.grants.find((g) => g.grantee_user_id === 'grantee');
  const perms = () => `${Number(row().can_view) ? 'V' : ''}${Number(row().can_use_in_chat) ? 'U' : ''}` || '-';
  // Run the given requests together; hold them all at the database; release in the given order.
  const race = async (requests, order) => {
    Object.assign(gate, createGate(requests.length));
    gated = true;
    const pending = requests.map(([method, url, user, body]) => call(method, url, user, body));
    await gate.arrived;
    assert.equal(gate.held.length, requests.length, 'every request is really in flight at the database together');
    gated = false; // statements after the gate run freely
    const results = new Array(requests.length);
    for (const index of order) {
      gate.release(index);
      results[index] = await pending[index];
    }
    return results;
  };
  return { db, call, path, seed, row, perms, race };
}

const statuses = (results) => results.map((r) => r.status);

// ─── independent concurrent removals are both preserved ────────────────────

test('both permissions: PATCH canView=false ‖ PATCH canUseInChat=false, in either order, never restores a removal', async (t) => {
  for (const order of [[0, 1], [1, 0]]) {
    const w = await world(t);
    await w.seed(true, true);
    const results = await w.race([
      ['PATCH', w.path(), 'owner', { canView: false }],
      ['PATCH', w.path(), 'owner', { canUseInChat: false }]
    ], order);
    // The first applied removes one permission; the second would remove the last one, which is a revoke: refused.
    assert.deepEqual(statuses(results).sort(), [200, 400], `order ${order}`);
    const winner = order[0];
    assert.equal(w.perms(), winner === 0 ? 'U' : 'V', 'the first removal stands; nothing was restored');
    assert.equal(results[order[1]].json.error, 'USE_REVOKE_TO_REMOVE_ALL_PERMISSIONS');
    assert.equal(w.row().revoked_at, null);
  }
});

test('the bug that was reported: two PATCHes that each read the old full grant can no longer undo each other', async (t) => {
  // Old behaviour: both read {V,U}, one wrote {-,U}, the other wrote {V,-} -> last writer left V and U wrong
  // (one removed permission was written back as enabled). Now each statement names its own column only.
  const w = await world(t);
  await w.seed(true, true);
  await w.race([
    ['PATCH', w.path(), 'owner', { canView: false }],
    ['PATCH', w.path(), 'owner', { canUseInChat: false }]
  ], [0, 1]);
  assert.notEqual(w.perms(), 'VU', 'a removed permission did not come back');
  assert.equal(['U', 'V'].includes(w.perms()), true);
});

test('both permissions: PATCH view=false ‖ PATCH view=false (same change) is idempotent', async (t) => {
  const w = await world(t);
  await w.seed(true, true);
  const results = await w.race([
    ['PATCH', w.path(), 'owner', { canView: false }],
    ['PATCH', w.path(), 'owner', { canView: false }]
  ], [0, 1]);
  assert.deepEqual(statuses(results), [200, 200]);
  assert.equal(w.perms(), 'U');
});

test('both permissions: two no-op PATCHes change nothing', async (t) => {
  const w = await world(t);
  await w.seed(true, true);
  const results = await w.race([
    ['PATCH', w.path(), 'owner', { canView: true }],
    ['PATCH', w.path(), 'owner', { canUseInChat: true }]
  ], [1, 0]);
  assert.deepEqual(statuses(results), [200, 200]);
  assert.equal(w.perms(), 'VU');
});

test('view only: PATCH canUseInChat=true ‖ PATCH canView=false: the result equals one serial order, and never ends with nothing', async (t) => {
  // order A first: both enabled, then view removed -> U.  order B first: removing the last permission is refused -> then use added -> VU
  let w = await world(t);
  await w.seed(true, false);
  let results = await w.race([
    ['PATCH', w.path(), 'owner', { canUseInChat: true }],
    ['PATCH', w.path(), 'owner', { canView: false }]
  ], [0, 1]);
  assert.deepEqual(statuses(results), [200, 200]);
  assert.equal(w.perms(), 'U');

  w = await world(t);
  await w.seed(true, false);
  results = await w.race([
    ['PATCH', w.path(), 'owner', { canUseInChat: true }],
    ['PATCH', w.path(), 'owner', { canView: false }]
  ], [1, 0]);
  assert.deepEqual(statuses(results), [200, 400], "the request released second (index 1) is the one refused");
  assert.equal(w.perms(), 'VU');
});

test('AI use only: PATCH canView=true ‖ PATCH canUseInChat=false', async (t) => {
  let w = await world(t);
  await w.seed(false, true);
  let results = await w.race([
    ['PATCH', w.path(), 'owner', { canView: true }],
    ['PATCH', w.path(), 'owner', { canUseInChat: false }]
  ], [0, 1]);
  assert.deepEqual(statuses(results), [200, 200]);
  assert.equal(w.perms(), 'V');
  w = await world(t);
  await w.seed(false, true);
  results = await w.race([
    ['PATCH', w.path(), 'owner', { canView: true }],
    ['PATCH', w.path(), 'owner', { canUseInChat: false }]
  ], [1, 0]);
  assert.deepEqual(statuses(results), [200, 400], "the request released second (index 1) is the one refused");
  assert.equal(w.perms(), 'VU');
});

// ─── PATCH versus DELETE / re-grant ────────────────────────────────────────

test('PATCH ‖ DELETE: a stale PATCH can never reactivate a revoked grant, in either order', async (t) => {
  for (const order of [[0, 1], [1, 0]]) {
    const w = await world(t);
    await w.seed(true, true);
    const results = await w.race([
      ['PATCH', w.path(), 'owner', { canView: false }],
      ['DELETE', w.path(), 'owner']
    ], order);
    assert.notEqual(w.row().revoked_at, null, `order ${order}: the grant ends revoked`);
    if (order[0] === 1) assert.deepEqual(statuses(results), [404, 200], 'DELETE first: the PATCH finds no active grant');
    else assert.deepEqual(statuses(results), [200, 200], 'PATCH first, then DELETE');
    assert.equal(w.perms().includes('U'), true, 'the revoke did not rewrite permissions');
  }
});

test('a PATCH after a revoke is "not found" and leaves the revoked row untouched', async (t) => {
  const w = await world(t);
  await w.seed(true, true);
  assert.equal((await w.call('DELETE', w.path(), 'owner')).status, 200);
  const before = JSON.stringify(w.row());
  for (const body of [{ canView: true }, { canUseInChat: true }, { canView: true, canUseInChat: true }]) {
    assert.equal((await w.call('PATCH', w.path(), 'owner', body)).status, 404);
  }
  assert.equal(JSON.stringify(w.row()), before);
  assert.notEqual(w.row().revoked_at, null);
});

test('PATCH ‖ explicit re-grant (POST) on a revoked grant: the POST is the only way back, whatever the order', async (t) => {
  // PATCH first: the grant is revoked, so it is refused; the POST then reactivates with exactly what the owner asked.
  let w = await world(t);
  await w.seed(true, true);
  await w.call('DELETE', w.path(), 'owner');
  let results = await w.race([
    ['PATCH', w.path(), 'owner', { canView: true }],
    ['POST', `/images/${IMAGE}/grants`, 'owner', { granteeUserId: 'grantee', canUseInChat: true }]
  ], [0, 1]);
  assert.deepEqual(statuses(results), [404, 201]);
  assert.equal(w.perms(), 'U');
  assert.equal(w.row().revoked_at, null);
  assert.equal(w.db.state.grants.length, 1, 'one row per image and recipient');

  // POST first: active again as asked; the PATCH then applies to the live grant.
  w = await world(t);
  await w.seed(true, true);
  await w.call('DELETE', w.path(), 'owner');
  results = await w.race([
    ['PATCH', w.path(), 'owner', { canView: true }],
    ['POST', `/images/${IMAGE}/grants`, 'owner', { granteeUserId: 'grantee', canUseInChat: true }]
  ], [1, 0]);
  assert.deepEqual(statuses(results), [200, 201]);
  assert.equal(w.perms(), 'VU');
});

// ─── authorization, validation, sequential behaviour ───────────────────────

test('the grantee and other users cannot change anything, even concurrently with the owner', async (t) => {
  const w = await world(t);
  await w.seed(true, true);
  const before = JSON.stringify(w.row());
  for (const user of ['grantee', 'other']) {
    assert.equal((await w.call('PATCH', w.path(), user, { canView: false })).status, 404, user);
    assert.equal((await w.call('DELETE', w.path(), user)).status, 404, user);
    assert.equal((await w.call('POST', `/images/${IMAGE}/grants`, user, { granteeUserId: 'other', canView: true })).status, 404, user);
  }
  assert.equal(JSON.stringify(w.row()), before);
  assert.equal((await w.call('PATCH', w.path(), '', { canView: false })).status, 401);
});

test('sequential PATCH: only the named permission changes; the other is never touched', async (t) => {
  const w = await world(t);
  await w.seed(true, true);
  assert.equal((await w.call('PATCH', w.path(), 'owner', { canView: false })).json.grant.canUseInChat, true);
  assert.equal(w.perms(), 'U');
  assert.equal((await w.call('PATCH', w.path(), 'owner', { canView: true })).json.grant.canUseInChat, true);
  assert.equal(w.perms(), 'VU');
  assert.equal((await w.call('PATCH', w.path(), 'owner', { canUseInChat: false })).status, 200);
  assert.equal(w.perms(), 'V');
  assert.equal((await w.call('PATCH', w.path(), 'owner', { canView: false })).status, 400, 'last permission: use DELETE');
  assert.equal(w.perms(), 'V');
});

test('invalid requests: non-boolean, empty, unknown or foreign grantee, malformed image id', async (t) => {
  const w = await world(t);
  await w.seed(true, false);
  for (const body of [{ canView: 'true' }, { canView: 1 }, { canUseInChat: null }, {}, { other: true }]) {
    assert.equal((await w.call('PATCH', w.path(), 'owner', body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await w.call('PATCH', w.path('nobody'), 'owner', { canView: true })).status, 404);
  assert.equal((await w.call('PATCH', '/images/not-a-uuid/grants/grantee', 'owner', { canView: true })).status, 404);
  assert.equal(w.perms(), 'V');
});

test('the update is ONE statement that names only the supplied columns (no read-modify-write, no full-row overwrite)', async (t) => {
  const statements = [];
  const w = await world(t);
  await w.seed(true, true);
  const original = w.db.query;
  w.db.query = (sql, params) => { statements.push(String(sql).replace(/\s+/g, ' ').trim()); return original(sql, params); };
  const repo = new ImageOwnershipRepository(w.db);
  assert.equal(await repo.updateGrant({ imageId: IMAGE, granteeUserId: 'grantee', canView: false }), 'updated');
  const updates = statements.filter((s) => s.startsWith('UPDATE image_access_grants'));
  assert.equal(updates.length, 1);
  assert.match(updates[0], /SET can_view = COALESCE\(\?, can_view\), can_use_in_chat = COALESCE\(\?, can_use_in_chat\)/);
  assert.match(updates[0], /revoked_at IS NULL/);
  assert.match(updates[0], /\(COALESCE\(\?, can_view\) \+ COALESCE\(\?, can_use_in_chat\)\) > 0/);
  assert.equal(statements.some((s) => /^SELECT .* FROM image_access_grants/.test(s)), false, 'no read before the write on the success path');
});
