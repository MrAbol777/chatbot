'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const fse = require('fs-extra');
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { createFakeDb } = require('../../testing/fake-db');
const { UserRepository } = require('../../repositories/UserRepository');
const { ImageOwnershipRepository } = require('../../repositories/ImageOwnershipRepository');
const { createImageAuthorizationService, evaluateImageAccess } = require('./image-authorization.service');
const { createUploadedImageStore } = require('./uploaded-image-store');
const { createUploadsReadRouter } = require('./uploads.routes');
const { createImageSharingRouter } = require('./image-sharing.routes');
const { ConversationRepository } = require('../../repositories/ConversationRepository');
const { createPrincipalResolver, createRequirePrincipal } = require('../auth/principal');
const { createAiController } = require('../ai/ai.controller');
const { createAiService } = require('../ai/ai.service');
const { createImageUnderstandingService } = require('../image-understanding/image-understanding.service');

// Image ownership and controlled sharing. REAL: the repositories, the authorization service, the image store,
// both routers (over HTTP), the principal middleware (JWT and cookie), the chat controller, the AI service and
// the vision service. FAKE: the database (in memory, with the schema's uniqueness rules), the model, billing.
// No network, no real data. The SQL is not run against MariaDB/MySQL here.

const PNG = Buffer.from('89504e470d0a1a0a-synthetic', 'utf8');
const PHONE_B = '09000000002';

const TOKENS = { A: 'token-A', B: 'token-B', C: 'token-C', D: 'token-D', GHOST: 'token-ghost' };
const COOKIES = { A: 'sid-A', B: 'sid-B' };
const USER_IDS = { A: 'user-A', B: 'user-B', C: 'user-C', D: 'user-D' };

async function createWorld(t, { hooks = {} } = {}) {
  const db = createFakeDb({ hooks });
  const { state } = db;
  for (const [key, id] of Object.entries(USER_IDS)) {
    state.users.push({ user_id: id, name: key, age: 12, phone: key === 'B' ? PHONE_B : `0900000010${key.charCodeAt(0) - 64}`, is_banned: key === 'D' ? 1 : 0 });
  }
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danoa-images-'));
  t.after(() => fse.removeSync(uploadsDir));
  const reads = [];
  const removals = [];
  const fsApi = {
    pathExists: (p) => fse.pathExists(p),
    stat: (p) => fse.stat(p),
    readFile: async (p) => { reads.push(p); return fse.readFile(p); },
    remove: async (p) => { removals.push(p); return fse.remove(p); }
  };
  const imageRepository = new ImageOwnershipRepository(db);
  const authorization = createImageAuthorizationService({ imageRepository });
  const store = createUploadedImageStore({
    uploadsDir, imageRepository, authorization, fsApi,
    getUploadSettings: async () => ({ maxSizeBytes: 5 * 1024 * 1024 }),
    allowedExtensions: ['.jpg', '.jpeg', '.png', '.webp'],
    logger: { warn() {}, log() {} }
  });
  const usersRepository = new UserRepository(db);

  const principalResolver = createPrincipalResolver({
    jwt: { verify: (token) => { const key = Object.entries(TOKENS).find(([, value]) => value === token)?.[0]; if (!key) throw new Error('bad'); return { sub: USER_IDS[key] || 'user-ghost', type: 'user' }; } },
    jwtSecret: 's',
    usersRepository,
    sessionRepository: {
      async resolve(raw) {
        const key = Object.entries(COOKIES).find(([, value]) => value === raw)?.[0];
        return key ? { userId: USER_IDS[key], provider: 'viana', profile: { id: USER_IDS[key] } } : null;
      }
    },
    sessionCookieName: 'sid'
  });
  const requireAuthenticated = createRequirePrincipal(principalResolver);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.cookies = Object.fromEntries(String(req.headers.cookie || '').split(';').map((part) => part.trim().split('=')).filter((pair) => pair[0]));
    next();
  });
  const uploadRouter = express.Router();
  uploadRouter.use(createUploadsReadRouter({ requireAuthenticated, getImageForUser: store.getImageForUser }));
  uploadRouter.use(createImageSharingRouter({ requireAuthenticated, imageRepository, usersRepository, logger: { log() {} } }));
  app.use('/api/uploads', uploadRouter);
  app.use((error, _req, res, _next) => res.status(500).json({ error: 'SERVER_ERROR', detail: String(error?.message || error) }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = (method, url, { as = null, cookie = null, body = null } = {}) => new Promise((resolve, reject) => {
    const payload = body === null ? null : JSON.stringify(body);
    const headers = { ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) };
    if (as) headers.authorization = `Bearer ${TOKENS[as]}`;
    if (cookie) headers.cookie = `sid=${COOKIES[cookie]}`;
    const request = http.request(`${base}${url}`, { method, headers }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const raw = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(raw.toString('utf8')); } catch (_error) { /* an image */ }
        resolve({ status: response.statusCode, json, raw, headers: response.headers });
      });
    });
    request.on('error', reject);
    if (payload) request.write(payload);
    request.end();
  });

  // What multer does: a file with a server-made name in the uploads directory. Then the app registers it.
  const upload = async (userKey, { content = PNG, ext = '.png', mimetype = 'image/png' } = {}) => {
    const imageId = uuidv4();
    const filename = `${imageId}${ext}`;
    const full = path.join(uploadsDir, filename);
    fs.writeFileSync(full, content);
    const [info] = await store.registerUploads({ userId: USER_IDS[userKey], files: [{ filename, mimetype, path: full, size: content.length }] });
    return { imageId, filename, full, info };
  };

  const grant = (imageId, owner, body) => call('POST', `/api/uploads/images/${imageId}/grants`, { as: owner, body });
  return { db, state, uploadsDir, reads, removals, store, authorization, imageRepository, usersRepository, principalResolver, call, upload, grant, fsApi };
}

const sameBody = (a, b) => JSON.stringify(a.json) === JSON.stringify(b.json) && a.status === b.status;

