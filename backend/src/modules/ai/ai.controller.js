const crypto = require('crypto');
const {
  detectChatIntent,
  getSafeAlternativeMessage,
  isUnsafeImagePrompt,
  looksLikeImageCreateRequest,
  looksLikeImageEditRequest
} = require('./intent.service');
const { publicVisionErrorMessage } = require('../image-understanding/image-understanding.controller');
const { NOA_ACTIONS } = require('../noa/noa.constants');
const { LEVEL_LABELS, WEB_SEARCH_LEVELS, normalizeWebSearchRequest } = require('./web-search');
const { createImageStudioHandoffService } = require('./image-studio-handoff.service');
const { estimateChatTurnTokens } = require('./chat-token-estimate');
const { runWithUsageMeter } = require('./usage-meter');
const { assertConversationAccess, assertStoredTurnAccess } = require('../conversations/conversation-access');
const { userIdFromSessionPayload } = require('../auth/token-claims');

// The uploaded images an image-understanding turn would take from the request's history when no image is
// attached: the same selection the vision service makes (the latest history item that has images, at most
// five), so the user's permission can be checked BEFORE a turn is begun and Noa is reserved.
const HISTORY_IMAGE_LIMIT = 5;
const uploadedImageIdFromReference = (value) => {
  const raw = String(value || '').trim();
  try {
    const match = new URL(raw, 'https://local.invalid').pathname.match(/^\/api\/uploads\/images\/([^/?#]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  } catch (_error) {
    return '';
  }
};
const uploadedImageIdsFromHistory = (history) => {
  if (!Array.isArray(history)) return [];
  const recent = [...history].reverse().find((item) => Array.isArray(item?.images) && item.images.length > 0);
  const ids = [];
  for (const image of Array.isArray(recent?.images) ? recent.images : []) {
    const id = uploadedImageIdFromReference(typeof image?.url === 'string' ? image.url : typeof image === 'string' ? image : '');
    if (id) ids.push(id);
    if (ids.length >= HISTORY_IMAGE_LIMIT) break;
  }
  return [...new Set(ids)];
};

// A token-billed turn waits this long for the concurrent title generation so
// its tokens are part of the turn's charge; a slower title is not charged.
const TITLE_USAGE_WAIT_MS = 2500;

// What the client is told a turn cost.
// chargedNoa is the whole price; freeNoa is the part the daily allowance paid.
const chargeSummary = (reservation) => {
  if (!reservation) return null;
  const pricingMode = reservation.pricingMode || 'unit';
  if (reservation.status === 'released') return { pricingMode, chargedNoa: '0.000000', freeNoa: '0.000000' };
  const token = pricingMode === 'token';
  return {
    pricingMode,
    chargedNoa: (token ? reservation.settledTotalNoa : reservation.totalNoa) || '0.000000',
    freeNoa: (token ? reservation.settledFreeNoa : reservation.freeNoa) || '0.000000'
  };
};

const STREAM_CONTENT_TYPE = 'application/x-ndjson';
const STREAM_ID_PATTERN = /^[0-9a-zA-Z][0-9a-zA-Z._:-]{7,63}$/;
const NOA_CHAT_ACTION = NOA_ACTIONS.TEXT_CHAT;

// Final-action routes stay distinct so billing is applied exactly once by the
// module that actually performs the requested operation.
const normalizeIntentForChat = (intent) => (
  ['image_understanding', 'image_generation', 'image_edit', 'video_generation'].includes(intent)
    ? intent
    : 'chat'
);
// The studio redirect shares its edit/create heuristics with detectChatIntent so
// the two gates cannot drift apart (see intent.service.js for the rules).
const isImageStudioRequest = (message, imageContext = {}) => {
  const text = String(message || '').trim();
  if (!text) return false;
  if (/^\/imagine\s+\S/i.test(text)) return true;

  const hasAttachedImage = Boolean(imageContext.hasCurrentImageAttachment);
  const hasImageContext = Boolean(
    hasAttachedImage ||
    imageContext.hasPreviousUploadedImage ||
    imageContext.hasPreviousGeneratedImage
  );
  return looksLikeImageCreateRequest(text) || looksLikeImageEditRequest(text, { hasImageContext, hasAttachedImage }) ||
    /(?:شماتیک|دیاگرام|نقشه\s*(?:مدار|سیم)).*(?:بساز|بکش|رسم|طراحی)/i.test(text);
};
const MAX_IMAGE_EDIT_INPUTS = 4;

const wantsStreamingResponse = (req) =>
  String(req.headers?.accept || '').toLowerCase().includes(STREAM_CONTENT_TYPE);

const writeStreamEvent = (res, event) => {
  if (res.destroyed || res.writableEnded) return false;
  res.write(`${JSON.stringify(event)}\n`);
  if (typeof res.flush === 'function') res.flush();
  return true;
};

const openStreamResponse = (res) => {
  res.status(200);
  res.setHeader('Content-Type', `${STREAM_CONTENT_TYPE}; charset=utf-8`);
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
};

const getBearerToken = (req) => {
  const authHeader = typeof req.headers?.authorization === 'string' ? req.headers.authorization : '';
  return authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
};

const createPayloadHash = (value) =>
  crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

const normalizeOperationId = (value) =>
  (typeof value === 'string' ? value.trim() : '').slice(0, 191);

const createNonStreamTurnId = (turnId, clientMessageId) => {
  const explicitTurnId = normalizeOperationId(turnId);
  if (STREAM_ID_PATTERN.test(explicitTurnId)) return explicitTurnId;
  const clientId = normalizeOperationId(clientMessageId);
  if (!clientId) return '';
  return `msg-${crypto.createHash('sha256').update(clientId).digest('hex').slice(0, 48)}`;
};

const getNoaErrorPayload = (error) => {
  if (!error || typeof error !== 'object' || !String(error.code || '').startsWith('NOA_')) return null;
  return {
    error: String(error.code),
    message: error.code === 'NOA_INSUFFICIENT_FUNDS' || error.code === 'NOA_INSUFFICIENT_BALANCE'
      ? 'موجودی نوآ برای انجام این درخواست کافی نیست.'
      : 'پرداخت نوآ برای این درخواست انجام نشد.',
    ...(error.details && typeof error.details === 'object' ? error.details : {})
  };
};

const getPublicBaseUrl = (req) => {
  const configured = String(process.env.PUBLIC_APP_URL || process.env.BALE_WEBHOOK_PUBLIC_URL || '').replace(/\/+$/, '');
  if (configured) return configured;
  const protocol = String(req.headers?.['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers?.['x-forwarded-host'] || req.get?.('host') || '').split(',')[0].trim();
  return host ? `${protocol}://${host}` : '';
};

const toAbsoluteImageUrl = (req, value) => {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  const baseUrl = getPublicBaseUrl(req);
  if (!baseUrl) return '';
  return `${baseUrl}${raw.startsWith('/') ? raw : `/${raw}`}`;
};

const toDataImageUrl = (image) => {
  const mimeType = typeof image?.mimeType === 'string' ? image.mimeType.trim() : '';
  const base64 = typeof image?.base64 === 'string' ? image.base64.trim() : '';
  if (!mimeType || !base64 || !/^image\/(?:jpeg|jpg|png|webp)$/i.test(mimeType)) return '';
  return `data:${mimeType};base64,${base64}`;
};

const parseGeneratedImageTaskId = (value) => {
  const raw = String(value || '').trim();
  try {
    const url = new URL(raw, 'https://local.invalid');
    const match = url.pathname.match(/^\/api\/images\/(?:result|serve)\/([^/?#]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  } catch (_error) {
    return '';
  }
};

const parseUploadedImageId = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw, 'https://local.invalid');
    const match = url.pathname.match(/^\/api\/uploads\/images\/([^/?#]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  } catch (_error) {
    return '';
  }
};

const getUploadedImageInputs = async (imageIds, uploadedImagesRepository, userId) => {
  if (!uploadedImagesRepository || typeof uploadedImagesRepository.getByIds !== 'function') return [];
  const uniqueIds = [...new Set((Array.isArray(imageIds) ? imageIds : [])
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean))].slice(0, MAX_IMAGE_EDIT_INPUTS);
  if (uniqueIds.length === 0) return [];
  // Sent to an AI provider: use_in_chat on every image, or the whole request fails.
  const images = await uploadedImagesRepository.getByIds(uniqueIds, { userId, action: 'use_in_chat' });
  return (Array.isArray(images) ? images : []).map(toDataImageUrl).filter(Boolean);
};

const getImageInputUrls = async (req, res, imageIds, history, imageGenerationController, uploadedImagesRepository, userId) => {
  const urls = [];
  let hasPrivateImage = false;

  urls.push(...(await getUploadedImageInputs(imageIds, uploadedImagesRepository, userId)));

  const recentWithImages = urls.length === 0 && Array.isArray(history)
    ? [...history].reverse().find((item) => Array.isArray(item?.images) && item.images.length > 0)
    : null;
  if (recentWithImages) {
    for (const image of Array.isArray(recentWithImages.images) ? recentWithImages.images : []) {
      if (urls.length >= MAX_IMAGE_EDIT_INPUTS) break;
      const url = typeof image?.url === 'string' ? image.url : typeof image === 'string' ? image : '';
      if (!url) continue;
      if (/^blob:/i.test(url)) continue;
      if (/^data:image\//i.test(url)) {
        urls.push(url);
        continue;
      }
      const uploadedImageId = parseUploadedImageId(url);
      if (uploadedImageId) {
        const uploadedInputs = await getUploadedImageInputs([uploadedImageId], uploadedImagesRepository, userId);
        if (uploadedInputs.length > 0) {
          urls.push(...uploadedInputs);
        } else {
          hasPrivateImage = true;
        }
        continue;
      }
      const generatedTaskId = parseGeneratedImageTaskId(url);
      if (generatedTaskId) {
        const editableInput =
          imageGenerationController && typeof imageGenerationController.getEditableImageInput === 'function'
            ? await imageGenerationController.getEditableImageInput(req, res, generatedTaskId).catch(() => null)
            : null;
        if (editableInput?.dataUrl) {
          urls.push(editableInput.dataUrl);
        } else {
          hasPrivateImage = true;
        }
        continue;
      }
      urls.push(toAbsoluteImageUrl(req, url));
    }
  }

  return {
    urls: [...new Set(urls.filter(Boolean))].slice(0, MAX_IMAGE_EDIT_INPUTS),
    hasPrivateImage
  };
};

const getImageContextForRouting = (imageIds, history) => {
  const hasCurrentImageAttachment = Array.isArray(imageIds) && imageIds.some((item) => typeof item === 'string' && item.trim());
  const previousUserMessage = Array.isArray(history)
    ? [...history].reverse().map((item) => {
        const role = String(item?.role || item?.sender || '').toLowerCase();
        if (role !== 'user') return '';
        return String(item?.content || item?.text || item?.message || '').trim();
      }).find(Boolean) || ''
    : '';
  let hasPreviousUploadedImage = false;
  let hasPreviousGeneratedImage = false;
  let lastImageKind = 'none';

  const recentImageMessages = Array.isArray(history)
    ? [...history].reverse().filter((item) => Array.isArray(item?.images) && item.images.length > 0)
    : [];
  for (const message of recentImageMessages) {
    for (const image of Array.isArray(message?.images) ? message.images : []) {
      const url = typeof image?.url === 'string' ? image.url : typeof image === 'string' ? image : '';
      if (!url) continue;
      if (parseGeneratedImageTaskId(url)) {
        hasPreviousGeneratedImage = true;
        if (lastImageKind === 'none') lastImageKind = 'generated';
      } else if (parseUploadedImageId(url) || /^data:image\//i.test(url)) {
        hasPreviousUploadedImage = true;
        if (lastImageKind === 'none') lastImageKind = 'uploaded';
      }
    }
    if (lastImageKind !== 'none') break;
  }

  return {
    previousUserMessage: previousUserMessage.slice(0, 1000),
    hasCurrentImageAttachment,
    hasPreviousUploadedImage,
    hasPreviousGeneratedImage,
    lastImageKind: hasCurrentImageAttachment ? 'uploaded' : lastImageKind,
    locale: 'fa'
  };
};

function createAiController({
  aiService,
  draftBudgetService,
  errorsRepository,
  usersRepository,
  chatTurnsRepository,
  conversationsRepository,
  intentRouterService,
    inputOptimizerService,
    conversationTitleService,
  imageGenerationController,
  imageGenerationService,
  imageUnderstandingService,
  uploadedImagesRepository,
  documentRepository,
  conversationMemoryService,
  conversationContextBuilder,
  conversationMemoryWriterService,
  noaBillingService,
  jwt,
  jwtSecret,
  principalResolver
}) {
  const imageStudioHandoffService = createImageStudioHandoffService({ aiService, conversationsRepository, draftBudgetService });
  const getAuthenticatedUserId = async (req) => {
    if (principalResolver && typeof principalResolver.resolve === 'function') {
      const resolution = await principalResolver.resolve(req);
      return {
        userId: resolution.principal?.userId || '',
        // The server's own record of the user (read from the database by the resolver).
        profile: resolution.principal?.profile || null,
        tokenProvided: resolution.supplied.bearer || resolution.supplied.session,
        invalid: Boolean(resolution.error),
        error: resolution.error
      };
    }
    const token = getBearerToken(req);
    if (!token || !jwtSecret || !jwt || typeof jwt.verify !== 'function') {
      return { userId: '', tokenProvided: Boolean(token), invalid: Boolean(token) };
    }

    try {
      const payload = jwt.verify(token, jwtSecret);
      const userId = userIdFromSessionPayload(payload);
      if (!userId) {
        return { userId: '', tokenProvided: true, invalid: true };
      }

      if (usersRepository && typeof usersRepository.findUserById === 'function') {
        const user = await usersRepository.findUserById(userId);
        if (!user) {
          return { userId: '', tokenProvided: true, invalid: true };
        }
        return {
          userId,
          profile: { id: userId, name: user.name, age: Number(user.age || 0), ...(user.phone ? { phone: user.phone } : {}) },
          tokenProvided: true,
          invalid: false
        };
      }

      return { userId, profile: null, tokenProvided: true, invalid: false };
    } catch (_error) {
      return { userId: '', tokenProvided: true, invalid: true };
    }
  };

  const requireNoaBillingService = () => {
    if (
      !noaBillingService ||
      typeof noaBillingService.reserve !== 'function' ||
      typeof noaBillingService.capture !== 'function' ||
      typeof noaBillingService.release !== 'function'
    ) {
      const error = new Error('NOA_BILLING_NOT_CONFIGURED');
      error.code = 'NOA_BILLING_NOT_CONFIGURED';
      error.statusCode = 503;
      throw error;
    }
    return noaBillingService;
  };

  const reserveChatNoa = async ({
    userId,
    operationId,
    referenceId,
    message,
    conversationId,
    imageIds,
    documentIds,
    intent,
    tokenEstimate = null,
    webSearch = null
  }) => requireNoaBillingService().reserve({
    // Only a text turn can be token-priced; vision keeps its per-image price.
    ...(tokenEstimate && intent !== 'image_understanding' ? { tokenEstimate } : {}),
    // A web search turn is always priced by its tokens and paid from the wallet.
    ...(webSearch ? { forceTokenPricing: true, walletOnly: true } : {}),
    ...(Array.isArray(documentIds) && documentIds.length ? { forceTokenPricing: true } : {}),
    userId,
    actionKey: intent === 'image_understanding'
      ? NOA_ACTIONS.IMAGE_UNDERSTANDING
      : NOA_CHAT_ACTION,
    quantity: intent === 'image_understanding'
      ? Math.max(1, new Set((Array.isArray(imageIds) ? imageIds : []).map((item) => String(item || '').trim()).filter(Boolean)).size)
      : 1,
    idempotencyKey: `chat:${normalizeOperationId(operationId)}`,
    payloadHash: createPayloadHash({
      actionKey: intent === 'image_understanding'
        ? NOA_ACTIONS.IMAGE_UNDERSTANDING
        : NOA_CHAT_ACTION,
      userId,
      message: String(message || ''),
      conversationId: String(conversationId || 'default'),
      imageIds: Array.isArray(imageIds) ? imageIds.map((item) => String(item || '')) : [],
      documentIds: Array.isArray(documentIds) ? documentIds.map((item) => String(item || '')) : [],
      intent,
      ...(webSearch ? { webSearch } : {})
    }),
    referenceType: 'chat_turn',
    referenceId: normalizeOperationId(referenceId),
    expiresAt: new Date(Date.now() + (30 * 60 * 1000))
  });

  const captureChatNoaUnchecked = (reservationId, metadata = {}) =>
    requireNoaBillingService().capture(reservationId, {
      actorType: 'user',
      metadata
    });

  const releaseChatNoaUnchecked = (reservationId, reason, metadata = {}) =>
    requireNoaBillingService().release(reservationId, {
      reason,
      actorType: 'system',
      metadata
    });

  // ─── Web search ("جستجوی عمیق") ────────────────────────────────────
  // A search turn is billed like any token-priced chat turn, and nothing else:
  // every token the turn used (the answer, the model's thinking, the search
  // results it read back, the side calls) is priced in dollars, multiplied by
  // the live dollar rate with the markup, and taken from the wallet. There is no
  // separate search price. It is paid from the wallet only, never the daily
  // free allowance.
  const searchUnavailable = (code = 'WEB_SEARCH_UNAVAILABLE') => Object.assign(new Error(code), {
    code,
    statusCode: 409
  });

  // Resolves what a requested search runs with, or throws a client-facing error.
  // Runs before anything is reserved, so a refusal costs nothing.
  const resolveWebSearchPlan = async ({ level, settingsSource }) => {
    const profile = typeof aiService?.getWebSearchProfile === 'function'
      ? await aiService.getWebSearchProfile(level, settingsSource).catch(() => null)
      : null;
    if (!profile) throw searchUnavailable();
    // Without a live dollar rate and a priced model the turn cannot be charged
    // by its tokens, so it must not run.
    const billing = noaBillingService;
    const priceable = billing && typeof billing.canPriceByTokens === 'function'
      ? await billing.canPriceByTokens().catch(() => false)
      : false;
    if (!priceable) throw searchUnavailable();
    return { level, profile };
  };

  // The levels the chat input offers: only when search is switched on, runs on a
  // model that can search, and the turn can be priced by tokens.
  // The answer is the same for everyone, so it is read once every few seconds.
  const OPTIONS_TTL_MS = 15_000;
  let optionsCache = { at: 0, levels: [] };
  const getWebSearchOptions = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const authContext = await getAuthenticatedUserId(req);
      if (authContext.invalid || !authContext.userId) {
        return res.status(401).json({ error: authContext.error || 'AUTHENTICATION_REQUIRED' });
      }
      if (Date.now() - optionsCache.at > OPTIONS_TTL_MS) {
        const levels = [];
        for (const level of WEB_SEARCH_LEVELS) {
          const plan = await resolveWebSearchPlan({ level }).catch(() => null);
          if (plan) levels.push({ level, label: LEVEL_LABELS[level] });
        }
        optionsCache = { at: Date.now(), levels };
      }
      const { levels } = optionsCache;
      return res.json({ enabled: levels.length > 0, levels });
    } catch (_error) {
      return res.json({ enabled: false, levels: [] });
    }
  };

  // Every model call made while handling the turn is metered, so token-based
  // billing can charge the turn's full provider cost.
  const postChat = (req, res) => runWithUsageMeter((usageMeter) => handlePostChat(req, res, usageMeter));

  const handlePostChat = async (req, res, usageMeter = null) => {
    // One snapshot of the settings for this request: every read below sees the
    // same values and the database is asked once. The next request reads afresh.
    const settingsSource = typeof aiService?.createSettingsSnapshot === 'function'
      ? aiService.createSettingsSnapshot()
      : undefined;
    let releaseTurnLock = null;
    let titleGenerationTask = null;
    // Calls before the reservation (for example an image studio draft) are not
    // part of the chat turn's charge.
    let usageMark = 0;
    let tokenReservationId = null;
    let memoryDocumentChars = 0;
    // The web search of this turn, when it asked for one.
    let searchPlan = null;
    const turnUsage = () => (usageMeter ? usageMeter.snapshot().slice(usageMark) : []);
    const waitForTitleUsage = async () => {
      if (!titleGenerationTask) return;
      let timer = null;
      await Promise.race([
        Promise.resolve(titleGenerationTask).catch(() => null),
        new Promise((resolve) => {
          timer = setTimeout(resolve, TITLE_USAGE_WAIT_MS);
          timer.unref?.();
        })
      ]);
      clearTimeout(timer);
    };
    // Shadow mode: record the token price of a unit-priced turn once its usage
    // is complete. Advisory only; it never affects the charge or the reply.
    const recordShadowUsage = (reservation) => {
      if (!reservation || reservation.reservationId === tokenReservationId) return;
      if (!noaBillingService || typeof noaBillingService.recordShadowUsage !== 'function') return;
      void (async () => {
        await waitForTitleUsage();
        await noaBillingService.recordShadowUsage(reservation.reservationId, { usage: turnUsage() });
      })().catch(() => undefined);
    };
    let nonStreamReservation = null;
    let nonStreamOutputProduced = false;
    let nonStreamCaptured = false;
    let nonStreamTurnId = '';
    let preparedChatOperation = null;
    let streamPreflightReservation = null;
    let streamPreflightTurnId = '';
    let streamPreflightAttemptId = '';
    let streamPreflightSettled = false;
    let executionLeaseOwner = '';
    let executionLeaseTurnId = '';
    let executionHeartbeat = null;
    let executionLeaseLost = false;
    let executionAbort = null;
    const leaseError = () => Object.assign(new Error('CHAT_EXECUTION_LEASE_LOST'), {
      code: 'CHAT_EXECUTION_LEASE_LOST', statusCode: 409
    });
    const assertExecutionLease = async () => {
      if (!executionLeaseOwner) return;
      if (executionLeaseLost) throw leaseError();
      const valid = await chatTurnsRepository.heartbeatExecutionLease(executionLeaseTurnId, executionLeaseOwner);
      if (!valid) {
        executionLeaseLost = true;
        executionAbort?.abort();
        throw leaseError();
      }
    };
    const markChatTurn = async (input) => {
      const result = await chatTurnsRepository.markTurn({ ...input, leaseOwner: executionLeaseOwner || undefined });
      if (input.status !== 'streaming' && executionHeartbeat) clearInterval(executionHeartbeat);
      return result;
    };
    const finishChatAttempt = (input) => chatTurnsRepository.finishAttempt({ ...input,
      turnId: executionLeaseTurnId || input.turnId, leaseOwner: executionLeaseOwner || undefined });
    // A token-billed turn is settled from its metered usage; a unit-priced turn
    // is captured at its fixed price.
    const captureChatNoa = async (reservationId, metadata = {}) => {
      await assertExecutionLease();
      if (reservationId && reservationId === tokenReservationId) {
        await waitForTitleUsage();
        return requireNoaBillingService().settle(reservationId, {
          usage: turnUsage(),
          actorType: 'system',
          metadata
        });
      }
      return captureChatNoaUnchecked(reservationId, metadata);
    };
    const releaseChatNoa = async (...args) => { await assertExecutionLease(); return releaseChatNoaUnchecked(...args); };
    const withPersistence = (work) => executionLeaseOwner
      ? chatTurnsRepository.withExecutionLease(executionLeaseTurnId, executionLeaseOwner, work)
      : work(null);

    try {
      // The body's `profile` (phone, id, age, ...) is deliberately not read: who the user
      // is comes from the authenticated principal alone.
      const { message, history, conversationId, imageIds, documentIds, attachedDocumentIds, clientMessageId, turnId, attemptId } = req.body || {};
      const codeMode = req.body?.codeMode === true && !(Array.isArray(imageIds) && imageIds.length > 0);
      const wantsStream = wantsStreamingResponse(req);
      let requestedWebSearch;
      try {
        requestedWebSearch = normalizeWebSearchRequest(req.body?.webSearch);
      } catch (searchError) {
        return res.status(400).json({
          error: searchError.code || 'WEB_SEARCH_INVALID_LEVEL',
          message: 'سطح جستجوی عمیق معتبر نیست.'
        });
      }
      const authContext = await getAuthenticatedUserId(req);
      if (authContext.invalid || !authContext.userId) {
        return res.status(401).json({
          error: authContext.error || 'AUTHENTICATION_REQUIRED',
          message: 'برای استفاده از هوش مصنوعی وارد حساب کاربری شوید.'
        });
      }

      const authenticatedUserId = authContext.userId;
      req.user = { id: authenticatedUserId };
      // The server's record of the authenticated user, never the request body.
      const effectiveProfile = { ...(authContext.profile || {}), id: authenticatedUserId };

      // A conversation that belongs to someone else is not found, whatever the user is
      // and before anything is locked, read or written.
      try {
        await assertConversationAccess({ conversationsRepository, userId: authenticatedUserId, conversationId });
      } catch (accessError) {
        if (accessError?.code === 'CONVERSATION_NOT_FOUND') {
          return res.status(404).json({ error: 'CONVERSATION_NOT_FOUND', message: 'گفتگو پیدا نشد.' });
        }
        throw accessError;
      }
      if (Array.isArray(documentIds) && documentIds.length && Array.isArray(imageIds) && imageIds.length) {
        return res.status(400).json({ error: 'MIXED_ATTACHMENTS_UNSUPPORTED', message: 'فایل و تصویر را جداگانه بفرستید.' });
      }
      if (Array.isArray(documentIds) && documentIds.length && requestedWebSearch) {
        return res.status(400).json({ error: 'DOCUMENT_SEARCH_CONFLICT', message: 'جستجوی وب را برای پرسش دربارهٔ فایل خاموش کنید.' });
      }
      const requestedDocumentIds = Array.isArray(documentIds) ? documentIds : [];
      const newlyAttachedDocumentIds = Array.isArray(attachedDocumentIds) ? attachedDocumentIds : [];
      if (documentIds !== undefined && !Array.isArray(documentIds)) {
        return res.status(400).json({ error: 'DOCUMENT_IDS_INVALID', message: 'شناسهٔ فایل معتبر نیست.' });
      }
      if (attachedDocumentIds !== undefined && (!Array.isArray(attachedDocumentIds) || newlyAttachedDocumentIds.length > 3 || new Set(newlyAttachedDocumentIds).size !== newlyAttachedDocumentIds.length || newlyAttachedDocumentIds.some((id) => !requestedDocumentIds.includes(id)))) {
        return res.status(400).json({ error: 'DOCUMENT_IDS_INVALID', message: 'شناسهٔ فایل معتبر نیست.' });
      }
      if (requestedDocumentIds.length && !documentRepository) {
        return res.status(503).json({ error: 'DOCUMENTS_UNAVAILABLE' });
      }

      // Images the user may not send to an AI provider stop the request here, before a turn is
      // begun and before any Noa is reserved. Everything else about an image id (format, count)
      // keeps its existing handling in the service.
      const requestedImageIds = (Array.isArray(imageIds) ? imageIds : [])
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter((item) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item));
      if (requestedImageIds.length > 0 && uploadedImagesRepository && typeof uploadedImagesRepository.assertAccess === 'function') {
        try {
          await uploadedImagesRepository.assertAccess(requestedImageIds, authenticatedUserId, 'use_in_chat');
        } catch (imageError) {
          if (imageError?.code === 'IMAGE_NOT_FOUND') {
            return res.status(404).json({ error: 'IMAGE_NOT_FOUND', message: 'تصویر پیدا نشد.' });
          }
          throw imageError;
        }
      }

      if (
        conversationId &&
        conversationMemoryService &&
        conversationMemoryService.isValidConversationId?.(conversationId) &&
        conversationMemoryWriterService &&
        typeof conversationMemoryWriterService.acquireTurnLock === 'function'
      ) {
        releaseTurnLock = await conversationMemoryWriterService.acquireTurnLock(String(conversationId).trim());
      }

      const ownedMessages = conversationsRepository?.getConversationMessages
        ? await conversationsRepository.getConversationMessages(authenticatedUserId, String(conversationId || '').trim() || 'default') : [];
      const routeContext = getImageContextForRouting(imageIds, ownedMessages.length ? ownedMessages : history);
      if (
        authenticatedUserId &&
        conversationMemoryService &&
        conversationMemoryService.isValidConversationId?.(conversationId) &&
        conversationContextBuilder &&
        typeof conversationContextBuilder.buildRouterContext === 'function'
      ) {
        const memoryDocument = await conversationMemoryService
          .readForConversation(conversationId, { userId: authenticatedUserId }, { createIfMissing: true })
          .catch(() => null);
        if (memoryDocument?.content) {
          memoryDocumentChars = String(memoryDocument.content).length;
          const documentRouteContext = conversationContextBuilder.buildRouterContext(memoryDocument.content);
          routeContext.currentTopic = documentRouteContext.currentTopic;
          routeContext.activeReferences = documentRouteContext.activeReferences;
          routeContext.hasPreviousUploadedImage =
            routeContext.hasPreviousUploadedImage || documentRouteContext.hasPreviousUploadedImage;
          routeContext.hasPreviousGeneratedImage =
            routeContext.hasPreviousGeneratedImage || documentRouteContext.hasPreviousGeneratedImage;
          routeContext.lastImageKind = routeContext.hasCurrentImageAttachment
            ? 'uploaded'
            : documentRouteContext.hasPreviousGeneratedImage
              ? 'generated'
              : documentRouteContext.hasPreviousUploadedImage
                ? 'uploaded'
                : routeContext.lastImageKind;
        }
      }
      const rawMessage = typeof message === 'string' ? message.trim() : '';
      let documentContext = { block: '', chars: 0, documents: [] };
      if (requestedDocumentIds.length) {
        try {
          documentContext = await documentRepository.getContext({
            ids: requestedDocumentIds, ownerUserId: authenticatedUserId, conversationId,
            question: rawMessage || 'این فایل را خلاصه کن.'
          });
          documentContext.attachments = documentContext.documents.filter((document) => newlyAttachedDocumentIds.includes(document.documentId));
        } catch (documentError) {
          return res.status(documentError?.statusCode || 500).json({
            error: documentError?.code || 'DOCUMENT_READ_FAILED',
            message: documentError?.statusCode === 404 ? 'فایل پیدا نشد.' : 'خواندن فایل انجام نشد.'
          });
        }
      }
      const preliminaryIntentResult = await detectChatIntent({
        message: rawMessage,
        hasAttachedImages: routeContext.hasCurrentImageAttachment,
        hasRecentImage: routeContext.hasPreviousUploadedImage || routeContext.hasPreviousGeneratedImage,
        classify: null
      });
      const preliminaryIntent = requestedDocumentIds.length ? 'chat' : normalizeIntentForChat(preliminaryIntentResult.intent);
      const pendingStudioRequest = ownedMessages.at(-1)?.imageStudioClarification;
      const shouldRedirectToImageStudio = !requestedDocumentIds.length && (
        isImageStudioRequest(rawMessage, routeContext) ||
        preliminaryIntent === 'image_generation' ||
        preliminaryIntent === 'image_edit');
      if (!requestedDocumentIds.length && (shouldRedirectToImageStudio || pendingStudioRequest)) {
        if (isUnsafeImagePrompt(rawMessage)) {
          return res.json({ intent: 'chat', reply: getSafeAlternativeMessage(), conversationId, imageStudioRedirect: false });
        }
        const result = await imageStudioHandoffService.prepare({
          userId: authenticatedUserId, conversationId, message: rawMessage,
          clientMessageId: clientMessageId || turnId,
          mode: pendingStudioRequest?.mode || (looksLikeImageEditRequest(rawMessage, {
            hasImageContext: routeContext.hasCurrentImageAttachment || routeContext.hasPreviousUploadedImage || routeContext.hasPreviousGeneratedImage,
            hasAttachedImage: routeContext.hasCurrentImageAttachment
          }) ? 'edit' : 'generate'),
          imageIds, requestId: res.locals.requestId, pendingRequest: pendingStudioRequest
        });
        if (!result.continueChat) return res.json(result);
      }
      // An image-understanding turn with no attached image looks at the images of the latest history item.
      // Their permission is checked here too, before a turn is begun and before any Noa is reserved, so a
      // reference the user may no longer use (a revoked share, someone else's image) stops the request
      // without a reservation. The vision service checks again before any byte reaches a provider.
      if (
        !shouldRedirectToImageStudio &&
        preliminaryIntent === 'image_understanding' &&
        requestedImageIds.length === 0 &&
        uploadedImagesRepository && typeof uploadedImagesRepository.assertAccess === 'function'
      ) {
        const historyImageIds = uploadedImageIdsFromHistory(history);
        if (historyImageIds.length > 0) {
          try {
            await uploadedImagesRepository.assertAccess(historyImageIds, authenticatedUserId, 'use_in_chat');
          } catch (imageError) {
            if (imageError?.code === 'IMAGE_NOT_FOUND') {
              return res.status(404).json({ error: 'IMAGE_NOT_FOUND', message: 'تصویر پیدا نشد.' });
            }
            throw imageError;
          }
        }
      }
      if (!shouldRedirectToImageStudio) {
        if (!chatTurnsRepository) {
          return res.status(500).json({
            error: wantsStream ? 'CHAT_STREAM_NOT_CONFIGURED' : 'CHAT_TURN_STORE_NOT_CONFIGURED'
          });
        }

        const operationTurnId = wantsStream
          ? String(turnId || '').trim()
          : createNonStreamTurnId(turnId, clientMessageId);
        if (
          wantsStream &&
          (!STREAM_ID_PATTERN.test(operationTurnId) || !STREAM_ID_PATTERN.test(String(attemptId || '')))
        ) {
          return res.status(400).json({
            error: 'INVALID_STREAM_IDS',
            message: 'turnId و attemptId معتبر نیستند.'
          });
        }
        if (!operationTurnId) {
          return res.status(400).json({
            error: 'IDEMPOTENCY_KEY_REQUIRED',
            message: 'برای درخواست گفتگو turnId یا clientMessageId لازم است.'
          });
        }

        const normalizedUserMessage = rawMessage || (requestedDocumentIds.length ? 'این فایل را خلاصه کن.' : (
          preliminaryIntent === 'image_understanding'
            ? 'لطفاً محتوای عکس را توضیح بده.'
            : '📷 عکس ارسال شد'
        ));
        const existingTurn = await chatTurnsRepository.getTurn(operationTurnId);
        if (existingTurn && String(existingTurn.user_id) !== authenticatedUserId) {
          return res.status(409).json({ error: 'TURN_ID_CONFLICT' });
        }
        if (existingTurn) {
          try {
            await assertStoredTurnAccess({ turn: existingTurn, userId: authenticatedUserId, conversationsRepository, conversationId });
          } catch (error) {
            if (error?.code === 'TURN_NOT_FOUND') return res.status(404).json({ error: 'TURN_NOT_FOUND' });
            throw error;
          }
        }
        if (existingTurn?.status === 'completed') {
          const replayReply = String(existingTurn.reply || '');
          if (wantsStream) {
            openStreamResponse(res);
            writeStreamEvent(res, {
              type: 'meta',
              status: 'streaming',
              turnId: operationTurnId,
              attemptId,
              intent: existingTurn.intent,
              imageStudioRedirect: false,
              replay: true
            });
            writeStreamEvent(res, {
              type: 'delta',
              turnId: operationTurnId,
              attemptId,
              delta: replayReply
            });
            writeStreamEvent(res, {
              type: 'done',
              status: 'completed',
              turnId: operationTurnId,
              attemptId,
              intent: existingTurn.intent,
              reply: replayReply,
              conversationId: existingTurn.conversation_id,
              imageStudioRedirect: false,
              replay: true
            });
            return res.end();
          }
          return res.json({
            intent: existingTurn.intent,
            reply: replayReply,
            assistantText: replayReply,
            conversationId: existingTurn.conversation_id,
            messages: [],
            replay: true
          });
        }
        if (existingTurn?.status === 'needs_review') {
          return res.status(409).json({ error: 'CHAT_RECOVERY_REVIEW_REQUIRED',
            message: 'این درخواست پرداخت شده و نیاز به بررسی دارد؛ برای آن هزینهٔ تازه‌ای ثبت نمی‌شود.' });
        }
        if (existingTurn?.status === 'streaming') {
          return res.status(409).json({
            error: 'TURN_IN_PROGRESS',
            message: 'این پاسخ هنوز در حال تولید است.'
          });
        }

        const isTerminalRetry = Boolean(
          existingTurn &&
          (existingTurn.status === 'failed' || existingTurn.status === 'cancelled')
        );
        if (isTerminalRetry && !STREAM_ID_PATTERN.test(String(attemptId || ''))) {
          return res.status(409).json({
            error: 'NEW_ATTEMPT_ID_REQUIRED',
            message: 'برای تلاش دوباره attemptId جدید لازم است.'
          });
        }

        // Web search needs the streamed reply and a plain text chat; on any
        // other turn (an attached image, an image request) the flag is ignored
        // and no fee is taken. A refusal here happens before anything is held.
        if (requestedWebSearch) {
          if (!wantsStream) {
            return res.status(400).json({
              error: 'WEB_SEARCH_STREAM_REQUIRED',
              message: 'جستجوی عمیق فقط با پاسخ زنده کار می‌کند.'
            });
          }
          if (preliminaryIntent === 'chat' && !routeContext.hasCurrentImageAttachment) {
            try {
              searchPlan = await resolveWebSearchPlan({ ...requestedWebSearch, settingsSource });
            } catch (searchError) {
              if (searchError?.code === 'WEB_SEARCH_UNAVAILABLE') {
                return res.status(409).json({
                  error: 'WEB_SEARCH_UNAVAILABLE',
                  message: 'جستجوی عمیق فعلاً در دسترس نیست.'
                });
              }
              throw searchError;
            }
          }
        }

        const { turn: preparedTurn, created } = await chatTurnsRepository.beginTurn({
          turnId: operationTurnId,
          userId: authenticatedUserId,
          conversationId,
          clientMessageId,
          userMessage: normalizedUserMessage,
          intent: preliminaryIntent
        });
        // Another request may have won the unique turn_id between getTurn and beginTurn.
        // Recheck the actual stored row before claiming an execution lease or reserving Noa.
        if (!created) await assertStoredTurnAccess({ turn: preparedTurn, userId: authenticatedUserId, conversationsRepository, conversationId });
        if (!created) {
          const claimed = typeof chatTurnsRepository.claimTurnForExecution === 'function'
            ? await chatTurnsRepository.claimTurnForExecution(operationTurnId)
            : false;
          if (!claimed) {
            return res.status(409).json({
              error: 'TURN_IN_PROGRESS',
              message: 'این پاسخ هنوز در حال تولید است.'
            });
          }
        }

        if (typeof chatTurnsRepository.acquireExecutionLease === 'function') {
          const owner = crypto.randomUUID();
          if (!await chatTurnsRepository.acquireExecutionLease(operationTurnId, owner)) {
            return res.status(409).json({ error: 'TURN_IN_PROGRESS', message: 'این پاسخ هنوز در حال بررسی یا تولید است.' });
          }
          executionLeaseOwner = owner;
          executionLeaseTurnId = operationTurnId;
          let heartbeatBusy = false;
          executionHeartbeat = setInterval(() => {
            if (heartbeatBusy) return;
            heartbeatBusy = true;
            assertExecutionLease().catch(() => {
              executionLeaseLost = true;
              executionAbort?.abort();
            }).finally(() => { heartbeatBusy = false; });
          }, 20_000);
          executionHeartbeat.unref?.();
        }
        if (wantsStream) {
          await chatTurnsRepository.beginAttempt({ attemptId, turnId: operationTurnId, leaseOwner: executionLeaseOwner || undefined });
        }

        const billingOperationId = isTerminalRetry
          ? `${operationTurnId}:${attemptId}`
          : operationTurnId;
        const billingReferenceId = isTerminalRetry ? attemptId : operationTurnId;
        let reservation;
        try {
          const billingProfile = typeof aiService?.getChatBillingProfile === 'function'
            ? await aiService.getChatBillingProfile({
              webSearch: searchPlan?.profile || null, settingsSource, codeMode, message: rawMessage,
              hasAttachments: requestedDocumentIds.length > 0 || routeContext.hasCurrentImageAttachment
            }).catch(() => null)
            : null;
          const contextPlan = typeof aiService?.getContextPlan === 'function'
            ? await aiService.getContextPlan(authenticatedUserId, settingsSource).catch(() => null)
            : null;
          reservation = await reserveChatNoa({
            userId: authenticatedUserId,
            operationId: billingOperationId,
            referenceId: billingReferenceId,
            message: normalizedUserMessage,
            conversationId,
            imageIds,
            documentIds: requestedDocumentIds,
            intent: preliminaryIntent,
            webSearch: searchPlan ? searchPlan.level : null,
            tokenEstimate: estimateChatTurnTokens({
              profile: billingProfile,
              message: rawMessage,
              history: ownedMessages,
              imageCount: Array.isArray(imageIds) ? imageIds.length : 0,
              documentChars: documentContext.chars,
              memoryChars: memoryDocumentChars,
              // The model is shown a bounded window of recent turns, not the whole stored conversation.
              historyTokens: contextPlan?.historyBudgetTokens > 0 ? contextPlan.historyBudgetTokens : null
            })
          });
          if (reservation.status === 'captured' || reservation.status === 'released') {
            const error = new Error('NOA_RESERVATION_NOT_EXECUTABLE');
            error.code = 'NOA_RESERVATION_NOT_EXECUTABLE';
            error.statusCode = 409;
            throw error;
          }
          if (typeof chatTurnsRepository.setNoaReservation === 'function') {
            await chatTurnsRepository.setNoaReservation(operationTurnId, reservation.reservationId, { leaseOwner: executionLeaseOwner || undefined });
          }
          usageMark = usageMeter ? usageMeter.entries.length : 0;
          if (reservation.pricingMode === 'token') tokenReservationId = reservation.reservationId;
        } catch (billingError) {
          if (wantsStream) {
            await finishChatAttempt({
              attemptId,
              status: 'failed',
              errorCode: String(billingError?.code || 'NOA_RESERVE_FAILED')
            }).catch(() => undefined);
          }
          await markChatTurn({
            turnId: operationTurnId,
            status: 'failed',
            errorCode: String(billingError?.code || 'NOA_RESERVE_FAILED')
          }).catch(() => undefined);
          throw billingError;
        }

        preparedChatOperation = {
          turn: preparedTurn,
          created,
          isTerminalRetry,
          turnId: operationTurnId,
          attemptId: wantsStream ? String(attemptId) : '',
          normalizedUserMessage,
          preliminaryIntent,
          reservation
        };
        if (wantsStream) {
          streamPreflightReservation = reservation;
          streamPreflightTurnId = operationTurnId;
          streamPreflightAttemptId = String(attemptId);
        } else {
          nonStreamTurnId = operationTurnId;
          nonStreamReservation = reservation;
        }
      }

      let optimizedInput = {
        originalText: rawMessage,
        optimizedTextEn: rawMessage,
        needsClarification: false,
        clarificationQuestionFa: null,
        status: 'skipped',
        fallbackUsed: false
      };
      // Experimental switch for the CHAT optimizer only (input_optimizer.chat_mode).
      // Default and any failure: the optimizer runs, exactly as before. The
      // image and video studios call the optimizer themselves and are not
      // affected by this.
      let optimizerEnabledForChat = true;
      if (typeof aiService?.getPromptFlags === 'function') {
        const promptFlags = await aiService.getPromptFlags(authenticatedUserId, { source: settingsSource }).catch(() => null);
        if (promptFlags && promptFlags.optimizerChatEnabled === false) optimizerEnabledForChat = false;
      }
      // A text turn with no picture around is answered from the words the child
      // wrote: the chat model already gets the original text, so the rewrite
      // would only add a model call before the first word. Pictures still need
      // it: routing and image understanding read the rewritten request.
      const hasImageContext = routeContext.hasCurrentImageAttachment
        || routeContext.hasPreviousUploadedImage
        || routeContext.hasPreviousGeneratedImage;
      if (
        hasImageContext &&
        !shouldRedirectToImageStudio &&
        rawMessage &&
        !requestedDocumentIds.length &&
        optimizerEnabledForChat &&
        inputOptimizerService &&
        typeof inputOptimizerService.optimizeInput === 'function'
      ) {
        optimizedInput = await inputOptimizerService.optimizeInput({
          text: rawMessage,
          operationId: String(turnId || clientMessageId || res.locals.requestId),
          operationType: 'chat',
          conversationId,
          turnId,
          attemptId,
          userId: authenticatedUserId || null,
          signal: null,
          hasImages: routeContext.hasCurrentImageAttachment
        });
      }
      if (optimizedInput.needsClarification) {
        const clarificationText = optimizedInput.clarificationQuestionFa;
        const captured = await captureChatNoa(preparedChatOperation.reservation.reservationId, {
          turnId: preparedChatOperation.turnId,
          attemptId: preparedChatOperation.attemptId || null,
          output: 'clarification'
        });
        if (wantsStream) {
          streamPreflightSettled = captured.status === 'captured';
          await finishChatAttempt({
            attemptId: preparedChatOperation.attemptId,
            status: 'completed'
          });
        } else {
          nonStreamOutputProduced = true;
          nonStreamCaptured = captured.status === 'captured';
        }
        await markChatTurn({
          turnId: preparedChatOperation.turnId,
          status: 'completed',
          reply: clarificationText,
          model: null
        });
        const payload = {
          intent: 'clarification', status: 'CLARIFICATION_REQUIRED', needsClarification: true,
          assistantText: clarificationText, clarificationQuestionFa: clarificationText
        };
        if (wantsStream) {
          openStreamResponse(res);
          writeStreamEvent(res, { type: 'meta', status: 'clarification_required', turnId: turnId || null, attemptId: attemptId || null, intent: 'clarification' });
          writeStreamEvent(res, { type: 'done', status: 'clarification_required', turnId: turnId || null, attemptId: attemptId || null, intent: 'clarification', reply: clarificationText });
          return res.end();
        }
        return res.json(payload);
      }
      const optimizedMessage = optimizedInput.optimizedTextEn || rawMessage;
      let intentResult = null;
      let routeResult = null;
      if (!shouldRedirectToImageStudio && !requestedDocumentIds.length && intentRouterService && typeof intentRouterService.route === 'function') {
        routeResult = await intentRouterService.route({
          userMessage: optimizedMessage,
          ...routeContext
        }).catch((error) => ({
          ok: false,
          status: 'router_exception',
          metadata: {
            source: 'heuristic_fallback',
            status: 'router_exception',
            errorType: error?.code || 'router_exception'
          },
          settings: { fallbackToHeuristic: true }
        }));
      }

      if (requestedDocumentIds.length) {
        intentResult = { intent: 'chat', confidence: 'high', source: 'document_attachment', metadata: null };
      } else if (shouldRedirectToImageStudio) {
        intentResult = await detectChatIntent({
          message: rawMessage,
          hasAttachedImages: routeContext.hasCurrentImageAttachment,
          hasRecentImage: routeContext.hasPreviousUploadedImage || routeContext.hasPreviousGeneratedImage,
          classify: null
        });
        intentResult.metadata = { source: 'deterministic_image_route' };
      } else if (routeResult?.ok && routeResult.route) {
        intentResult = {
          intent: routeResult.route.intent,
          confidence: 'high',
          source: 'intent_router',
          route: routeResult.route,
          metadata: routeResult.metadata || null
        };
      } else if (!routeResult || routeResult.settings?.fallbackToHeuristic !== false || routeResult.metadata?.fallbackToHeuristic !== false) {
        const fallbackIntent = await detectChatIntent({
          message: rawMessage,
          hasAttachedImages: routeContext.hasCurrentImageAttachment,
          hasRecentImage: routeContext.hasPreviousUploadedImage || routeContext.hasPreviousGeneratedImage,
          classify: null
        });
        intentResult = {
          ...fallbackIntent,
          source: 'heuristic_fallback',
          metadata: routeResult?.metadata || null
        };
      } else {
        intentResult = {
          intent: 'chat',
          confidence: 'low',
          source: 'intent_router_failed_no_fallback',
          metadata: routeResult?.metadata || null
        };
      }

      intentResult = {
        ...intentResult,
        intent: normalizeIntentForChat(intentResult.intent)
      };
      if (
        preparedChatOperation &&
        chatTurnsRepository &&
        typeof chatTurnsRepository.setIntent === 'function'
      ) {
        await chatTurnsRepository.setIntent(preparedChatOperation.turnId, intentResult.intent, { leaseOwner: executionLeaseOwner || undefined });
      }
      // A turn the router sends away from plain chat carries no search; it is
      // still priced by its tokens.
      if (searchPlan && intentResult.intent !== 'chat') searchPlan = null;

      if (intentResult.intent === 'image_generation' || intentResult.intent === 'image_edit') {
        // Defense in depth: no router/fallback may execute an image job from chat.
        if (preparedChatOperation?.reservation) {
          await releaseChatNoa(preparedChatOperation.reservation.reservationId, 'routed_to_image_studio');
          streamPreflightSettled = true;
          nonStreamReservation = null;
        }
        return res.json(await imageStudioHandoffService.prepare({
          userId: authenticatedUserId, conversationId, message: rawMessage,
          clientMessageId: clientMessageId || turnId,
          mode: intentResult.intent === 'image_edit' ? 'edit' : 'generate',
          imageIds, requestId: res.locals.requestId
        }));
      }

      if (intentResult.intent === 'video_generation') {
        if (preparedChatOperation?.reservation) {
          await releaseChatNoa(
            preparedChatOperation.reservation.reservationId,
            'routed_to_video_studio',
            { turnId: preparedChatOperation.turnId }
          ).catch(() => undefined);
          if (wantsStream && preparedChatOperation.attemptId) {
            await finishChatAttempt({
              attemptId: preparedChatOperation.attemptId,
              status: 'cancelled',
              errorCode: 'VIDEO_FINAL_ACTION_ROUTE_REQUIRED'
            }).catch(() => undefined);
            streamPreflightSettled = true;
          }
          await markChatTurn({
            turnId: preparedChatOperation.turnId,
            status: 'cancelled',
            errorCode: 'VIDEO_FINAL_ACTION_ROUTE_REQUIRED'
          }).catch(() => undefined);
          nonStreamReservation = null;
        }
        return res.status(409).json({
          error: 'VIDEO_FINAL_ACTION_ROUTE_REQUIRED',
          message: 'برای ساخت ویدیو، درخواست را در استودیوی ویدیو تکمیل کن.',
          videoStudioRedirect: true
        });
      }

      const titleOwnerId = String(authenticatedUserId).trim();
      const queueTitleGeneration = async () => {
        if (
          titleGenerationTask ||
          !titleOwnerId ||
          !conversationId ||
          !conversationTitleService ||
          typeof conversationTitleService.queue !== 'function' ||
          (!rawMessage && !routeContext.hasCurrentImageAttachment) ||
          intentResult.intent === 'image_understanding'
        ) {
          return titleGenerationTask;
        }
        await conversationsRepository.ensureConversation(titleOwnerId, conversationId, { title: '', messages: [] }).catch(() => null);
        titleGenerationTask = conversationTitleService.queue({
          userId: titleOwnerId,
          conversationId,
          originalText: rawMessage,
          optimizedTextEn: optimizedInput.optimizedTextEn || '',
          intent: intentResult.intent,
          requestType: intentResult.intent,
          visionSummary: ''
        }).catch(() => ({ status: 'failed', title: null }));
        return titleGenerationTask;
      };

      if (wantsStream) {
        if (!preparedChatOperation?.reservation) {
          const error = new Error('CHAT_NOA_PREFLIGHT_MISSING');
          error.code = 'CHAT_NOA_PREFLIGHT_MISSING';
          error.statusCode = 503;
          throw error;
        }
        const normalizedUserMessage = preparedChatOperation.normalizedUserMessage;
        const streamReservation = preparedChatOperation.reservation;

        await queueTitleGeneration();
        let streamOutputProduced = false;
        let streamCaptured = false;
        let streamCharge = null;
        const captureStreamOutput = async () => {
          streamOutputProduced = true;
          if (streamCaptured) return;
          // A token-billed turn is settled once, after the reply and its usage
          // are complete; capturing at the first delta would fix the price early.
          if (streamReservation.reservationId === tokenReservationId) return;
          const captured = await captureChatNoa(streamReservation.reservationId, {
            turnId,
            attemptId,
            output: 'partial_or_complete'
          });
          streamCaptured = captured.status === 'captured';
          streamPreflightSettled = streamCaptured;
        };
        const providerAbort = new AbortController();
        executionAbort = providerAbort;
        if (executionLeaseLost) throw leaseError();
        const abortOnDisconnect = () => {
          if (!res.writableEnded) providerAbort.abort();
        };
        req.once('aborted', abortOnDisconnect);
        req.once('close', () => {
          if (req.aborted) abortOnDisconnect();
        });
        res.once('error', abortOnDisconnect);
        res.once('close', abortOnDisconnect);
        const streamSocket = req.socket || res.socket;
        if (streamSocket) {
          streamSocket.once('close', abortOnDisconnect);
          streamSocket.once('error', abortOnDisconnect);
          if (streamSocket.destroyed) providerAbort.abort();
        }
        openStreamResponse(res);
        if (req.aborted || res.destroyed) providerAbort.abort();
        if (!writeStreamEvent(res, {
          type: 'meta',
          status: 'streaming',
          turnId,
          attemptId,
          intent: intentResult.intent,
          imageStudioRedirect: shouldRedirectToImageStudio
        })) providerAbort.abort();

        if (titleGenerationTask) {
          void titleGenerationTask.then((titleResult) => {
            if (titleResult?.title && !res.destroyed && !res.writableEnded) {
              writeStreamEvent(res, { type: 'title', conversationId, title: titleResult.title, titleStatus: titleResult.status });
            }
          });
        }

        // A search turn can take a while before the first word arrives, and
        // whether the model searches is only known once it answers. So the
        // client is told the answer is being worked on, not that a search is
        // running, and the connection stays busy until the answer starts.
        let searchTicker = null;
        const stopSearchTicker = () => {
          if (searchTicker) clearInterval(searchTicker);
          searchTicker = null;
        };
        if (searchPlan) {
          const announceSearch = () => writeStreamEvent(res, {
            type: 'status', phase: 'working', turnId, attemptId, level: searchPlan?.level
          });
          announceSearch();
          searchTicker = setInterval(announceSearch, 8000);
          searchTicker.unref?.();
        }
        try {
          let streamResult;
          if (intentResult.intent === 'image_understanding') {
            streamResult = await imageUnderstandingService.streamAnalyzeChatImages({
              req,
              res,
              userId: authenticatedUserId,
              message: optimizedMessage || normalizedUserMessage,
              imageIds,
              history,
              requestId: res.locals.requestId,
              signal: providerAbort.signal,
              onDelta: async (delta) => {
                if (String(delta || '').length > 0) await captureStreamOutput();
                if (!writeStreamEvent(res, { type: 'delta', turnId, attemptId, delta })) providerAbort.abort();
              }
            });
            if (!titleGenerationTask && titleOwnerId && conversationTitleService && typeof conversationTitleService.queue === 'function') {
              titleGenerationTask = conversationTitleService.queue({
                userId: titleOwnerId,
                conversationId,
                originalText: rawMessage,
                optimizedTextEn: optimizedInput.optimizedTextEn || '',
                intent: intentResult.intent,
                requestType: intentResult.intent,
                // This ephemeral summary is never persisted as conversation history or memory.
                visionSummary: String(streamResult.answer || '').slice(0, 600)
              }).catch(() => ({ status: 'failed', title: null }));
              void titleGenerationTask.then((titleResult) => {
                if (titleResult?.title && !res.destroyed && !res.writableEnded) {
                  writeStreamEvent(res, { type: 'title', conversationId, title: titleResult.title, titleStatus: titleResult.status });
                }
              });
            }
            await aiService.persistVisionChatTurn({
              withPersistence,
              userId: authenticatedUserId,
              profile: effectiveProfile,
              conversationId,
              userMessage: rawMessage || normalizedUserMessage,
              assistantText: streamResult.answer,
              requestId: res.locals.requestId,
              clientMessageId,
              imageIds,
              diagnostics: streamResult.diagnostics,
              turnId
            });
            streamResult = { ...streamResult, reply: streamResult.answer };
          } else {
            streamResult = await aiService.streamChatMessage({
              withPersistence,
              settingsSource,
              codeMode,
              message: optimizedMessage || normalizedUserMessage,
              originalMessage: rawMessage || normalizedUserMessage,
              userId: authenticatedUserId,
              profile: effectiveProfile,
              history,
              conversationId,
              imageIds,
              documentContext,
              requestId: res.locals.requestId,
              turnId,
              signal: providerAbort.signal,
              webSearch: searchPlan ? { ...searchPlan.profile } : null,
              onDelta: async (delta) => {
                stopSearchTicker();
                if (String(delta || '').length > 0) await captureStreamOutput();
                if (!writeStreamEvent(res, { type: 'delta', turnId, attemptId, delta })) providerAbort.abort();
              }
            });
          }

          if (providerAbort.signal.aborted || req.aborted || res.destroyed) {
            const abortError = new Error('PROVIDER_REQUEST_ABORTED');
            abortError.code = 'PROVIDER_REQUEST_ABORTED';
            throw abortError;
          }

          if (String(streamResult.reply || '').length > 0) {
            await captureStreamOutput();
          }
          if (!streamOutputProduced) {
            const emptyError = new Error('EMPTY_UPSTREAM_REPLY');
            emptyError.code = 'EMPTY_UPSTREAM_REPLY';
            throw emptyError;
          }
          if (streamReservation.reservationId === tokenReservationId && !streamCaptured) {
            const settled = await captureChatNoa(streamReservation.reservationId, {
              turnId,
              attemptId,
              output: 'complete'
            });
            streamCaptured = settled.status === 'captured';
            streamPreflightSettled = settled.status === 'captured' || settled.status === 'released';
            streamCharge = chargeSummary(settled);
          } else {
            streamCharge = chargeSummary({ ...streamReservation, status: 'captured' });
            recordShadowUsage(streamReservation);
          }
          await markChatTurn({
            turnId,
            status: 'completed',
            reply: streamResult.reply,
            model: streamResult.model,
            tokenUsage: streamResult.tokenUsage
          });
          await finishChatAttempt({ attemptId, status: 'completed' });
          writeStreamEvent(res, {
            type: 'done',
            status: 'completed',
            turnId,
            attemptId,
            intent: intentResult.intent,
            reply: streamResult.reply,
            conversationId: streamResult.conversationId || conversationId,
            imageStudioRedirect: shouldRedirectToImageStudio,
            noaCharge: streamCharge,
            ...(searchPlan ? {
              webSearch: streamResult.webSearch || { level: searchPlan.level, queries: [], sources: [] }
            } : {})
          });
          return res.end();
        } catch (streamError) {
          if (executionLeaseLost || streamError?.code === 'CHAT_EXECUTION_LEASE_LOST') {
            if (!res.destroyed && !res.writableEnded) {
              writeStreamEvent(res, { type: 'error', turnId, attemptId, error: 'CHAT_EXECUTION_LEASE_LOST',
                message: 'وضعیت این درخواست در حال بازیابی است؛ صفحه را تازه‌سازی کن.', retryable: false });
              res.end();
            }
            return;
          }
          const cancelled = providerAbort.signal.aborted || streamError?.name === 'AbortError' || streamError?.code === 'PROVIDER_REQUEST_ABORTED';
          const status = cancelled ? 'cancelled' : 'failed';
          const errorCode = cancelled ? 'CANCELLED' : String(streamError?.code || 'STREAM_FAILED');
          // A search is paid for the moment it starts, so a search turn that is
          // cancelled before the first word is still settled from what it used;
          // otherwise pressing stop would make every search free.
          if (streamOutputProduced || (searchPlan && cancelled)) {
            await captureChatNoa(streamReservation.reservationId, {
              turnId,
              attemptId,
              output: 'partial',
              terminalStatus: status
            }).then((snapshot) => {
              streamPreflightSettled = snapshot.status === 'captured';
            }).catch(async (captureError) => {
              await errorsRepository.logError(
                'noa_stream_capture_failed',
                '/api/chat',
                null,
                String(captureError?.message || captureError)
              ).catch(() => undefined);
            });
          } else {
            await releaseChatNoa(streamReservation.reservationId, status, {
              turnId,
              attemptId,
              errorCode
            }).then((snapshot) => {
              streamPreflightSettled = snapshot.status === 'released';
            }).catch(async (releaseError) => {
              await errorsRepository.logError(
                'noa_stream_release_failed',
                '/api/chat',
                null,
                String(releaseError?.message || releaseError)
              ).catch(() => undefined);
            });
          }
          if (!cancelled) {
            await errorsRepository.logError(
              'chat_stream_failed',
              '/api/chat',
              Number(streamError?.details?.status) || null,
              JSON.stringify({
                turnId,
                attemptId,
                code: errorCode,
                name: streamError?.name || null,
                message: streamError instanceof Error ? streamError.message : String(streamError || ''),
                details: streamError?.details || null
              })
            ).catch(() => undefined);
          }
          await finishChatAttempt({ attemptId, status, errorCode }).catch(() => undefined);
          await markChatTurn({ turnId, status, errorCode }).catch(() => undefined);
          if (!res.destroyed && !res.writableEnded) {
            writeStreamEvent(res, {
              type: status === 'cancelled' ? 'cancelled' : 'error',
              status,
              turnId,
              attemptId,
              error: errorCode,
              message: cancelled ? 'پاسخ متوقف شد.' : 'ارتباط با مدل قطع شد. برای تلاش مجدد روی دکمه بزن.',
              retryable: !cancelled
            });
            res.end();
          }
          return undefined;
        } finally {
          stopSearchTicker();
          res.removeListener('close', abortOnDisconnect);
        }
      }

      if (!preparedChatOperation?.reservation || !nonStreamReservation) {
        const error = new Error('CHAT_NOA_PREFLIGHT_MISSING');
        error.code = 'CHAT_NOA_PREFLIGHT_MISSING';
        error.statusCode = 503;
        throw error;
      }
      await queueTitleGeneration();

      if (intentResult.intent === 'image_understanding') {
        try {
          const visionResult = await imageUnderstandingService.analyzeChatImages({
            req,
            res,
            userId: authenticatedUserId,
            message: optimizedMessage || rawMessage,
            imageIds,
            history,
            requestId: res.locals.requestId
          });
          if (!titleGenerationTask && titleOwnerId && conversationTitleService && typeof conversationTitleService.queue === 'function') {
            titleGenerationTask = conversationTitleService.queue({
              userId: titleOwnerId,
              conversationId,
              originalText: rawMessage,
              optimizedTextEn: optimizedInput.optimizedTextEn || '',
              intent: intentResult.intent,
              requestType: intentResult.intent,
              visionSummary: String(visionResult.answer || '').slice(0, 600)
            }).catch(() => ({ status: 'failed', title: null }));
          }
          const userVisionPrompt =
            typeof message === 'string' && message.trim() ? message.trim() : 'لطفاً محتوای عکس را توضیح بده.';
          const composedResult = await aiService.composeVisionChatReply({
            userId: authenticatedUserId,
            profile: effectiveProfile,
            conversationId,
            userMessage: optimizedMessage || userVisionPrompt,
            visionAnalysis: visionResult.answer,
            requestId: res.locals.requestId
          });
          const finalAssistantText = composedResult.reply;
          nonStreamOutputProduced = String(finalAssistantText || '').length > 0;
          if (!nonStreamOutputProduced) {
            const emptyError = new Error('EMPTY_UPSTREAM_REPLY');
            emptyError.code = 'EMPTY_UPSTREAM_REPLY';
            throw emptyError;
          }
          const captured = await captureChatNoa(nonStreamReservation.reservationId, {
            turnId: nonStreamTurnId,
            output: 'complete',
            intent: 'image_understanding'
          });
          nonStreamCaptured = captured.status === 'captured';
          const visionCharge = chargeSummary(captured);
          recordShadowUsage(nonStreamReservation);
          const persisted = await aiService.persistVisionChatTurn({
            withPersistence,
            turnId: nonStreamTurnId,
            userId: authenticatedUserId,
            profile: effectiveProfile,
            conversationId,
            userMessage: rawMessage || userVisionPrompt,
            assistantText: finalAssistantText,
            requestId: res.locals.requestId,
            clientMessageId,
            imageIds,
            diagnostics: {
              ...visionResult.diagnostics,
              visionModel: visionResult.model || visionResult.diagnostics?.model || null,
              chatModel: composedResult.model || null,
              chatResponseTimeMs: composedResult.responseTimeMs
            }
          });

          await markChatTurn({
            turnId: nonStreamTurnId,
            status: 'completed',
            reply: finalAssistantText,
            model: composedResult.model || visionResult.model || null
          });

          return res.json({
            intent: 'image_understanding',
            reply: finalAssistantText,
            messages: persisted.messages,
            diagnostics: {
              ...visionResult.diagnostics,
              finalResponseModel: composedResult.model || null,
              pipeline: 'vision_then_chat'
            },
            intentRouter: intentResult.metadata || null,
            noaCharge: visionCharge
          });
        } catch (visionError) {
          const assistantText = publicVisionErrorMessage(visionError);
          const statusCode =
            visionError?.code === 'IMAGE_NOT_FOUND' ? 404 :
            visionError?.code === 'UNSUPPORTED_IMAGE_FORMAT' ? 400 :
            visionError?.code === 'IMAGE_TOO_LARGE' ? 413 :
            visionError?.code === 'VISION_TIMEOUT' ? 504 :
            visionError?.code === 'API_KEY_MISSING' ? 500 :
            502;
          const persisted = await aiService.persistVisionChatTurn({
            withPersistence,
            turnId: nonStreamTurnId,
            errorCode: visionError?.code || 'VISION_ANALYZE_FAILED',
            userId: authenticatedUserId,
            profile: effectiveProfile,
            conversationId,
            userMessage: typeof message === 'string' && message.trim() ? message.trim() : 'لطفاً محتوای عکس را توضیح بده.',
            assistantText,
            requestId: res.locals.requestId,
            clientMessageId,
            imageIds,
            diagnostics: {
              status: 'error',
              errorCode: visionError?.code || 'VISION_ANALYZE_FAILED'
            }
          }).catch(() => ({ messages: [] }));
          if (nonStreamReservation && !nonStreamOutputProduced) {
            await releaseChatNoa(nonStreamReservation.reservationId, 'vision_failed', {
              turnId: nonStreamTurnId,
              errorCode: visionError?.code || 'VISION_ANALYZE_FAILED'
            }).catch(() => undefined);
          }
          await markChatTurn({
            turnId: nonStreamTurnId,
            status: 'failed',
            errorCode: visionError?.code || 'VISION_ANALYZE_FAILED'
          }).catch(() => undefined);
          return res.json({
            intent: 'image_understanding',
            status: 'ERROR',
            assistantText,
            error: visionError?.code || 'VISION_ANALYZE_FAILED',
            statusCode,
            messages: persisted.messages,
            intentRouter: intentResult.metadata || null
          });
        }
      }

      const result = await aiService.sendChatMessage({
        withPersistence,
        settingsSource,
        codeMode,
        turnId: nonStreamTurnId,
        message: optimizedMessage || (requestedDocumentIds.length ? 'این فایل را خلاصه کن.' : rawMessage),
        originalMessage: rawMessage || (requestedDocumentIds.length ? 'این فایل را خلاصه کن.' : ''),
        userId: authenticatedUserId,
        profile: effectiveProfile,
        history,
        conversationId,
        imageIds,
        documentContext,
        requestId: res.locals.requestId
      });

      nonStreamOutputProduced = String(result?.reply || '').length > 0;
      if (!nonStreamOutputProduced) {
        const emptyError = new Error('EMPTY_UPSTREAM_REPLY');
        emptyError.code = 'EMPTY_UPSTREAM_REPLY';
        throw emptyError;
      }
      const captured = await captureChatNoa(nonStreamReservation.reservationId, {
        turnId: nonStreamTurnId,
        output: 'complete',
        intent: 'chat'
      });
      nonStreamCaptured = captured.status === 'captured';
      recordShadowUsage(nonStreamReservation);
      await markChatTurn({
        turnId: nonStreamTurnId,
        status: 'completed',
        reply: result?.reply || '',
        model: result?.model || null,
        tokenUsage: result?.tokenUsage || null
      });

      return res.json({
        ...result,
        imageStudioRedirect: shouldRedirectToImageStudio,
        intentRouter: intentResult.metadata || null,
        noaCharge: chargeSummary(captured)
      });
    } catch (error) {
      if (executionLeaseLost || error?.code === 'CHAT_EXECUTION_LEASE_LOST') {
        if (!res.destroyed && !res.writableEnded) {
          return res.status(409).json({ error: 'CHAT_EXECUTION_LEASE_LOST',
            message: 'وضعیت این درخواست در حال بازیابی است؛ صفحه را تازه‌سازی کن.' });
        }
        return;
      }
      if (streamPreflightReservation && !streamPreflightSettled) {
        await releaseChatNoa(streamPreflightReservation.reservationId, 'chat_preflight_failed', {
          turnId: streamPreflightTurnId,
          attemptId: streamPreflightAttemptId,
          errorCode: String(error?.code || 'CHAT_PREFLIGHT_FAILED')
        }).then((snapshot) => {
          streamPreflightSettled = snapshot.status === 'released';
        }).catch(async (releaseError) => {
          await errorsRepository.logError(
            'noa_chat_preflight_release_failed',
            '/api/chat',
            null,
            String(releaseError?.message || releaseError)
          ).catch(() => undefined);
        });
        if (chatTurnsRepository) {
          await finishChatAttempt({
            attemptId: streamPreflightAttemptId,
            status: 'failed',
            errorCode: String(error?.code || 'CHAT_PREFLIGHT_FAILED')
          }).catch(() => undefined);
          await markChatTurn({
            turnId: streamPreflightTurnId,
            status: 'failed',
            errorCode: String(error?.code || 'CHAT_PREFLIGHT_FAILED')
          }).catch(() => undefined);
        }
      }
      if (nonStreamReservation && !nonStreamCaptured) {
        if (nonStreamOutputProduced) {
          await captureChatNoa(nonStreamReservation.reservationId, {
            turnId: nonStreamTurnId,
            output: 'produced_before_failure',
            terminalStatus: 'failed'
          }).then((snapshot) => {
            nonStreamCaptured = snapshot.status === 'captured';
          }).catch(async (captureError) => {
            await errorsRepository.logError(
              'noa_chat_capture_failed',
              '/api/chat',
              null,
              String(captureError?.message || captureError)
            ).catch(() => undefined);
          });
        } else {
          await releaseChatNoa(nonStreamReservation.reservationId, 'chat_failed', {
            turnId: nonStreamTurnId,
            errorCode: String(error?.code || 'CHAT_FAILED')
          }).catch(async (releaseError) => {
            await errorsRepository.logError(
              'noa_chat_release_failed',
              '/api/chat',
              null,
              String(releaseError?.message || releaseError)
            ).catch(() => undefined);
          });
        }
        if (nonStreamTurnId && chatTurnsRepository) {
          await markChatTurn({
            turnId: nonStreamTurnId,
            status: 'failed',
            errorCode: String(error?.code || 'CHAT_FAILED')
          }).catch(() => undefined);
        }
      }

      const noaPayload = getNoaErrorPayload(error);
      if (noaPayload) {
        return res.status(Number(error?.statusCode || error?.status) || 500).json(noaPayload);
      }

      if (error?.code === 'TURN_NOT_FOUND') return res.status(404).json({ error: 'TURN_NOT_FOUND' });

      if (error && typeof error === 'object' && error.code === 'API_KEY_MISSING') {
        await errorsRepository.logError('api_key_missing', '/api/chat', 500, 'METIS_API_KEY is missing');
        return res.status(500).json({ error: 'کلید API تنظیم نشده است.' });
      }

      if (error && typeof error === 'object' && error.code === 'INVALID_MESSAGE') {
        return res.status(400).json({ error: 'پیام معتبر ارسال نشده است.' });
      }

      if (error && typeof error === 'object' && error.code === 'INVALID_IMAGE') {
        return res.status(400).json({ error: 'تصویر معتبر ارسال نشده است.' });
      }

      if (error && typeof error === 'object' && error.code === 'IMAGE_NOT_FOUND') {
        return res.status(404).json({ error: 'تصویر ارسال شده پیدا نشد. لطفاً دوباره آپلود کن.' });
      }

      if (error && typeof error === 'object' && error.code === 'UPSTREAM_TIMEOUT') {
        await errorsRepository.logError('openai_timeout', '/api/chat', 504, 'Upstream timeout reached');
        return res.status(504).json({ error: 'زمان پاسخ مدل طولانی شد. لطفاً دوباره تلاش کن.' });
      }

      if (error && typeof error === 'object' && error.code === 'UPSTREAM_FETCH_FAILED') {
        await errorsRepository.logError('openai_fetch_failed', '/api/chat', 502, JSON.stringify(error.details || {}));
        return res.status(502).json({
          error: 'ارتباط با سرویس مدل برقرار نشد.',
          details: 'اتصال شبکه، DNS یا METIS_OPENAI_BASE_URL را بررسی کنید.'
        });
      }

      if (error && typeof error === 'object' && error.code === 'UPSTREAM_REQUEST_FAILED') {
        const status = Number(error?.details?.status);
        const safeStatus = Number.isInteger(status) && status >= 400 ? status : 502;
        await errorsRepository.logError('openai_upstream_error', '/api/chat', safeStatus, JSON.stringify(error.details || {}));
        return res.status(safeStatus).json({
          error: 'خطا از سرویس مدل دریافت شد.',
          details: error?.details?.details || 'unknown_upstream_error'
        });
      }

      if (error && typeof error === 'object' && error.code === 'EMPTY_UPSTREAM_REPLY') {
        await errorsRepository.logError('invalid_upstream_response', '/api/chat', 502, JSON.stringify(error.details || {}));
        return res.status(502).json({ error: 'پاسخ نامعتبر از مدل دریافت شد.' });
      }

      await errorsRepository.logError('unknown', '/api/chat', null, error instanceof Error ? error.stack || error.message : 'unknown_error');

      return res.status(500).json({
        error: 'مشکلی در سرور پیش آمد.',
        details: error instanceof Error ? error.message : 'unknown_error'
      });
    } finally {
      if (executionHeartbeat) clearInterval(executionHeartbeat);
      if (executionLeaseOwner) {
        await chatTurnsRepository.releaseExecutionLease(executionLeaseTurnId, executionLeaseOwner).catch(() => undefined);
      }
      if (typeof releaseTurnLock === 'function') {
        releaseTurnLock();
      }
    }
  };

  return {
    getWebSearchOptions,
    postChat
  };
}

module.exports = { createAiController, isImageStudioRequest, normalizeIntentForChat };
