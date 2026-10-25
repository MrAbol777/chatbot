const express = require('express');
const { maskPhoneNumber } = require('../admin/common/auth');
const { CATEGORIES, STATUSES } = require('./support.repository');

const categoryLabels = {
  technical: 'خطای فنی',
  account: 'حساب کاربری',
  billing: 'اعتبار و پرداخت',
  suggestion: 'پیشنهاد',
  other: 'موضوع دیگر'
};

const sendError = (res, error) => {
  const messages = {
    SUBJECT_REQUIRED: 'موضوع درخواست را وارد کنید.',
    MESSAGE_REQUIRED: 'متن پیام را وارد کنید.',
    TICKET_NOT_FOUND: 'درخواست پیدا نشد یا دیگر در دسترس نیست.',
    INVALID_STATUS: 'وضعیت درخواست معتبر نیست.',
    TICKET_RATE_LIMITED: 'تعداد درخواست‌های جدید شما در یک ساعت گذشته به سقف مجاز رسیده است. لطفاً بعداً دوباره تلاش کنید.',
    MESSAGE_RATE_LIMITED: 'تعداد پیام‌های شما در یک ساعت گذشته به سقف مجاز رسیده است. لطفاً بعداً دوباره تلاش کنید.',
    TOO_MANY_OPEN_TICKETS: 'تعداد درخواست‌های باز شما به سقف مجاز رسیده است. پس از بسته شدن درخواست‌های قبلی، درخواست جدید ثبت کنید.',
    BURST_RATE_LIMITED: 'تعداد درخواست‌های شما بیش از حد مجاز است. کمی صبر کنید و دوباره تلاش کنید.'
  };
  const message = messages[error?.message] || 'عملیات پشتیبانی انجام نشد.';
  const status = error?.message === 'TICKET_NOT_FOUND' ? 404 : RATE_LIMIT_ERRORS.has(error?.message) ? 429 : 400;
  return res.status(status).json({ error: error?.message || 'SUPPORT_FAILED', message });
};

const RATE_LIMIT_ERRORS = new Set(['TICKET_RATE_LIMITED', 'MESSAGE_RATE_LIMITED', 'TOO_MANY_OPEN_TICKETS', 'BURST_RATE_LIMITED']);
const SESSION_EXPIRED_MESSAGE = 'نشست شما منقضی شده؛ دوباره وارد شوید.';

// Same semantics as createRequirePrincipal, but 401s always carry a Persian message (support routes only).
function createRequireSupportPrincipal(principalResolver) {
  return async (req, res, next) => {
    try {
      const resolution = await principalResolver.resolve(req);
      if (resolution.error) {
        return res.status(401).json({ success: false, error: resolution.error, message: SESSION_EXPIRED_MESSAGE });
      }
      if (!resolution.principal) {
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

// Small in-process per-user burst limiter for write endpoints (hourly quotas live in the repository/DB).
function createBurstLimiter({ windowMs = 60_000, max = 12, clock = Date.now } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const key = String(req.authPrincipal?.userId || req.ip);
    const t = clock();
    const recent = (hits.get(key) || []).filter((time) => t - time < windowMs);
    if (recent.length >= max) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      return sendError(res, new Error('BURST_RATE_LIMITED'));
    }
    recent.push(t);
    hits.set(key, recent);
    if (hits.size > 5000) {
      for (const [k, v] of hits) if (!v.some((time) => t - time < windowMs)) hits.delete(k);
    }
    return next();
  };
}

// 64kb body parsing for /api/support only; mounted before the global 10mb parser (which skips already-parsed bodies).
function createSupportBodyParser() {
  return [
    express.json({ limit: '64kb' }),
    express.urlencoded({ extended: false, limit: '64kb' }),
    (err, _req, res, next) => {
      if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'PAYLOAD_TOO_LARGE', message: 'حجم درخواست بیش از حد مجاز است.' });
      if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'INVALID_JSON', message: 'درخواست نامعتبر است.' });
      return next(err);
    }
  ];
}

const mapAdminItem = (item, role) => ({
  ...item,
  userPhone: maskPhoneNumber(item.userPhone, role)
});