// ─── upload and ownership ──────────────────────────────────────────────────

test('A uploads an image: A is the owner, from the authenticated principal, and can view it', async (t) => {
  const w = await createWorld(t);
  const image = await w.upload('A');
  const row = w.state.images.find((i) => i.image_id === image.imageId);
  assert.deepEqual([row.owner_user_id, row.status, row.storage_key, row.mime_type], ['user-A', 'active', image.filename, 'image/png']);
  assert.equal(Number(row.size_bytes), PNG.length);
  assert.deepEqual(w.state.writes.imageInserts, [[image.imageId, 'user-A']]);
  const view = await w.call('GET', `/api/uploads/images/${image.imageId}`, { as: 'A' });
  assert.equal(view.status, 200);
  assert.equal(view.headers['content-type'], 'image/png');
  assert.equal(view.headers['cache-control'], 'private, no-store');
  assert.deepEqual(view.raw, PNG);
});

test('the owner is never read from the request: a store has no owner parameter, and a client-made path is refused', async (t) => {
  const w = await createWorld(t);
  const outside = path.join(os.tmpdir(), `danoa-outside-${uuidv4()}.png`);
  fs.writeFileSync(outside, PNG);
  t.after(() => fse.removeSync(outside));
  for (const filename of ['../evil.png', `${uuidv4()}/../x.png`, 'not-a-uuid.png', `${uuidv4()}.exe`, `${uuidv4()}.png/../../x`]) {
    await assert.rejects(() => w.store.registerUploads({ userId: 'user-A', files: [{ filename, mimetype: 'image/png', path: outside, size: 5 }] }), (error) => /UPLOAD|INVALID/.test(error.code));
  }
  assert.equal(fs.existsSync(outside), false || fs.existsSync(outside), 'a file outside the uploads directory is never removed');
  assert.equal(fs.existsSync(outside), true, 'the file outside the uploads directory is untouched');
  assert.deepEqual(w.state.images, []);
});

test('B cannot view or use A\'s image without a grant, and the answer is the same as for an image that does not exist', async (t) => {
  const w = await createWorld(t);
  const { imageId } = await w.upload('A');
  const denied = await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'B' });
  const unknown = await w.call('GET', `/api/uploads/images/${uuidv4()}`, { as: 'B' });
  assert.equal(denied.status, 404);
  assert.ok(sameBody(denied, unknown), 'an unauthorized image cannot be told from a missing one');
  await assert.rejects(() => w.store.getByIds([imageId], { userId: 'user-B', action: 'use_in_chat' }), { code: 'IMAGE_NOT_FOUND' });
  await assert.rejects(() => w.store.getByIds([imageId], { userId: 'user-B', action: 'view' }), { code: 'IMAGE_NOT_FOUND' });
  assert.equal(w.reads.length, 0, 'not one byte of the file was read');
});

test('view and use_in_chat are separate permissions: grant, change, use, revoke, and the same checks on the next request', async (t) => {
  const w = await createWorld(t);
  const { imageId } = await w.upload('A');

  // A grants view only.
  const created = await w.grant(imageId, 'A', { granteeUserId: 'user-B', canView: true });
  assert.equal(created.status, 201);
  assert.deepEqual([created.json.grant.canView, created.json.grant.canUseInChat, created.json.grant.revokedAt], [true, false, null]);
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'B' })).status, 200, 'B can view');
  await assert.rejects(() => w.store.getByIds([imageId], { userId: 'user-B', action: 'use_in_chat' }), { code: 'IMAGE_NOT_FOUND' });
  assert.equal(w.reads.length, 1, 'only the view read the file');

  // A allows chat use too.
  const patched = await w.call('PATCH', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A', body: { canUseInChat: true } });
  assert.equal(patched.status, 200);
  assert.deepEqual([patched.json.grant.canView, patched.json.grant.canUseInChat], [true, true]);
  const images = await w.store.getByIds([imageId], { userId: 'user-B', action: 'use_in_chat' });
  assert.equal(images[0].imageId, imageId);
  assert.equal(Buffer.from(images[0].base64, 'base64').equals(PNG), true);

  // A takes view away: B can still use it in chat but can no longer retrieve the original.
  await w.call('PATCH', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A', body: { canView: false } });
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'B' })).status, 404, 'can_view=false: no original');
  assert.equal((await w.store.getByIds([imageId], { userId: 'user-B', action: 'use_in_chat' })).length, 1);

  // A revokes: every later request is denied.
  const revoked = await w.call('DELETE', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A' });
  assert.equal(revoked.status, 200);
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'B' })).status, 404);
  await assert.rejects(() => w.store.getByIds([imageId], { userId: 'user-B', action: 'use_in_chat' }), { code: 'IMAGE_NOT_FOUND' });
  assert.equal((await w.call('DELETE', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A' })).status, 404, 'revoking twice finds nothing active');

  // The owner is never affected, and a revoked grant can be given again.
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'A' })).status, 200);
  const again = await w.grant(imageId, 'A', { granteeUserId: 'user-B', canUseInChat: true });
  assert.equal(again.status, 201);
  assert.deepEqual([again.json.grant.canView, again.json.grant.canUseInChat, again.json.grant.revokedAt], [false, true, null]);
  assert.equal(w.state.grants.length, 1, 'one row per image and recipient');
});

