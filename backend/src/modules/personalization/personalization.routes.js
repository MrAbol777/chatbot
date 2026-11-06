const express = require('express');
const { PersonalizationError } = require('./personalization.service');

const SESSION_EXPIRED_MESSAGE = 'نشست شما منقضی شده؛ دوباره وارد شوید.';

function createRequirePrincipal(principalResolver) {
  return async (req, res, next) => {
    try {
      const resolution = await principalResolver.resolve(req);
      if (resolution.error) {
        return res.status(401).json({ success: false, error: resolution.error, message: SESSION_EXPIRED_MESSAGE });
      }
      if (!resolution.principal?.userId) {
        return res.status(401).json({
          success: false,
          error: 'AUTHENTICATION_REQUIRED',
          message: 'برای استفاده از این بخش وارد حساب کاربری شوید.'
        });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

// Small per-user write limiter; personalization writes are rare and cheap.
function createWriteLimiter({ windowMs = 60_000, max = 30, clock = Date.now } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const key = String(req.authPrincipal?.userId || req.ip);
    const now = clock();
    const recent = (hits.get(key) || []).filter((time) => now - time < windowMs);
    if (recent.length >= max) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: 'RATE_LIMITED', message: 'کمی صبر کن و دوباره تلاش کن.' });
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) {
      for (const [k, v] of hits) if (!v.some((time) => now - time < windowMs)) hits.delete(k);
    }
    return next();
  };
}

function createPersonalizationBodyParser() {
  return [
    express.json({ limit: '16kb' }),
    (err, _req, res, next) => {
      if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'PAYLOAD_TOO_LARGE', message: 'حجم درخواست بیش از حد مجاز است.' });
      if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'INVALID_JSON', message: 'درخواست نامعتبر است.' });
      return next(err);
    }
  ];
}

function createPersonalizationRouter({ principalResolver, service, writeLimiter = createWriteLimiter() }) {
  const router = express.Router();
  const requirePrincipal = createRequirePrincipal(principalResolver);
  const userIdOf = (req) => req.authPrincipal?.userId || req.principal?.userId;

  const handle = (fn) => async (req, res, next) => {
    try {
      return await fn(req, res);
    } catch (error) {
      if (error instanceof PersonalizationError) {
        return res.status(error.status).json({ error: error.code, message: error.userMessage });
      }
      return next(error);
    }
  };

  router.get('/api/personalization', requirePrincipal, handle(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    return res.json(await service.getForUser(userIdOf(req)));
  }));

  router.put('/api/personalization', requirePrincipal, writeLimiter, handle(async (req, res) => {
    return res.json(await service.update(userIdOf(req), req.body || {}));
  }));

  router.post('/api/personalization/memories', requirePrincipal, writeLimiter, handle(async (req, res) => {
    const memories = await service.addMemory(userIdOf(req), req.body?.content);
    return res.status(201).json({ memories });
  }));

  router.delete('/api/personalization/memories/:id', requirePrincipal, writeLimiter, handle(async (req, res) => {
    return res.json({ memories: await service.removeMemory(userIdOf(req), req.params.id) });
  }));

  router.delete('/api/personalization/memories', requirePrincipal, writeLimiter, handle(async (req, res) => {
    await service.clearMemories(userIdOf(req));
    return res.json({ memories: [] });
  }));

  router.put('/api/personalization/auto-summary', requirePrincipal, writeLimiter, handle(async (req, res) => {
    return res.json(await service.editAutoSummary(userIdOf(req), req.body?.text));
  }));

  router.delete('/api/personalization/auto-summary', requirePrincipal, writeLimiter, handle(async (req, res) => {
    return res.json(await service.deleteAutoSummary(userIdOf(req)));
  }));

  router.post('/api/personalization/auto-summary/restore', requirePrincipal, writeLimiter, handle(async (req, res) => {
    return res.json(await service.restoreAutoSummary(userIdOf(req)));
  }));

  router.delete('/api/personalization/learned', requirePrincipal, writeLimiter, handle(async (req, res) => {
    await service.forgetEverythingLearned(userIdOf(req));
    return res.json(await service.getForUser(userIdOf(req)));
  }));

  return router;
}

module.exports = { createPersonalizationRouter, createPersonalizationBodyParser, createWriteLimiter };
