const express = require('express');
const { maskPhoneNumber, createRequireAdminRole } = require('../admin/common/auth');
const { CATEGORIES, STATUSES } = require('./support.repository');
const {
  SupportAdminRepository, parseListFilters, normalizeTicketChanges, parseExpectedVersion
} = require('./support.admin.repository');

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

// ---- Admin side ----
const ADMIN_ERRORS = Object.freeze({
  TICKET_NOT_FOUND: [404, 'درخواست پیدا نشد یا دیگر در دسترس نیست.'],
  TEMPLATE_NOT_FOUND: [404, 'پاسخ آماده پیدا نشد.'],
  TICKET_CONFLICT: [409, 'این درخواست در همین حین تغییر کرده است. صفحه را تازه کنید و دوباره تلاش کنید.'],
  MESSAGE_REQUIRED: [400, 'متن پیام را وارد کنید.'],
  MESSAGE_TOO_LONG: [400, 'متن پیام نباید بیشتر از ۱۰٬۰۰۰ نویسه باشد.'],
  INVALID_STATUS: [400, 'وضعیت درخواست معتبر نیست.'],
  INVALID_PRIORITY: [400, 'اولویت انتخاب‌شده معتبر نیست.'],
  INVALID_CATEGORY: [400, 'دسته‌بندی انتخاب‌شده معتبر نیست.'],
  INVALID_ASSIGNEE: [400, 'نام کاربری مسئول معتبر نیست.'],
  ASSIGNEE_NOT_FOUND: [400, 'مدیری با این نام کاربری پیدا نشد.'],
  NO_CHANGES: [400, 'تغییری برای ذخیره ارسال نشده است.'],
  INVALID_VERSION: [400, 'نسخه‌ی درخواست معتبر نیست؛ صفحه را تازه کنید.'],
  INVALID_IDS: [400, 'فهرست درخواست‌های انتخاب‌شده معتبر نیست (حداکثر ۱۰۰ مورد).'],
  INVALID_BULK_ACTION: [400, 'عملیات گروهی معتبر نیست.'],
  TEMPLATE_TITLE_REQUIRED: [400, 'عنوان پاسخ آماده را وارد کنید.'],
  TEMPLATE_TITLE_TOO_LONG: [400, 'عنوان پاسخ آماده نباید بیشتر از ۱۲۰ نویسه باشد.'],
  TEMPLATE_BODY_REQUIRED: [400, 'متن پاسخ آماده را وارد کنید.'],
  TEMPLATE_BODY_TOO_LONG: [400, 'متن پاسخ آماده نباید بیشتر از ۱۰٬۰۰۰ نویسه باشد.'],
  TEMPLATE_LIMIT_REACHED: [400, 'تعداد پاسخ‌های آماده به سقف مجاز رسیده است.']
});

const sendAdminError = (res, error, next) => {
  const entry = ADMIN_ERRORS[error?.message];
  if (!entry) return next(error);
  return res.status(entry[0]).json({ error: error.message, message: entry[1] });
};

// List rows and detail never carry a full phone; reveal is a separate, role-gated and audited call.
const PHONE_REVEAL_ROLES = new Set(['superadmin', 'admin']);
const maskForList = (phone) => maskPhoneNumber(phone, 'support');
const canRevealPhone = (role) => PHONE_REVEAL_ROLES.has(String(role || '').trim().toLowerCase());
const toAdminItem = (item, role) => item && ({ ...item, userPhone: maskForList(item.userPhone), canRevealPhone: canRevealPhone(role) });