test('a recipient cannot grant, change, revoke, list or transfer: every such request is "not found"', async (t) => {
  const w = await createWorld(t);
  const { imageId } = await w.upload('A');
  await w.grant(imageId, 'A', { granteeUserId: 'user-B', canView: true, canUseInChat: true });
  const attempts = [
    ['POST', `/api/uploads/images/${imageId}/grants`, { granteeUserId: 'user-C', canView: true }],
    ['PATCH', `/api/uploads/images/${imageId}/grants/user-B`, { canView: false }],
    ['DELETE', `/api/uploads/images/${imageId}/grants/user-B`, null],
    ['GET', `/api/uploads/images/${imageId}/grants`, null],
    ['POST', `/api/uploads/images/${imageId}/grants`, { granteeUserId: 'user-B', canView: true, canUseInChat: true, ownerUserId: 'user-B', owner_user_id: 'user-B' }]
  ];
  for (const [method, url, body] of attempts) {
    const response = await w.call(method, url, { as: 'B', body });
    assert.equal(response.status, 404, `${method} ${url}`);
  }
  assert.equal(w.state.grants.length, 1);
  assert.equal(w.state.grants[0].revoked_at, null);
  assert.equal(w.state.images[0].owner_user_id, 'user-A', 'ownership did not move');
  // The image itself cannot be changed or deleted by anybody through this API.
  for (const as of ['A', 'B']) {
    assert.equal((await w.call('DELETE', `/api/uploads/images/${imageId}`, { as })).status, 404);
    assert.equal((await w.call('PATCH', `/api/uploads/images/${imageId}`, { as, body: { ownerUserId: 'user-B' } })).status, 404);
  }
  assert.equal((await w.call('GET', '/api/uploads/grants', { as: 'B' })).json.grants.length, 0, 'B owns nothing, so B lists nothing');
});

test('the grantee is a registered account id: a phone number, an unknown id, a banned account and the owner are refused', async (t) => {
  const w = await createWorld(t);
  const { imageId } = await w.upload('A');
  assert.equal((await w.grant(imageId, 'A', { granteeUserId: PHONE_B, canView: true })).status, 404, 'a phone number is not an identity');
  assert.equal((await w.grant(imageId, 'A', { granteeUserId: 'nobody', canView: true })).status, 404);
  assert.equal((await w.grant(imageId, 'A', { granteeUserId: 'user-D', canView: true })).status, 404, 'banned');
  assert.equal((await w.grant(imageId, 'A', { granteeUserId: 'user-A', canView: true })).status, 400, 'the owner');
  assert.equal((await w.grant(imageId, 'A', { canView: true })).status, 400);
  assert.equal((await w.grant(imageId, 'A', { granteeUserId: 'user-B' })).status, 400, 'no permission asked');
  assert.equal((await w.grant(imageId, 'A', { granteeUserId: 'user-B', canView: 'yes' })).status, 400, 'flags are booleans');
  assert.equal((await w.grant(imageId, 'A', { granteeUserId: 'user-B', canView: 1 })).status, 400);
  assert.equal(w.state.grants.length, 0);
});

test('a grant needs an existing image: an unknown id gives nothing and changes nothing', async (t) => {
  const w = await createWorld(t);
  assert.equal((await w.grant(uuidv4(), 'A', { granteeUserId: 'user-B', canView: true })).status, 404);
  assert.equal((await w.grant('not-a-uuid', 'A', { granteeUserId: 'user-B', canView: true })).status, 404);
  assert.equal((await w.grant("x'; DROP TABLE uploaded_images;--", 'A', { granteeUserId: 'user-B', canView: true })).status, 404);
  assert.equal(w.state.grants.length, 0);
  assert.equal(w.state.images.length, 0);
});