function createSupportUserRouter({ principalResolver, repository, burstLimiter = createBurstLimiter() }) {
  const router = express.Router();
  const requirePrincipal = createRequireSupportPrincipal(principalResolver);

  router.get('/api/support', requirePrincipal, async (req, res, next) => {
    try {
      return res.json({ items: await repository.listForUser(req.authPrincipal.userId) });
    } catch (error) { return next(error); }
  });

  router.post('/api/support', requirePrincipal, burstLimiter, async (req, res, next) => {
    try {
      const item = await repository.createTicket({
        userId: req.authPrincipal.userId,
        subject: req.body?.subject,
        category: req.body?.category,
        message: req.body?.message,
        context: req.body?.context
      });
      return res.status(201).json({ item });
    } catch (error) {
      if (['SUBJECT_REQUIRED', 'MESSAGE_REQUIRED', 'USER_REQUIRED', 'TICKET_RATE_LIMITED', 'MESSAGE_RATE_LIMITED', 'TOO_MANY_OPEN_TICKETS'].includes(error?.message)) return sendError(res, error);
      return next(error);
    }
  });

  router.get('/api/support/:id', requirePrincipal, async (req, res, next) => {
    try {
      const item = await repository.getForUser(req.params.id, req.authPrincipal.userId);
      return item ? res.json({ item }) : res.status(404).json({ error: 'TICKET_NOT_FOUND', message: 'درخواست پیدا نشد.' });
    } catch (error) { return next(error); }
  });

  router.post('/api/support/:id/messages', requirePrincipal, burstLimiter, async (req, res, next) => {
    try {
      return res.status(201).json({ item: await repository.addUserMessage(req.params.id, req.authPrincipal.userId, req.body?.body) });
    } catch (error) {
      if (['TICKET_NOT_FOUND', 'MESSAGE_REQUIRED', 'MESSAGE_RATE_LIMITED'].includes(error?.message)) return sendError(res, error);
      return next(error);
    }
  });

  return router;
}

function createSupportAdminRouter({ requireAdminAuth, requireAdminRole, repository, appendAudit }) {
  const router = express.Router();
  const guard = [requireAdminAuth, requireAdminRole];

  router.get('/support', guard, async (req, res, next) => {
    try {
      const result = await repository.listForAdmin({ status: req.query.status, query: req.query.q, page: req.query.page, pageSize: req.query.pageSize });
      return res.json({ ...result, items: result.items.map((item) => mapAdminItem(item, req.admin?.role)) });
    } catch (error) { return next(error); }
  });

  router.get('/support/:id', guard, async (req, res, next) => {
    try {
      const item = await repository.getForAdmin(req.params.id);
      return item ? res.json({ item: mapAdminItem(item, req.admin?.role) }) : res.status(404).json({ error: 'TICKET_NOT_FOUND', message: 'درخواست پیدا نشد.' });
    } catch (error) { return next(error); }
  });

  router.post('/support/:id/messages', guard, async (req, res, next) => {
    try {
      const item = await repository.addAdminMessage(req.params.id, req.admin?.username, req.body?.body, req.body?.isInternal === true);
      await appendAudit({ adminUsername: req.admin?.username, action: 'support_message_created', target: req.params.id, details: { isInternal: req.body?.isInternal === true } });
      return res.status(201).json({ item: mapAdminItem(item, req.admin?.role) });
    } catch (error) {
      if (['TICKET_NOT_FOUND', 'MESSAGE_REQUIRED'].includes(error?.message)) return sendError(res, error);
      return next(error);
    }
  });

  router.patch('/support/:id', guard, async (req, res, next) => {
    try {
      const item = await repository.updateStatus(req.params.id, req.admin?.username, req.body?.status);
      await appendAudit({ adminUsername: req.admin?.username, action: 'support_ticket_status_updated', target: req.params.id, details: { status: req.body?.status } });
      return res.json({ item: mapAdminItem(item, req.admin?.role) });
    } catch (error) {
      if (['TICKET_NOT_FOUND', 'INVALID_STATUS'].includes(error?.message)) return sendError(res, error);
      return next(error);
    }
  });

  return router;
}

module.exports = { createSupportBodyParser, createBurstLimiter, createRequireSupportPrincipal, createSupportUserRouter, createSupportAdminRouter, categoryLabels, CATEGORIES, STATUSES };
