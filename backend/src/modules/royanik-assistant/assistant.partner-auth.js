'use strict';

const crypto = require('node:crypto');

// Bearer-key check for Royanik's server. Keys are compared as SHA-256 digests
// in constant time, so neither length nor content leaks through timing.

const digest = (value) => crypto.createHash('sha256').update(String(value)).digest();

function readBearer(req) {
  const header = String(req.headers?.authorization || '');
  const match = header.match(/^Bearer\s+(\S{1,512})$/i);
  return match ? match[1] : '';
}

function createPartnerAuth({ keys }) {
  const digests = keys.map(digest);
  const isValid = (candidate) => {
    if (!candidate) return false;
    const given = digest(candidate);
    // Check every key so the work done does not depend on which one matched.
    let ok = false;
    for (const known of digests) ok = crypto.timingSafeEqual(given, known) || ok;
    return ok;
  };
  const middleware = (req, res, next) => {
    if (!isValid(readBearer(req))) {
      res.set('WWW-Authenticate', 'Bearer');
      return res.status(401).json({ error: { code: 'PARTNER_AUTH_REQUIRED', message: 'A valid partner key is required.' } });
    }
    return next();
  };
  return { middleware, isValid, readBearer };
}

module.exports = { createPartnerAuth, readBearer };