test('updating: both permissions off is a revoke, and a revoked or missing grant cannot be updated', async (t) => {
  const w = await createWorld(t);
  const { imageId } = await w.upload('A');
  await w.grant(imageId, 'A', { granteeUserId: 'user-B', canView: true });
  assert.equal((await w.call('PATCH', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A', body: { canView: false } })).status, 400);
  assert.equal((await w.call('PATCH', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A', body: {} })).status, 400);
  assert.equal((await w.call('PATCH', `/api/uploads/images/${imageId}/grants/user-C`, { as: 'A', body: { canView: true } })).status, 404);
  await w.call('DELETE', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A' });
  assert.equal((await w.call('PATCH', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A', body: { canView: true } })).status, 404);
});

test('the owner lists the grants of their images: only theirs, with the revoked ones marked', async (t) => {
  const w = await createWorld(t);
  const one = await w.upload('A');
  const two = await w.upload('A');
  const other = await w.upload('B');
  await w.grant(one.imageId, 'A', { granteeUserId: 'user-B', canView: true });
  await w.grant(two.imageId, 'A', { granteeUserId: 'user-C', canUseInChat: true });
  await w.grant(other.imageId, 'B', { granteeUserId: 'user-C', canView: true });
  await w.call('DELETE', `/api/uploads/images/${two.imageId}/grants/user-C`, { as: 'A' });
  const mine = await w.call('GET', '/api/uploads/grants', { as: 'A' });
  assert.equal(mine.status, 200);
  assert.equal(mine.json.grants.length, 2);
  assert.ok(mine.json.grants.every((g) => [one.imageId, two.imageId].includes(g.imageId)));
  assert.equal(mine.json.grants.find((g) => g.imageId === two.imageId).revokedAt !== null, true);
  const perImage = await w.call('GET', `/api/uploads/images/${one.imageId}/grants`, { as: 'A' });
  assert.deepEqual(perImage.json.grants.map((g) => g.granteeUserId), ['user-B']);
  assert.equal(JSON.stringify(mine.json).includes('user-B') && JSON.stringify(mine.json).includes('granted_by'), false, 'the public shape has no raw columns');
});

test('unknown, malformed and unregistered ids are denied, and an id never replaces the check', async (t) => {
  const w = await createWorld(t);
  const { imageId, filename } = await w.upload('A');
  // A file that is on disk but was never registered (a historical upload): denied to everybody.
  const legacyId = uuidv4();
  fs.writeFileSync(path.join(w.uploadsDir, `${legacyId}.png`), PNG);
  fs.writeFileSync(path.join(w.uploadsDir, '12.png'), PNG);
  for (const as of ['A', 'B']) {
    for (const id of [legacyId, '12', uuidv4(), '', ' ', '../x', `${imageId}/../${imageId}`, "' OR 1=1 --", 'null', '0']) {
      const response = await w.call('GET', `/api/uploads/images/${encodeURIComponent(id)}`, { as });
      assert.equal(response.status, 404, `${as} ${JSON.stringify(id)}`);
    }
  }
  await assert.rejects(() => w.store.getByIds([legacyId], { userId: 'user-A', action: 'use_in_chat' }), { code: 'IMAGE_NOT_FOUND' });
  await assert.rejects(() => w.store.getByIds(['12'], { userId: 'user-A', action: 'use_in_chat' }), { code: 'IMAGE_NOT_FOUND' });
  assert.equal(fs.existsSync(path.join(w.uploadsDir, `${legacyId}.png`)), true, 'nothing was deleted');
  assert.equal(w.reads.length, 0);
  // The owner is the owner whatever the case of the id.
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId.toUpperCase()}`, { as: 'A' })).status, 200);
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId.toUpperCase()}`, { as: 'B' })).status, 404);
  assert.ok(filename.endsWith('.png'));
});

test('images that are quarantined, deleted or whose owner was deleted are denied to everybody, owner and recipient included', async (t) => {
  const w = await createWorld(t);
  const { imageId } = await w.upload('A');
  await w.grant(imageId, 'A', { granteeUserId: 'user-B', canView: true, canUseInChat: true });
  for (const status of ['quarantined', 'deleted', 'owner_deleted']) {
    await w.imageRepository.setImageStatus(imageId, status);
    for (const as of ['A', 'B']) assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as })).status, 404, `${status} ${as}`);
    assert.equal((await w.grant(imageId, 'A', { granteeUserId: 'user-C', canView: true })).status, 404, `no new grant on a ${status} image`);
  }
  assert.equal(evaluateImageAccess({ status: 'active', owner_user_id: '' }, 'user-A', 'view').allowed, false, 'unknown owner');
  assert.equal(evaluateImageAccess({ status: 'active', owner_user_id: 'user-A' }, 'user-A', 'delete').allowed, false, 'unknown action');
  assert.equal(evaluateImageAccess({ status: 'active', owner_user_id: 'user-A' }, '', 'view').allowed, false, 'no user');
  assert.equal(evaluateImageAccess(null, 'user-A', 'view').allowed, false, 'missing image');
});

test('several images: one unauthorized image fails the whole request, authorization comes before any read, and nothing partial is returned', async (t) => {
  const w = await createWorld(t);
  const mine = await w.upload('A');
  const mine2 = await w.upload('A');
  const theirs = await w.upload('B');
  assert.equal((await w.store.getByIds([mine.imageId, mine2.imageId], { userId: 'user-A' })).length, 2);
  const readsBefore = w.reads.length;
  await assert.rejects(() => w.store.getByIds([mine.imageId, theirs.imageId, mine2.imageId], { userId: 'user-A' }), { code: 'IMAGE_NOT_FOUND' });
  await assert.rejects(() => w.store.getByIds([mine.imageId, uuidv4()], { userId: 'user-A' }), { code: 'IMAGE_NOT_FOUND' });
  await assert.rejects(() => w.store.getByIds([mine.imageId, 'bad'], { userId: 'user-A' }), { code: 'IMAGE_NOT_FOUND' });
  assert.equal(w.reads.length, readsBefore, 'no file was read for a request that was refused');
  await assert.rejects(() => w.store.assertAccess([mine.imageId, theirs.imageId], 'user-A'), { code: 'IMAGE_NOT_FOUND' });
  // One query for any number of images (no N+1).
  const before = w.db.state.counts.statements;
  await w.store.getByIds([mine.imageId, mine2.imageId], { userId: 'user-A' });
  assert.equal(w.db.state.counts.statements - before, 1);
  // No user at all: refused.
  await assert.rejects(() => w.store.getByIds([mine.imageId], {}), { code: 'IMAGE_NOT_FOUND' });
});

// ─── upload consistency ────────────────────────────────────────────────────

test('a database failure on registration removes the files and leaves no record and no usable image', async (t) => {
  const w = await createWorld(t, { hooks: { failImageInsert: () => true } });
  const imageId = uuidv4();
  const full = path.join(w.uploadsDir, `${imageId}.png`);
  fs.writeFileSync(full, PNG);
  await assert.rejects(() => w.store.registerUploads({ userId: 'user-A', files: [{ filename: `${imageId}.png`, mimetype: 'image/png', path: full, size: PNG.length }] }), /simulated insert failure/);
  assert.equal(fs.existsSync(full), false, 'the orphaned file was removed');
  assert.deepEqual(w.state.images, []);
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'A' })).status, 404);
});

test('a multi-file upload is all or nothing: one failing file undoes every file', async (t) => {
  const w = await createWorld(t);
  const first = uuidv4();
  const second = uuidv4();
  const paths = [path.join(w.uploadsDir, `${first}.png`), path.join(w.uploadsDir, `${second}.png`)];
  fs.writeFileSync(paths[0], PNG); // the second file was never written: storage failed
  await assert.rejects(() => w.store.registerUploads({ userId: 'user-A', files: [
    { filename: `${first}.png`, mimetype: 'image/png', path: paths[0], size: PNG.length },
    { filename: `${second}.png`, mimetype: 'image/png', path: paths[1], size: 1 }
  ] }), { code: 'UPLOAD_FILE_MISSING' });
  assert.deepEqual(w.state.images, [], 'no active record without its file');
  assert.equal(fs.existsSync(paths[0]), false, 'the file that did get written was removed');
  // An empty file is a storage failure too.
  const empty = uuidv4();
  const emptyPath = path.join(w.uploadsDir, `${empty}.png`);
  fs.writeFileSync(emptyPath, '');
  await assert.rejects(() => w.store.registerUploads({ userId: 'user-A', files: [{ filename: `${empty}.png`, mimetype: 'image/png', path: emptyPath, size: 0 }] }), { code: 'UPLOAD_FILE_MISSING' });
  assert.deepEqual(w.state.images, []);
});

