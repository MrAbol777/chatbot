'use strict';

const crypto = require('node:crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { readBearer } = require('./assistant.partner-auth');
const { AssistantSessionError } = require('./assistant.session');
const { INPUT_LIMITS, SESSION_TTL_SECONDS } = require('./assistant.config');
const { RoyanikIntegrationError } = require('../royanik-integration/royanik.contract');

// HTTP surface of the Royanik assistant.
//
//   POST /api/partner/royanik/sessions   (Royanik server, partner key)
//        opens a short-lived student session and returns its token
//   GET  /api/royanik/assistant/session  (session token) remaining allowance
//   POST /api/royanik/assistant/chat     (session token) streams one answer (SSE)
//
// No cookies are used, so none of these routes need CSRF protection; the
// credentials are explicit Bearer values.

const HEARTBEAT_MS = 15_000;
const anon = (value) => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 12);

const errorBody = (code, message, extra = {}) => ({ error: { code, message, ...extra } });

// Messages come from the browser: only the student's and the assistant's own
// turns are accepted, never system or tool messages, and everything is capped.
function sanitizeMessages(input) {
  if (!Array.isArray(input) || input.length === 0) return { error: 'messages must be a non-empty array' };
  if (input.length > INPUT_LIMITS.maxMessages) return { error: `at most ${INPUT_LIMITS.maxMessages} messages` };
  const messages = [];
  let total = 0;
  for (const item of input) {
    if (!item || typeof item !== 'object') return { error: 'invalid message' };
    if (item.role !== 'user' && item.role !== 'assistant') return { error: 'role must be user or assistant' };
    if (typeof item.content !== 'string') return { error: 'content must be a string' };
    const content = item.content.trim();
    if (!content) return { error: 'empty message' };
    if (content.length > INPUT_LIMITS.maxMessageChars) return { error: 'message too long' };
    total += content.length;
    messages.push({ role: item.role, content });
  }
  if (total > INPUT_LIMITS.maxTotalChars) return { error: 'conversation too long' };
  if (messages[messages.length - 1].role !== 'user') return { error: 'the last message must come from the student' };
  return { messages };
}

