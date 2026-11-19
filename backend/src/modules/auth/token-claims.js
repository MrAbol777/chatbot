'use strict';

// Which signed tokens may act as a general API credential (a user session token).
//
// Everything in the application is signed with the same secret: user session tokens, signup
// profile tokens, video-content tokens, Viana notice tokens, local-development tokens. A token
// is therefore accepted as a user principal only when it says so itself:
//   type === 'user'   (every session token the application issues carries it: auth.service.js
//                      createToken x2 and local-development.routes.js)
//   no 'purpose'      (purpose marks a token made for ONE job, e.g. 'video-content'; such a token
//                      never doubles as a login even if it carries a `sub`)
//   a non-empty `sub` (the account id)
// Anything else is refused as if the token were invalid.

const userIdFromSessionPayload = (payload) => {
  if (!payload || typeof payload !== 'object') return '';
  if (payload.type !== 'user') return '';
  if (payload.purpose !== undefined && payload.purpose !== null) return '';
  const sub = typeof payload.sub === 'string' || typeof payload.sub === 'number' ? String(payload.sub).trim() : '';
  return sub;
};

module.exports = { userIdFromSessionPayload };