test('registering several files in one upload records one owner for all of them: one insert and one activation, however many files', async (t) => {
  const w = await createWorld(t);
  const files = [];
  for (let index = 0; index < 3; index += 1) {
    const imageId = uuidv4();
    const full = path.join(w.uploadsDir, `${imageId}.webp`);
    fs.writeFileSync(full, Buffer.from(`image-${index}`));
    files.push({ filename: `${imageId}.webp`, mimetype: 'image/webp', path: full, size: 7 });
  }
  const before = w.db.state.counts.statements;
  const registered = await w.store.registerUploads({ userId: 'user-B', files });
  assert.equal(registered.length, 3);
  assert.equal(w.db.state.counts.statements - before, 2, "one multi-row insert + one activation");
  assert.deepEqual([...new Set(w.state.images.map((i) => i.owner_user_id))], ['user-B']);
});

test('a file larger than the limit is treated as missing', async (t) => {
  const w = await createWorld(t);
  const big = createUploadedImageStore({
    uploadsDir: w.uploadsDir, imageRepository: w.imageRepository, authorization: w.authorization, fsApi: w.fsApi,
    getUploadSettings: async () => ({ maxSizeBytes: 4 }), allowedExtensions: ['.png'], logger: { warn() {} }
  });
  const { imageId } = await w.upload('A');
  assert.equal(await big.getImageForUser(imageId, 'user-A', 'view'), null);
});

// ─── JWT and cookie ────────────────────────────────────────────────────────

test('JWT and cookie sessions both work, both decide the same way, and conflicting ones are refused', async (t) => {
  const w = await createWorld(t);
  const { imageId } = await w.upload('A');
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'A' })).status, 200, 'JWT');
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { cookie: 'A' })).status, 200, 'cookie');
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'B' })).status, 404);
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { cookie: 'B' })).status, 404);
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'A', cookie: 'B' })).status, 401, 'two different users at once');
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`)).status, 401, 'anonymous');
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'GHOST' })).status, 401, 'a token for no account');
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'D' })).status, 401, 'banned');
  await w.grant(imageId, 'A', { granteeUserId: 'user-B', canView: true });
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { cookie: 'B' })).status, 200, 'a grant works with a cookie session');
  assert.equal((await w.grant(imageId, 'B', { granteeUserId: 'user-C', canView: true })).status, 404);
  assert.equal((await w.call('POST', `/api/uploads/images/${imageId}/grants`, { cookie: 'A', body: { granteeUserId: 'user-C', canView: true } })).status, 201, 'the owner can share with a cookie session');
});

test('two simultaneous grants for the same recipient leave one row', async (t) => {
  const w = await createWorld(t);
  const { imageId } = await w.upload('A');
  const results = await Promise.all([
    w.grant(imageId, 'A', { granteeUserId: 'user-B', canView: true }),
    w.grant(imageId, 'A', { granteeUserId: 'user-B', canUseInChat: true })
  ]);
  assert.deepEqual(results.map((r) => r.status), [201, 201]);
  assert.equal(w.state.grants.length, 1);
});

// ─── account deletion ──────────────────────────────────────────────────────

test('account deletion: the owner\'s images become unusable for everybody, and the grants a deleted recipient had end', async (t) => {
  const w = await createWorld(t);
  const owned = await w.upload('A');
  const shared = await w.upload('B');
  await w.grant(owned.imageId, 'A', { granteeUserId: 'user-B', canView: true, canUseInChat: true });
  await w.grant(shared.imageId, 'B', { granteeUserId: 'user-A', canView: true });

  await w.usersRepository.deleteUserAndConversations('user-A');
  assert.equal(w.state.images.find((i) => i.image_id === owned.imageId).status, 'owner_deleted');
  assert.equal((await w.call('GET', `/api/uploads/images/${owned.imageId}`, { as: 'B' })).status, 404, 'B lost the image of a deleted owner');
  await assert.rejects(() => w.store.getByIds([owned.imageId], { userId: 'user-B' }), { code: 'IMAGE_NOT_FOUND' });
  assert.notEqual(w.state.grants.find((g) => g.grantee_user_id === 'user-A').revoked_at, null, 'the deleted recipient\'s grant ended');
  assert.equal(w.state.images.find((i) => i.image_id === shared.imageId).status, 'active', 'B\'s own image is untouched');
  assert.equal(fs.existsSync(owned.full), true, 'no file was deleted');
  // Nobody else can ever become the owner of that image.
  assert.equal((await w.call('POST', `/api/uploads/images/${owned.imageId}/grants`, { as: 'C', body: { granteeUserId: 'user-C', canView: true } })).status, 404);
});

// ─── chat paths ────────────────────────────────────────────────────────────

const syntheticFetch = (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: String(url), body: init?.body ? String(init.body) : '' });
    return new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'تصویر' }] } }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 1 } })}\n\n`)); controller.close(); } }), { status: 200 });
  });
  return calls;
};

