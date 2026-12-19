'use strict';

// The assistant page (/embed/royanik) lives inside Royanik's frame. helmet's
// default `X-Frame-Options: SAMEORIGIN` would block that, so this route alone
// swaps it for a CSP `frame-ancestors` list. Every other page keeps helmet's
// protection. With no ancestors configured nothing changes and the page
// cannot be framed by anyone else.

const EMBED_PATHS = new Set(['/embed/royanik', '/embed/royanik/']);

const isBareOrigin = (value) => {
  try {
    const url = new URL(value);
    if (url.origin !== value) return false;
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  } catch (_error) {
    return false;
  }
};

function createRoyanikEmbedHeaders({ enabled, embedAncestors = [] } = {}, logger = console) {
  const valid = embedAncestors.filter(isBareOrigin);
  const rejected = embedAncestors.filter((origin) => !isBareOrigin(origin));
  if (rejected.length) logger.warn?.('ROYANIK_ASSISTANT', 'embed_ancestor_ignored', { count: rejected.length });
  if (!enabled || valid.length === 0) return (_req, _res, next) => next();

  const policy = `frame-ancestors 'self' ${valid.join(' ')}`;
  return (req, res, next) => {
    if (EMBED_PATHS.has(req.path)) {
      res.removeHeader('X-Frame-Options');
      res.setHeader('Content-Security-Policy', policy);
      res.setHeader('Referrer-Policy', 'no-referrer');
      // helmet's default is same-origin, which would stop a cross-origin isolated
      // (COEP) host page from loading this document at all.
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  };
}

module.exports = { createRoyanikEmbedHeaders, isBareOrigin };