function createRoyanikAssistantRouter({
  partnerAuth,
  sessions,
  usage,
  royanikClient,
  createToolset,
  runAgent,
  getTunables,
  buildPrompt,
  config,
  logger = console,
  verifyEditorOnIssue = true
}) {
  const router = express.Router();
  const inFlight = new Set();
  const jsonBody = express.json({ limit: '64kb' });

  const tooMany = (keyGenerator, max) => rateLimit({
    windowMs: 60_000,
    limit: max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator,
    handler: (_req, res) => res.status(429).json(errorBody('RATE_LIMITED', 'Too many requests. Wait a moment.'))
  });

  const sessionAuth = (req, res, next) => {
    try {
      req.assistantSession = sessions.verify(readBearer(req));
      return next();
    } catch (error) {
      const code = error instanceof AssistantSessionError ? error.code : 'TOKEN_INVALID';
      return res.status(401).json(errorBody(code, code === 'TOKEN_EXPIRED' ? 'The session expired. Reopen the assistant.' : 'The session is not valid.'));
    }
  };

  // Express 4 does not catch a rejected async handler; without this a failing
  // settings read would be an unhandled rejection.
  const guard = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch((error) => {
    logger.error?.('ROYANIK_ASSISTANT', 'handler_failed', { code: error?.code || error?.name || null });
    if (!res.headersSent) res.status(500).json(errorBody('INTERNAL_ERROR', 'Something went wrong. Try again.'));
    else if (!res.writableEnded) res.end();
    return undefined;
  });

  const sessionKey = (req) => req.assistantSession?.userKey || 'anonymous';

  // ---- partner: open a session --------------------------------------------
  router.post(
    '/api/partner/royanik/sessions',
    tooMany((req) => `partner:${req.ip}`, 120),
    partnerAuth.middleware,
    jsonBody,
    async (req, res) => {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const { userKey, editorId } = body;
      if (typeof userKey !== 'string' || !userKey.trim() || userKey.length > 200) {
        return res.status(422).json(errorBody('INVALID_REQUEST', 'userKey is required.'));
      }
      if (typeof editorId !== 'string' || !editorId.trim() || editorId.length > 64) {
        return res.status(422).json(errorBody('INVALID_REQUEST', 'editorId is required.'));
      }
      let ttl = config.sessionTtlSeconds;
      if (body.ttlSeconds !== undefined) {
        if (!Number.isInteger(body.ttlSeconds)) return res.status(422).json(errorBody('INVALID_REQUEST', 'ttlSeconds must be an integer.'));
        ttl = Math.min(SESSION_TTL_SECONDS.max, Math.max(SESSION_TTL_SECONDS.min, body.ttlSeconds));
      }

      try {
        if (verifyEditorOnIssue) {
          // Confirms the tab exists and belongs to this student before a token is issued.
          await royanikClient.resolveEditor(userKey, { editorId });
        }
        const tunables = await getTunables();
        const issued = sessions.issue({ userKey, editorId, ttlSeconds: ttl });
        const state = usage.peek(userKey, tunables.dailyLimit);
        logger.log?.('ROYANIK_ASSISTANT', 'session_issued', { user: anon(userKey), jti: issued.jti });
        return res.status(201).json({
          token: issued.token,
          expiresAt: issued.expiresAt,
          embedPath: '/embed/royanik',
          limits: { dailyLimit: state.limit, remaining: state.remaining }
        });
      } catch (error) {
        if (error instanceof RoyanikIntegrationError) {
          const map = {
            EDITOR_UNAVAILABLE: [409, 'The student has no open Royanik tab.'],
            USER_NOT_FOUND: [404, 'Unknown student.'],
            HAMDARS_AUTH_REQUIRED: [502, 'Danoa cannot authenticate to Royanik.'],
            INSUFFICIENT_SCOPE: [502, 'Danoa key lacks a required scope.'],
            UNAVAILABLE: [503, 'Royanik is not available.']
          };
          const [status, message] = map[error.code] || [502, 'Royanik did not answer correctly.'];
          return res.status(status).json(errorBody(error.code, message));
        }
        logger.error?.('ROYANIK_ASSISTANT', 'session_issue_failed', { message: error?.message });
        return res.status(500).json(errorBody('INTERNAL_ERROR', 'Could not open a session.'));
      }
    }
  );

  // ---- student: allowance -------------------------------------------------
  router.get('/api/royanik/assistant/session', sessionAuth, guard(async (req, res) => {
    const tunables = await getTunables();
    if (!tunables.enabled) return res.status(503).json(errorBody('ASSISTANT_DISABLED', 'The assistant is switched off.'));
    const state = usage.peek(req.assistantSession.userKey, tunables.dailyLimit);
    res.set('Cache-Control', 'no-store');
    return res.json({
      expiresAt: req.assistantSession.expiresAt,
      limits: { dailyLimit: state.limit, remaining: state.remaining }
    });
  }));

  // ---- student: one answer, streamed --------------------------------------
  router.post(
    '/api/royanik/assistant/chat',
    sessionAuth,
    tooMany(sessionKey, 20),
    jsonBody,
    guard(async (req, res) => {
      const { userKey, editorId, jti } = req.assistantSession;
      const tunables = await getTunables();
      if (!tunables.enabled) return res.status(503).json(errorBody('ASSISTANT_DISABLED', 'The assistant is switched off.'));

      const parsed = sanitizeMessages(req.body?.messages);
      if (parsed.error) return res.status(422).json(errorBody('INVALID_REQUEST', parsed.error));

      if (inFlight.has(userKey)) return res.status(409).json(errorBody('CHAT_IN_PROGRESS', 'Wait for the previous answer to finish.'));
      const reservation = usage.take(userKey, tunables.dailyLimit);
      if (!reservation.allowed) {
        return res.status(429).json(errorBody('DAILY_LIMIT_REACHED', 'The daily limit is reached. Try again tomorrow.', {
          limits: { dailyLimit: reservation.limit, remaining: 0 }
        }));
      }

      inFlight.add(userKey);
      const startedAt = Date.now();
      const controller = new AbortController();
      let finished = false;
      let produced = false;
      res.on('close', () => {
        if (!finished) controller.abort();
      });

      res.status(200).set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.flushHeaders?.();

      const send = (event) => {
        if (res.writableEnded || res.destroyed) return;
        if (event.type === 'delta') produced = true;
        const { type, ...data } = event;
        res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      const heartbeat = setInterval(() => {
        if (!res.writableEnded) res.write(': keep-alive\n\n');
      }, HEARTBEAT_MS);
      heartbeat.unref?.();

      let outcome = 'ok';
      try {
        send({ type: 'status', phase: 'started' });
        const toolset = createToolset({ userKey, editorId });
        const result = await runAgent({
          model: tunables.model,
          systemPrompt: buildPrompt(),
          history: parsed.messages,
          toolset,
          maxRounds: tunables.maxToolRounds,
          emit: send,
          signal: controller.signal
        });
        if (!result.text.trim() && !produced) {
          outcome = 'empty';
          usage.refund(userKey);
          send({ type: 'error', code: 'ASSISTANT_UNAVAILABLE', message: 'The assistant could not answer. Try again.' });
        } else {
          const state = usage.peek(userKey, tunables.dailyLimit);
          send({ type: 'done', usage: result.usage, toolCalls: result.toolCalls, limits: { dailyLimit: state.limit, remaining: state.remaining } });
        }
      } catch (error) {
        if (error?.code === 'ASSISTANT_ABORTED') {
          outcome = 'aborted';
          if (!produced) usage.refund(userKey);
        } else {
          outcome = 'error';
          // An outage must not cost the student a message.
          if (!produced) usage.refund(userKey);
          send({ type: 'error', code: 'ASSISTANT_UNAVAILABLE', message: 'The assistant is not available right now. Try again soon.' });
          logger.error?.('ROYANIK_ASSISTANT', 'chat_failed', { user: anon(userKey), code: error?.code || error?.name || null });
        }
      } finally {
        finished = true;
        clearInterval(heartbeat);
        inFlight.delete(userKey);
        logger.log?.('ROYANIK_ASSISTANT', 'chat_finished', { user: anon(userKey), jti, outcome, ms: Date.now() - startedAt });
        if (!res.writableEnded) res.end();
      }
    })
  );

  // A malformed or oversized JSON body is the caller's mistake, not a crash.
  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const tooLarge = error?.type === 'entity.too.large';
    if (tooLarge || error?.type === 'entity.parse.failed') {
      return res.status(tooLarge ? 413 : 400).json(errorBody('INVALID_REQUEST', tooLarge ? 'The request is too large.' : 'The request body is not valid JSON.'));
    }
    return next(error);
  });

  return router;
}

module.exports = { createRoyanikAssistantRouter, sanitizeMessages };