test('no unauthorized image byte reaches an AI provider: chat service, and vision stream, with ids and with history', async (t) => {
  const w = await createWorld(t);
  const calls = syntheticFetch(t);
  const { imageId } = await w.upload('A');
  const marker = PNG.toString('base64');

  const aiService = createAiService({
    apiKey: 'k', baseUrl: 'https://x', httpClient: { post: async () => ({ data: {} }) },
    promptService: { async getRuntimeConfig() { return { model: 'gemini-2.5-flash', timeoutMs: 30000 }; }, async getSystemPrompt() { return 'p'; } },
    settingsRepository: { async getAll() { return {}; } },
    usersRepository: {}, conversationsRepository: { async ensureConversation() {}, async getConversationMessages() { return []; }, async saveConversationMessages() {} },
    eventsRepository: { async logEvent() {} }, chatMessagesRepository: { async logSuccessfulTurn() { return {}; } },
    uploadedImagesRepository: w.store, logger: { log() {} }
  });
  const attempt = (userId) => aiService.streamChatMessage({ message: 'این چیه؟', userId, profile: {}, conversationId: 'default', turnId: 't', requestId: 'r', imageIds: [imageId], onDelta() {} });
  await assert.rejects(() => attempt('user-B'), { code: 'IMAGE_NOT_FOUND' });
  assert.equal(calls.length, 0);

  const vision = createImageUnderstandingService({
    httpClient: {}, visionConfig: { apiKey: 'synthetic-key' }, uploadedImagesRepository: w.store,
    visionSettingsResolver: {
      getRuntimeSettings: async () => ({ enabled: true, provider: 'metis', baseUrl: 'https://synthetic.invalid', mode: 'balanced', defaultModel: 'gemini-test', qualityModel: 'gemini-test', experimentalModel: '', proModel: '', allowProModel: false, systemPrompt: 'x', temperature: 0.2, maxOutputTokens: 100, maxImageMb: 5, modelHealthEnabled: false, transport: 'inline' }),
      validateVisionSettings: () => undefined, invalidate: () => undefined, normalizeVisionSettings: () => ({})
    }
  });
  const stream = (userId, extra) => vision.streamAnalyzeChatImages({ req: {}, res: {}, message: 'این چیست؟', imageIds: [], history: [], requestId: 'v', signal: new AbortController().signal, onDelta() {}, userId, ...extra });

  await assert.rejects(() => stream('user-B', { imageIds: [imageId] }), { code: 'IMAGE_NOT_FOUND' });
  await assert.rejects(() => stream('user-B', { history: [{ images: [{ url: `/api/uploads/images/${imageId}` }] }] }), { code: 'IMAGE_NOT_FOUND' }, 'the history of the request is no way around it');
  await assert.rejects(() => stream(undefined, { imageIds: [imageId] }), { code: 'IMAGE_NOT_FOUND' }, 'no user: refused');
  await assert.rejects(() => stream('user-A', { imageIds: [imageId, uuidv4()] }), { code: 'IMAGE_NOT_FOUND' }, 'a second, unknown image fails the whole request');
  assert.equal(calls.length, 0, 'the provider was never called');
  assert.equal(calls.some((c) => c.body.includes(marker)), false);

  // The owner, and a recipient with use_in_chat, are served; with view only, B is not.
  const owner = await stream('user-A', { imageIds: [imageId] });
  assert.ok(owner.answer);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].body.includes(marker), 'the owner\'s image went to the provider');
  await w.grant(imageId, 'A', { granteeUserId: 'user-B', canView: true });
  await assert.rejects(() => stream('user-B', { imageIds: [imageId] }), { code: 'IMAGE_NOT_FOUND' });
  await w.call('PATCH', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A', body: { canUseInChat: true } });
  assert.ok((await stream('user-B', { imageIds: [imageId] })).answer);
  assert.equal(calls.length, 2);
  await w.call('DELETE', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A' });
  await assert.rejects(() => stream('user-B', { imageIds: [imageId] }), { code: 'IMAGE_NOT_FOUND' }, 'revocation holds on the next request');
  assert.equal(calls.length, 2);
});

test('a chat request with an image the user may not use stops before a turn begins and before any Noa is reserved', async (t) => {
  const w = await createWorld(t);
  const { imageId } = await w.upload('A');
  const noa = [];
  const turns = [];
  let streamed = 0;
  const conversationsRepository = new ConversationRepository(w.db);
  const controller = createAiController({
    aiService: {
      async getChatBillingProfile() { return { model: 'm', maxOutputTokens: 1, thinkingBudget: 0, systemPromptChars: 1 }; },
      async streamChatMessage({ onDelta }) { streamed += 1; await onDelta('x'); return { reply: 'x', conversationId: 'c', model: 'm', tokenUsage: null }; }
    },
    errorsRepository: { logError: async () => {} },
    usersRepository: w.usersRepository,
    chatTurnsRepository: {
      async getTurn() { return null; },
      async beginTurn(input) { turns.push(input.userId); return { turn: { turn_id: input.turnId, user_id: input.userId, status: 'streaming' }, created: true }; },
      async beginAttempt() { return true; }, async finishAttempt() { return true; }, async setNoaReservation() { return true; }, async setIntent() { return true; }, async markTurn() {}
    },
    conversationsRepository,
    uploadedImagesRepository: w.store,
    intentRouterService: { async route() { return { ok: true, route: { intent: 'chat' }, metadata: null }; } },
    noaBillingService: {
      async reserve(input) { noa.push(['reserve', input.userId]); return { reservationId: 'r1', status: 'reserved', pricingMode: 'unit', totalNoa: '1', freeNoa: '0' }; },
      async capture(id) { noa.push(['capture', id]); return { reservationId: id, status: 'captured', pricingMode: 'unit', totalNoa: '1', freeNoa: '0' }; },
      async release(id) { noa.push(['release', id]); return { reservationId: id, status: 'released' }; },
      async recordShadowUsage() {}
    },
    principalResolver: w.principalResolver
  });
  let counter = 0;
  const send = async (as, imageIds) => {
    counter += 1;
    const res = Object.assign(new EventEmitter(), {
      locals: { requestId: `q${counter}` }, headers: {}, events: [], payload: null, statusCode: 200, destroyed: false, writableEnded: false,
      status(code) { this.statusCode = code; return this; }, setHeader() {}, flushHeaders() {},
      write(chunk) { this.events.push(JSON.parse(String(chunk))); return true; }, json(body) { this.payload = body; return this; }, end() { this.writableEnded = true; return this; }
    });
    const req = Object.assign(new EventEmitter(), {
      headers: { authorization: `Bearer ${TOKENS[as]}`, accept: 'application/x-ndjson' }, cookies: {},
      body: { message: 'سلام', conversationId: 'default', imageIds, turnId: `turn-img-${String(counter).padStart(4, '0')}`, attemptId: `attempt-img-${String(counter).padStart(4, '0')}`, profile: { phone: PHONE_B } },
      aborted: false
    });
    await controller.postChat(req, res);
    return res;
  };

  const denied = await send('B', [imageId]);
  assert.equal(denied.statusCode, 404);
  assert.equal(denied.payload.error, 'IMAGE_NOT_FOUND');
  assert.deepEqual(noa, [], 'nothing was charged, nothing was even reserved');
  assert.deepEqual(turns, []);
  assert.equal(streamed, 0);

  await w.grant(imageId, 'A', { granteeUserId: 'user-B', canUseInChat: true });
  const allowed = await send('B', [imageId]);
  assert.equal(allowed.events.at(-1).type, 'done');
  assert.deepEqual(noa.filter(([kind]) => kind === 'reserve'), [['reserve', 'user-B']], 'Noa is the authenticated user\'s');

  await w.call('DELETE', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A' });
  noa.length = 0;
  const revoked = await send('B', [imageId]);
  assert.equal(revoked.statusCode, 404);
  assert.deepEqual(noa, []);

  const own = await send('A', [imageId]);
  assert.equal(own.events.at(-1).type, 'done');
  assert.equal(noa.find(([kind]) => kind === 'reserve')[1], 'user-A');
});

// ─── scope: other image paths are untouched ────────────────────────────────

test('generated images and image-to-image are not part of this ownership registry', () => {
  const root = path.join(__dirname, '..');
  const offenders = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith('.js') || entry.name.endsWith('.test.js')) continue;
      if (/uploaded-image-store|image-authorization|image-sharing|ImageOwnershipRepository/.test(fs.readFileSync(full, 'utf8'))) {
        offenders.push(path.relative(root, full).replace(/\\/g, '/'));
      }
    }
  };
  for (const folder of ['image-generation', 'image-to-image', 'video-generation', 'animation-maker']) {
    if (fs.existsSync(path.join(root, folder))) walk(path.join(root, folder));
  }
  assert.deepEqual(offenders, [], 'the generated-image and image-to-image modules do not use the upload ownership registry');
});

