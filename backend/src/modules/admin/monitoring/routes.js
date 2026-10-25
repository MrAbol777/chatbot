'use strict';

const express = require('express');
const { normalizeRange } = require('./user-timeline.service');
const { ADMIN_ROLES, createAdminActionLimiter, createRequireAdminRole } = require('../common/auth');

function createMonitoringRouter({
  monitoringService,
  errorGroupsService = null,
  userTimelineService = null,
  requireAdminAuth,
  appendAudit = null,
  requireWriteRole = createRequireAdminRole([ADMIN_ROLES.ADMIN, ADMIN_ROLES.DEVELOPER]),
  requireTimelineRole = createRequireAdminRole([ADMIN_ROLES.ADMIN, ADMIN_ROLES.SUPPORT]),
  timelineLimiter = createAdminActionLimiter({ windowMs: 60 * 1000, max: 120 }),
  writeLimiter = createAdminActionLimiter({ windowMs: 60 * 1000, max: 60 })
}) {
  const router = express.Router();

  router.get('/monitoring/overview', requireAdminAuth, async (req, res) => {
    try {
      const payload = await monitoringService.getOverview({ range: req.query.range });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.json(payload);
    } catch (error) {
      console.error('[monitoring] overview failed', {
        code: error?.code || 'MONITORING_OVERVIEW_FAILED',
        message: error instanceof Error ? error.message : String(error)
      });
      return res.status(500).json({
        error: 'MONITORING_OVERVIEW_FAILED',
        message: 'دریافت اطلاعات مرکز پایش انجام نشد.'
      });
    }
  });

  // Known validation/not-found errors carry a statusCode; everything else is logged and masked.
  const respondError = (res, error, fallbackCode, fallbackMessage) => {
    if (error?.statusCode && error.statusCode < 500) {
      return res.status(error.statusCode).json({ error: error.code });
    }
    console.error('[monitoring] error groups failed', {
      code: error?.code || fallbackCode,
      message: error instanceof Error ? error.message : String(error)
    });
    return res.status(500).json({ error: fallbackCode, message: fallbackMessage });
  };

  router.get('/monitoring/error-groups', requireAdminAuth, async (req, res) => {
    try {
      const payload = await errorGroupsService.listGroups({
        range: req.query.range,
        status: req.query.status,
        q: typeof req.query.q === 'string' ? req.query.q : ''
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.json(payload);
    } catch (error) {
      return respondError(res, error, 'ERROR_GROUPS_FAILED', 'دریافت گروه‌های خطا انجام نشد.');
    }
  });

  router.get('/monitoring/error-groups/:fingerprint', requireAdminAuth, async (req, res) => {
    try {
      const payload = await errorGroupsService.getGroup({
        fingerprint: req.params.fingerprint,
        range: req.query.range,
        limit: req.query.limit
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.json(payload);
    } catch (error) {
      return respondError(res, error, 'ERROR_GROUP_FAILED', 'دریافت جزئیات گروه خطا انجام نشد.');
    }
  });

  router.post('/monitoring/error-groups/:fingerprint/status', requireAdminAuth, requireWriteRole, writeLimiter, async (req, res) => {
    try {
      const result = await errorGroupsService.setStatus({
        fingerprint: req.params.fingerprint,
        status: req.body?.status,
        adminUsername: req.admin?.username
      });
      if (typeof appendAudit === 'function') {
        await appendAudit({
          adminUsername: req.admin?.username,
          action: 'error_group.status',
          target: result.fingerprint,
          details: result.status
        });
      }
      return res.json(result);
    } catch (error) {
      return respondError(res, error, 'ERROR_GROUP_STATUS_FAILED', 'تغییر وضعیت گروه خطا انجام نشد.');
    }
  });

  if (userTimelineService) {
    router.get('/monitoring/users', requireAdminAuth, requireTimelineRole, async (req, res) => {
      try {
        const payload = await userTimelineService.listUsers({
          q: typeof req.query.q === 'string' ? req.query.q : '',
          filter: req.query.filter,
          limit: req.query.limit,
          offset: req.query.offset
        });
        res.setHeader('Cache-Control', 'private, no-store');
        return res.json(payload);
      } catch (error) {
        return respondError(res, error, 'MONITORING_USERS_FAILED', 'دریافت فهرست کاربران انجام نشد.');
      }
    });

    router.get('/monitoring/users/:userId/timeline', requireAdminAuth, requireTimelineRole, timelineLimiter, async (req, res) => {
      try {
        const payload = await userTimelineService.getTimeline({
          userId: req.params.userId,
          range: req.query.range,
          kinds: typeof req.query.kinds === 'string' ? req.query.kinds : '',
          before: typeof req.query.before === 'string' ? req.query.before : '',
          limit: req.query.limit
        });
        // Privacy accountability: viewing a user's case file is always audited.
        if (typeof appendAudit === 'function') {
          await appendAudit({
            adminUsername: req.admin?.username,
            action: 'user_timeline.view',
            target: payload.user.userId,
            details: normalizeRange(req.query.range)
          });
        }
        res.setHeader('Cache-Control', 'private, no-store');
        return res.json(payload);
      } catch (error) {
        return respondError(res, error, 'USER_TIMELINE_FAILED', 'دریافت خط زمانی کاربر انجام نشد.');
      }
    });
  }

  return router;
}

module.exports = { createMonitoringRouter };
