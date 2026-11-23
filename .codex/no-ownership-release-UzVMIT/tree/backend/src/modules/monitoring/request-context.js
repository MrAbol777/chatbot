'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const { normalizeRoute } = require('./request-metrics.middleware');

const storage = new AsyncLocalStorage();

// Keeps the live req/res reachable from any async code running inside a
// request, so error logging can attach requestId and userId without every
// call site passing them. userId is read lazily because auth runs later.
function createRequestContextMiddleware() {
  return (req, res, next) => storage.run({ req, res }, next);
}

function getRequestContext() {
  const store = storage.getStore();
  if (!store) return null;
  const { req, res } = store;
  return {
    requestId: res?.locals?.requestId ? String(res.locals.requestId) : null,
    userId: req?.user?.id ? String(req.user.id) : null,
    method: req?.method || null,
    route: req ? normalizeRoute(req) : null
  };
}

module.exports = { createRequestContextMiddleware, getRequestContext };