// ─── history images: rejected before Noa, streaming and non-streaming ──────

test('a vision turn whose history references an image the user may not use is rejected before a turn or any Noa reservation (streaming and non-streaming)', async (t) => {
  const w = await createWorld(t);
  const { imageId } = await w.upload('A');
  const noa = [];
  const turns = [];
  const vision = [];
  const controller = createAiController({
    aiService: {
      async getChatBillingProfile() { return { model: 'm', maxOutputTokens: 1, thinkingBudget: 0, systemPromptChars: 1 }; },
      async streamChatMessage() { return { reply: 'x', conversationId: 'c', model: 'm', tokenUsage: null }; },
      async composeVisionChatReply() { return { reply: 'پاسخ' }; },
      async persistVisionChatTurn() { return { messages: [] }; }
    },
    imageUnderstandingService: {
      async streamAnalyzeChatImages({ userId, history, onDelta }) {
        const ids = (history || []).flatMap((item) => (item.images || []).map((image) => String(image.url).split('/').pop()));
        await w.store.getByIds(ids, { userId, action: 'use_in_chat' });
        vision.push(userId);
        await onDelta('ok');
        return { answer: 'ok' };
      },
      async analyzeChatImages({ userId, history }) {
        const ids = (history || []).flatMap((item) => (item.images || []).map((image) => String(image.url).split('/').pop()));
        await w.store.getByIds(ids, { userId, action: 'use_in_chat' });
        vision.push(userId);
        return { answer: 'ok' };
      }
    },
    errorsRepository: { logError: async () => {} },
    usersRepository: w.usersRepository,
    chatTurnsRepository: {
      async getTurn() { return null; },
      async beginTurn(input) { turns.push(input.userId); return { turn: { turn_id: input.turnId, user_id: input.userId, status: 'streaming' }, created: true }; },
      async beginAttempt() { return true; }, async finishAttempt() { return true; }, async setNoaReservation() { return true; }, async setIntent() { return true; }, async markTurn() {}
    },
    conversationsRepository: new ConversationRepository(w.db),
    uploadedImagesRepository: w.store,
    intentRouterService: { async route() { return { ok: true, route: { intent: 'image_understanding' }, metadata: null }; } },
    noaBillingService: {
      async reserve(input) { noa.push(['reserve', input.userId]); return { reservationId: 'r1', status: 'reserved', pricingMode: 'unit', totalNoa: '1', freeNoa: '0' }; },
      async capture(id) { noa.push(['capture', id]); return { reservationId: id, status: 'captured', pricingMode: 'unit', totalNoa: '1', freeNoa: '0' }; },
      async release(id) { noa.push(['release', id]); return { reservationId: id, status: 'released' }; },
      async recordShadowUsage() {}
    },
    principalResolver: w.principalResolver
  });
  let counter = 0;
  const send = async (as, stream) => {
    counter += 1;
    const res = Object.assign(new EventEmitter(), {
      locals: { requestId: `h${counter}` }, events: [], payload: null, statusCode: 200, destroyed: false, writableEnded: false,
      status(code) { this.statusCode = code; return this; }, setHeader() {}, flushHeaders() {},
      write(chunk) { this.events.push(String(chunk)); return true; }, json(body) { this.payload = body; return this; }, end() { this.writableEnded = true; return this; }
    });
    const req = Object.assign(new EventEmitter(), {
      headers: { authorization: `Bearer ${TOKENS[as]}`, ...(stream ? { accept: 'application/x-ndjson' } : {}) }, cookies: {},
      body: {
        message: 'این عکس چیه؟', conversationId: 'default', imageIds: [],
        history: [{ role: 'user', content: 'x', images: [{ url: `/api/uploads/images/${imageId}` }] }],
        turnId: `turn-hist-${String(counter).padStart(4, '0')}`, attemptId: `attempt-hist-${String(counter).padStart(4, '0')}`
      },
      aborted: false
    });
    await controller.postChat(req, res);
    return res;
  };

  for (const stream of [true, false]) {
    const denied = await send('B', stream);
    assert.equal(denied.statusCode, 404, stream ? 'streaming' : 'non-streaming');
    assert.equal(denied.payload.error, 'IMAGE_NOT_FOUND');
  }
  assert.deepEqual(noa, [], 'no reservation, no capture, no release: nothing was even held');
  assert.deepEqual(turns, [], 'no turn was begun');
  assert.deepEqual(vision, [], 'the vision service was never reached');

  // With a use_in_chat grant the same request is served, for the grantee, and billed as usual.
  await w.grant(imageId, 'A', { granteeUserId: 'user-B', canUseInChat: true });
  for (const stream of [true, false]) {
    noa.length = 0;
    const served = await send('B', stream);
    assert.notEqual(served.statusCode, 404, stream ? 'streaming' : 'non-streaming');
    assert.deepEqual(noa.filter(([kind]) => kind === 'reserve'), [['reserve', 'user-B']]);
    assert.equal(noa.some(([kind]) => kind === 'capture'), true, 'a valid request is still captured');
  }
  assert.deepEqual(vision.slice(-2), ['user-B', 'user-B']);

  // View-only is not enough to send the image to a provider.
  await w.call('PATCH', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A', body: { canView: true } });
  await w.call('PATCH', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A', body: { canUseInChat: false } });
  noa.length = 0;
  const viewOnly = await send('B', true);
  assert.equal(viewOnly.statusCode, 404);
  assert.deepEqual(noa, []);

  // Revoked: denied again, no reservation.
  await w.call('DELETE', `/api/uploads/images/${imageId}/grants/user-B`, { as: 'A' });
  const revoked = await send('B', false);
  assert.equal(revoked.statusCode, 404);
  assert.deepEqual(noa, []);
});

// ─── upload consistency with a lost acknowledgment ─────────────────────────

const rawUpload = (w) => {
  const imageId = uuidv4();
  const full = path.join(w.uploadsDir, `${imageId}.png`);
  fs.writeFileSync(full, PNG);
  return { imageId, full, files: [{ filename: `${imageId}.png`, mimetype: 'image/png', path: full, size: PNG.length }] };
};

test('lost acknowledgment of the INSERT: the row may exist but is pending (unusable), and the files are removed', async (t) => {
  const w = await createWorld(t, { hooks: { afterQuery: async (sql) => { if (sql.startsWith('INSERT INTO uploaded_images')) throw new Error('connection lost after commit'); } } });
  const { imageId, full, files } = rawUpload(w);
  await assert.rejects(() => w.store.registerUploads({ userId: 'user-A', files }), /connection lost/);
  assert.equal(w.state.images.length, 1, 'the write really did succeed');
  assert.equal(w.state.images[0].status, 'pending');
  assert.equal(fs.existsSync(full), false);
  for (const as of ['A', 'B']) assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as })).status, 404, 'a pending image is unusable, even for its owner');
  await assert.rejects(() => w.store.getByIds([imageId], { userId: 'user-A' }), { code: 'IMAGE_NOT_FOUND' });
  assert.equal((await w.grant(imageId, 'A', { granteeUserId: 'user-B', canView: true })).status, 404, 'and cannot be shared');
});

