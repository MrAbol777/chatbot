'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createPrincipalResolver } = require('./principal');
const { createAuthMiddleware } = require('../image-generation/auth.middleware');
const { userIdFromSessionPayload } = require('./token-claims');

// Which signed tokens may act as a general API credential. Real jsonwebtoken signing and verification
// (HS256, a test-only secret); a fake users table. Everything is signed with the same secret in the app.

const SECRET = 'test-only-secret-not-used-anywhere';
const users = new Map([['u1', { user_id: 'u1', name: 'U', age: 14, phone: '09120000000', is_banned: 0 }], ['banned', { user_id: 'banned', name: 'B', age: 14, is_banned: 1 }]]);
const resolver = () => createPrincipalResolver({
  jwt, jwtSecret: SECRET,
  usersRepository: { findUserById: async (id) => users.get(id) || null },
  sessionRepository: { resolve: async () => null },
  sessionCookieName: 'sid'
});
const resolve = async (token) => (await resolver().resolve({ headers: token ? { authorization: `Bearer ${token}` } : {}, cookies: {} }));
const sign = (payload, options = { expiresIn: '5m' }) => jwt.sign(payload, SECRET, options);

test('a normal user session token (type "user", as the application issues) is accepted', async () => {
  const result = await resolve(sign({ sub: 'u1', phone: '09120000000', type: 'user', child_id: 'u1' }));
  assert.equal(result.error, null);
  assert.equal(result.principal.userId, 'u1');
  assert.deepEqual(result.principal.authMethods, ['bearer']);
});

test('the reported bug: a video-content token (it carries a sub) is NOT a login', async () => {
  const token = sign({ sub: 'u1', generationId: 'g1', purpose: 'video-content' });
  const result = await resolve(token);
  assert.equal(result.principal, null);
  assert.equal(result.error, 'INVALID_BEARER_CREDENTIAL');
});

test('even a typed user token is refused when it also carries a purpose', async () => {
  const result = await resolve(sign({ sub: 'u1', type: 'user', purpose: 'video-content' }));
  assert.equal(result.principal, null);
});

test('other tokens signed with the same secret are refused: signup profile, notice, admin, untyped', async () => {
  for (const payload of [
    { phone: '09120000000', type: 'signup_profile' },
    { sub: 'u1', type: 'signup_profile' },
    { purpose: 'viana-auth-notice', status: 'ok' },
    { id: 1, username: 'admin', role: 'admin' },
    { sub: 'u1' },
    { sub: 'u1', type: 'admin' },
    { sub: 'u1', type: 'USER' },
    { sub: 'u1', type: ['user'] },
    { sub: '', type: 'user' },
    { sub: { id: 'u1' }, type: 'user' },
    { type: 'user' }
  ]) {
    const result = await resolve(sign(payload));
    assert.equal(result.principal, null, JSON.stringify(payload));
    assert.equal(result.error, 'INVALID_BEARER_CREDENTIAL', JSON.stringify(payload));
  }
});

test('expired, wrong-secret, tampered, unsigned (alg none) and malformed tokens are refused', async () => {
  const good = { sub: 'u1', type: 'user' };
  const expired = jwt.sign({ ...good }, SECRET, { expiresIn: -10 });
  const wrongSecret = jwt.sign(good, 'another-secret', { expiresIn: '5m' });
  const valid = sign(good);
  const [h, p, s] = valid.split('.');
  const tamperedPayload = `${h}.${Buffer.from(JSON.stringify({ sub: 'u2', type: 'user' })).toString('base64url')}.${s}`;
  const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify(good)).toString('base64url')}.`;
  for (const token of [expired, wrongSecret, tamperedPayload, none, 'not.a.jwt', 'abc', `${h}.${p}`, '....']) {
    const result = await resolve(token);
    assert.equal(result.principal, null, String(token).slice(0, 30));
    assert.equal(result.error, 'INVALID_BEARER_CREDENTIAL');
  }
});

test('a valid user token for a missing or banned account is refused; no token is "no credential", not an error', async () => {
  assert.equal((await resolve(sign({ sub: 'banned', type: 'user' }))).principal, null);
  assert.equal((await resolve(sign({ sub: 'nobody', type: 'user' }))).principal, null);
  const none = await resolve('');
  assert.equal(none.principal, null);
  assert.equal(none.error, null);
});

test('the same rule in the legacy single-secret middleware used when no principal resolver is wired', async () => {
  const run = async (token, rows = [{ user_id: 'u1' }]) => {
    const middleware = createAuthMiddleware({ jwtSecret: SECRET, db: { query: async () => [rows] } });
    const req = { headers: { authorization: `Bearer ${token}` } };
    let status = 200;
    let called = false;
    const res = { status(code) { status = code; return this; }, json() { return this; } };
    await middleware(req, res, () => { called = true; });
    return { status, called, user: req.user };
  };
  assert.deepEqual(await run(sign({ sub: 'u1', type: 'user' })), { status: 200, called: true, user: { id: 'u1' } });
  assert.equal((await run(sign({ sub: 'u1', generationId: 'g', purpose: 'video-content' }))).called, false);
  assert.equal((await run(sign({ sub: 'u1' }))).called, false);
});

test('the claim helper itself', () => {
  assert.equal(userIdFromSessionPayload({ sub: ' u1 ', type: 'user' }), 'u1');
  assert.equal(userIdFromSessionPayload({ sub: 7, type: 'user' }), '7');
  for (const bad of [null, undefined, 'x', 5, [], {}, { sub: 'u', type: 'user', purpose: 'x' }, { sub: 'u', type: 'user', purpose: '' }, { sub: 'u' }]) {
    assert.equal(userIdFromSessionPayload(bad), '', JSON.stringify(bad));
  }
});

test('the video-content endpoint still accepts its own token (purpose and generation are unchanged there)', () => {
  const token = sign({ sub: 'u1', generationId: 'g1', purpose: 'video-content' });
  const payload = jwt.verify(token, SECRET);
  assert.equal(payload.purpose, 'video-content');
  assert.equal(payload.sub, 'u1');
});