function createSupportAdminRouter({ requireAdminAuth, requireAdminRole, repository, adminRepository, appendAudit, exportRoleGuard, sensitiveLimiter }) {
  const router = express.Router();
  const guard = [requireAdminAuth, requireAdminRole];
  const repo = adminRepository || (repository instanceof SupportAdminRepository ? repository : new SupportAdminRepository(repository?.db));
  const exportGuard = exportRoleGuard || createRequireAdminRole(['admin']);
  const limitSensitive = sensitiveLimiter || ((_req, _res, next) => next());
  const audit = async (req, action, target, details = {}) => {
    try {
      await appendAudit?.({ adminUsername: req.admin?.username, action, target, details });
    } catch { /* audit failures must not undo a committed change */ }
  };
  const username = (req) => String(req.admin?.username || '');

  router.get('/support', guard, async (req, res, next) => {
    try {
      const filters = parseListFilters(req.query, username(req));
      const result = await repo.listTickets(filters);
      return res.json({ ...result, items: result.items.map((item) => toAdminItem(item, req.admin?.role)) });
    } catch (error) { return next(error); }
  });

  router.get('/support/stats', guard, async (req, res, next) => {
    try {
      return res.json({ stats: await repo.getStats(username(req)) });
    } catch (error) { return next(error); }
  });

  router.get('/support/admins', guard, async (req, res, next) => {
    try {
      return res.json({ items: await repo.listAssignableAdmins(), me: username(req) });
    } catch (error) { return next(error); }
  });

  router.get('/support/export.csv', guard, exportGuard, limitSensitive, async (req, res, next) => {
    try {
      const filters = parseListFilters(req.query, username(req));
      const items = await repo.exportTickets(filters);
      await audit(req, 'support_tickets_exported', null, { rows: items.length });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="support-tickets.csv"');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(SupportAdminRepository.toCsv(items, maskForList));
    } catch (error) { return next(error); }
  });

  router.post('/support/bulk', guard, async (req, res, next) => {
    try {
      const result = await repo.bulkUpdate(req.body?.ids, username(req), req.body?.action, req.body?.value);
      await audit(req, 'support_tickets_bulk_updated', null, {
        action: req.body?.action, updated: result.updated.length, failed: result.failed.length, changes: result.changes
      });
      return res.json({ updated: result.updated, unchanged: result.unchanged, failed: result.failed });
    } catch (error) { return sendAdminError(res, error, next); }
  });

  router.get('/support/templates', guard, async (_req, res, next) => {
    try {
      return res.json({ items: await repo.listTemplates() });
    } catch (error) { return next(error); }
  });

  router.post('/support/templates', guard, async (req, res, next) => {
    try {
      const item = await repo.createTemplate(req.body || {}, username(req));
      await audit(req, 'support_template_created', item?.id);
      return res.status(201).json({ item });
    } catch (error) { return sendAdminError(res, error, next); }
  });

  router.patch('/support/templates/:templateId', guard, async (req, res, next) => {
    try {
      const item = await repo.updateTemplate(req.params.templateId, req.body || {});
      await audit(req, 'support_template_updated', req.params.templateId);
      return res.json({ item });
    } catch (error) { return sendAdminError(res, error, next); }
  });

  router.delete('/support/templates/:templateId', guard, async (req, res, next) => {
    try {
      await repo.deleteTemplate(req.params.templateId);
      await audit(req, 'support_template_deleted', req.params.templateId);
      return res.json({ success: true });
    } catch (error) { return sendAdminError(res, error, next); }
  });

  router.get('/support/:id', guard, async (req, res, next) => {
    try {
      const item = await repo.getTicketDetail(req.params.id);
      return item ? res.json({ item: toAdminItem(item, req.admin?.role) }) : sendAdminError(res, new Error('TICKET_NOT_FOUND'), next);
    } catch (error) { return next(error); }
  });

  router.get('/support/:id/phone', guard, limitSensitive, async (req, res, next) => {
    try {
      if (!canRevealPhone(req.admin?.role)) {
        return res.status(403).json({ error: 'INSUFFICIENT_PERMISSIONS', message: 'سطح دسترسی شما برای مشاهده‌ی شماره‌ی کامل کافی نیست.' });
      }
      const result = await repo.getTicketPhone(req.params.id);
      if (!result) return sendAdminError(res, new Error('TICKET_NOT_FOUND'), next);
      await audit(req, 'support_user_phone_revealed', req.params.id);
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ phone: result.phone });
    } catch (error) { return next(error); }
  });

  router.post('/support/:id/messages', guard, async (req, res, next) => {
    try {
      const isInternal = req.body?.isInternal === true;
      const item = await repo.addReply(req.params.id, username(req), {
        body: req.body?.body,
        isInternal,
        nextStatus: req.body?.nextStatus,
        expectedUpdatedAt: parseExpectedVersion(req.body?.expectedUpdatedAt)
      });
      await audit(req, 'support_message_created', req.params.id, { isInternal, nextStatus: isInternal ? null : (req.body?.nextStatus || 'waiting_user') });
      return res.status(201).json({ item: toAdminItem(item, req.admin?.role) });
    } catch (error) { return sendAdminError(res, error, next); }
  });

  router.patch('/support/:id', guard, async (req, res, next) => {
    try {
      const changes = normalizeTicketChanges(req.body || {}, username(req));
      const result = await repo.updateTicket(req.params.id, username(req), changes, {
        expectedUpdatedAt: parseExpectedVersion(req.body?.expectedUpdatedAt)
      });
      if (result.changed) await audit(req, 'support_ticket_updated', req.params.id, { changes });
      return res.json({ item: toAdminItem(result.item, req.admin?.role), changed: result.changed });
    } catch (error) { return sendAdminError(res, error, next); }
  });

  return router;
}

module.exports = { createSupportBodyParser, createBurstLimiter, createRequireSupportPrincipal, createSupportUserRouter, createSupportAdminRouter, categoryLabels, CATEGORIES, STATUSES };