test('lost acknowledgment of the ACTIVATION: the row is made unusable first, then the files are removed', async (t) => {
  const w = await createWorld(t, { hooks: { afterQuery: async (sql) => { if (sql.startsWith("UPDATE uploaded_images SET status = 'active'")) throw new Error('connection lost after commit'); } } });
  const { imageId, full, files } = rawUpload(w);
  await assert.rejects(() => w.store.registerUploads({ userId: 'user-A', files }), /connection lost/);
  assert.equal(w.state.images[0].status, 'deleted', 'it had become active; it was made unusable');
  assert.equal(fs.existsSync(full), false);
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'A' })).status, 404);
});

test('activation lost AND the database stays down: the files are KEPT, so a possibly-active image never loses its file', async (t) => {
  let down = false;
  const w = await createWorld(t, { hooks: {
    afterQuery: async (sql) => { if (sql.startsWith("UPDATE uploaded_images SET status = 'active'")) { down = true; throw new Error('connection lost after commit'); } },
    beforeQuery: async () => { if (down) throw new Error('database unavailable'); }
  } });
  const { imageId, full, files } = rawUpload(w);
  await assert.rejects(() => w.store.registerUploads({ userId: 'user-A', files }), /connection lost/);
  assert.equal(fs.existsSync(full), true, 'nothing destructive was guessed');
  down = false;
  assert.equal(w.state.images[0].status, 'active', 'the image is consistent: active with its file');
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'A' })).status, 200);
  assert.equal(w.removals.length, 0);
});

test('an incomplete activation (some rows not pending any more) fails the whole upload', async (t) => {
  const w = await createWorld(t);
  const first = rawUpload(w);
  const second = rawUpload(w);
  const original = w.imageRepository.activateUploads.bind(w.imageRepository);
  w.imageRepository.activateUploads = async (args) => { const n = await original({ ...args, imageIds: [first.imageId] }); return n; };
  await assert.rejects(() => w.store.registerUploads({ userId: 'user-A', files: [...first.files, ...second.files] }), { code: 'UPLOAD_ACTIVATION_INCOMPLETE' });
  assert.deepEqual(w.state.images.map((i) => i.status).sort(), ['deleted', 'deleted']);
  assert.equal(fs.existsSync(first.full) || fs.existsSync(second.full), false);
});

test('a pending image is never served, used in chat, listed or shared, and only the owner can ever activate their own upload', async (t) => {
  const w = await createWorld(t);
  const { imageId } = await w.upload('A');
  w.state.images[0].status = 'pending';
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'A' })).status, 404);
  await assert.rejects(() => w.store.getByIds([imageId], { userId: 'user-A', action: 'use_in_chat' }), { code: 'IMAGE_NOT_FOUND' });
  assert.equal(await w.imageRepository.activateUploads({ ownerUserId: 'user-B', imageIds: [imageId] }), 0, 'another user cannot activate it');
  assert.equal(w.state.images[0].status, 'pending');
  assert.equal(await w.imageRepository.activateUploads({ ownerUserId: 'user-A', imageIds: [imageId] }), 1);
  assert.equal((await w.call('GET', `/api/uploads/images/${imageId}`, { as: 'A' })).status, 200);
});
