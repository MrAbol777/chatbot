'use strict';

const crypto = require('node:crypto');

// Short-lived, stateless session tokens.
//
// Royanik's server proves who the student is and which tab they are in; Danoa
// signs that into a token the chat page then presents. The token carries no
// secret of the student, only the two ids the tools are bound to. It is
// HMAC-SHA256 signed (compact "payload.signature", both base64url).

const VERSION = 1;
const b64 = (buffer) => Buffer.from(buffer).toString('base64url');

class AssistantSessionError extends Error {
  constructor(code) {
    super(code);
    this.name = 'AssistantSessionError';
    this.code = code;
  }
}

function createSessionTokens({ secret, now = () => Date.now(), randomId = () => crypto.randomUUID() } = {}) {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new AssistantSessionError('SESSION_SECRET_TOO_SHORT');
  }
  const sign = (body) => crypto.createHmac('sha256', secret).update(body).digest();

  function issue({ userKey, editorId, ttlSeconds }) {
    if (typeof userKey !== 'string' || !userKey || userKey.length > 200) throw new AssistantSessionError('INVALID_USER_KEY');
    if (typeof editorId !== 'string' || !editorId || editorId.length > 64) throw new AssistantSessionError('INVALID_EDITOR_ID');
    const issuedAt = Math.floor(now() / 1000);
    const payload = { v: VERSION, sub: userKey, ed: editorId, iat: issuedAt, exp: issuedAt + ttlSeconds, jti: randomId() };
    const body = b64(JSON.stringify(payload));
    return { token: `${body}.${b64(sign(body))}`, expiresAt: new Date(payload.exp * 1000).toISOString(), jti: payload.jti };
  }

  // Returns { userKey, editorId, expiresAt, jti } or throws AssistantSessionError.
  function verify(token) {
    if (typeof token !== 'string' || token.length > 2048) throw new AssistantSessionError('TOKEN_INVALID');
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new AssistantSessionError('TOKEN_INVALID');
    const given = Buffer.from(parts[1], 'base64url');
    const expected = sign(parts[0]);
    // Equal length first: timingSafeEqual throws on a mismatch.
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new AssistantSessionError('TOKEN_INVALID');
    let payload;
    try {
      payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    } catch (_error) {
      throw new AssistantSessionError('TOKEN_INVALID');
    }
    if (!payload || payload.v !== VERSION || typeof payload.sub !== 'string' || typeof payload.ed !== 'string' || !Number.isFinite(payload.exp)) {
      throw new AssistantSessionError('TOKEN_INVALID');
    }
    if (Math.floor(now() / 1000) >= payload.exp) throw new AssistantSessionError('TOKEN_EXPIRED');
    return { userKey: payload.sub, editorId: payload.ed, expiresAt: new Date(payload.exp * 1000).toISOString(), jti: payload.jti };
  }

  return { issue, verify };
}

module.exports = { createSessionTokens, AssistantSessionError };
