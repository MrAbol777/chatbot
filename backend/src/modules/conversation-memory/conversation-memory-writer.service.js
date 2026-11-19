const { fingerprintApiKey } = require('../../bootstrap/config');
const {
  DEFAULT_CONVERSATION_MEMORY_SETTINGS,
  makeSafeKeyInfo,
  normalizeConversationMemorySettings,
  validateConversationMemorySettings
} = require('./conversation-memory.settings');

const extractReply = (response) => {
  if (Array.isArray(response?.candidates)) {
    const text = response.candidates[0]?.content?.parts?.[0]?.text;
    if (typeof text === 'string') return text.trim();
  }
  const content = response?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  return '';
};

const stripCodeFence = (value) => {
  const text = String(value || '').trim();
  const match = text.match(/^```(?:markdown|md)?\s*([\s\S]*?)\s*```$/i);
  return (match ? match[1] : text).trim();
};

// Gemini 2.5 Flash thinks on its own unless told otherwise; Flash-Lite does not.
// Only models that accept a budget are sent one.
const acceptsThinkingBudget = (model) => /gemini-2\.5-flash(?!-lite)/i.test(String(model || ''));

// After a failed lazy update, wait this long before trying again, so a failing
// model costs one call per interval instead of one per message.
const BATCH_FAILURE_BACKOFF_MS = 90_000;
const BATCH_DOCUMENT_CHAR_BUDGET = 4500;

function createConversationMemoryWriterService({
  httpClient,
  settingsRepository,
  memoryConfig = {},
  chatConfig = {},
  conversationMemoryService,
  logger = console
}) {
  const queues = new Map();
  const turnQueues = new Map();
  // Lazy updates run on their own queue: they must never hold up the next message.
  const batchQueues = new Map();
  let cachedSettings = null;
  let cachedAt = 0;

  const getSettings = async ({ force = false, overrideSettings = null } = {}) => {
    if (overrideSettings && typeof overrideSettings === 'object') {
      const normalized = normalizeConversationMemorySettings({ settings: overrideSettings, memoryConfig });
      validateConversationMemorySettings(normalized);
      return normalized;
    }
    if (!force && cachedSettings && Date.now() - cachedAt < 30000) return cachedSettings;
    const all = settingsRepository && typeof settingsRepository.getAll === 'function'
      ? await settingsRepository.getAll().catch(() => ({}))
      : {};
    const normalized = normalizeConversationMemorySettings({ settings: all, memoryConfig });
    validateConversationMemorySettings(normalized);
    cachedSettings = normalized;
    cachedAt = Date.now();
    return normalized;
  };

  const invalidate = () => {
    cachedSettings = null;
    cachedAt = 0;
  };

  const resolveApiKey = (settings) => {
    const primaryKey = typeof memoryConfig.apiKey === 'string' ? memoryConfig.apiKey.trim() : '';
    if (primaryKey) {
      return {
        apiKey: primaryKey,
        apiKeySource: memoryConfig.apiKeySource || 'METIS_CONVERSATION_MEMORY_API_KEY',
        apiKeyFingerprint: memoryConfig.apiKeyFingerprint || fingerprintApiKey(primaryKey)
      };
    }
    if (settings.allowChatKeyFallback && typeof chatConfig.apiKey === 'string' && chatConfig.apiKey.trim()) {
      return {
        apiKey: chatConfig.apiKey.trim(),
        apiKeySource: `fallback ${chatConfig.apiKeySource || 'chat api key'}`,
        apiKeyFingerprint: chatConfig.apiKeyFingerprint || fingerprintApiKey(chatConfig.apiKey)
      };
    }
    return { apiKey: '', apiKeySource: 'missing', apiKeyFingerprint: '' };
  };

  const enqueue = (conversationId, task) => {
    const key = String(conversationId || '').trim();
    const previous = queues.get(key) || Promise.resolve();
    const current = previous
      .catch(() => undefined)
      .then(task)
      .finally(() => {
        if (queues.get(key) === current) {
          queues.delete(key);
        }
      });
    queues.set(key, current);
    return current;
  };

  const runExclusive = (conversationId, task) => enqueue(conversationId, task);

  const acquireTurnLock = async (conversationId) => {
    const key = String(conversationId || '').trim();
    if (!key) return () => undefined;

    const previous = turnQueues.get(key) || Promise.resolve();
    let releaseCurrent = null;
    const current = new Promise((resolve) => {
      releaseCurrent = resolve;
    });
    const next = previous
      .catch(() => undefined)
      .then(() => current)
      .finally(() => {
        if (turnQueues.get(key) === next) {
          turnQueues.delete(key);
        }
      });

    turnQueues.set(key, next);
    await previous.catch(() => undefined);

    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseCurrent();
    };
  };

  const callWriterModel = async ({ previousDocument, userMessage, assistantResponse, turns = null, thinkingBudget = -1, conversationId, settings, model, apiKeyInfo }) => {
    if (!apiKeyInfo.apiKey) {
      const error = new Error('conversation-memory api key missing');
      error.code = 'API_KEY_MISSING';
      throw error;
    }
    if (!httpClient || typeof httpClient.post !== 'function') {
      throw new Error('conversation-memory http client missing');
    }
    const url = `https://api.metisai.ir/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    // One turn keeps the exact input the writer has always had. Several turns
    // (a lazy update) are listed oldest first, with an instruction to keep the
    // document small and never to lose what matters for a child's safety.
    const input = Array.isArray(turns) && turns.length > 0
      ? [
        `Conversation ID: ${conversationId}`,
        '',
        'Previous conversation document:',
        previousDocument,
        '',
        'New turns since the previous update (oldest first):',
        ...turns.map((turn) => `[${turn.role === 'assistant' ? 'Assistant' : 'User'}] ${turn.content}`),
        '',
        `Update the document so it also reflects these turns. Keep the entire document under ${BATCH_DOCUMENT_CHAR_BUDGET} characters: merge and compress older details, but never drop requirements, corrections, open tasks, important facts, or anything the child said about feelings, fear, bullying, or safety.`
      ].join('\n')
      : [
        `Conversation ID: ${conversationId}`,
        '',
        'Previous conversation document:',
        previousDocument,
        '',
        'Current user message:',
        userMessage,
        '',
        'Current assistant response:',
        assistantResponse
      ].join('\n');
    const generationConfig = {
      temperature: settings.temperature,
      maxOutputTokens: settings.maxOutputTokens
    };
    if (Number.isFinite(Number(thinkingBudget)) && Number(thinkingBudget) >= 0 && acceptsThinkingBudget(model)) {
      generationConfig.thinkingConfig = { thinkingBudget: Math.round(Number(thinkingBudget)) };
    }

    const response = await httpClient.post(
      url,
      {
        systemInstruction: { parts: [{ text: settings.systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: input }] }],
        generationConfig
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKeyInfo.apiKey
        },
        timeout: settings.timeoutMs
      }
    );
    return stripCodeFence(extractReply(response?.data));
  };

  const updateAfterTurn = async ({
    conversationId,
    owner,
    previousDocument = null,
    userMessage,
    assistantResponse,
    sourceUserMessageId = null,
    sourceAssistantMessageId = null
  }) => {
    const startedAt = Date.now();
    let settings = DEFAULT_CONVERSATION_MEMORY_SETTINGS;
    let attemptedModel = null;
    try {
      settings = await getSettings();
      if (!settings.enabled) {
        return { ok: true, skipped: true, status: 'disabled' };
      }

      const document = previousDocument || await conversationMemoryService.readForConversation(conversationId, owner, { createIfMissing: true });
      if (conversationMemoryService.authorizeForConversation) await conversationMemoryService.authorizeForConversation(conversationId, owner);
      const apiKeyInfo = resolveApiKey(settings);
      const models = [settings.model];
      if (settings.allowModelFallback && settings.fallbackModel && settings.fallbackModel !== settings.model) {
        models.push(settings.fallbackModel);
      }

      let lastError = null;
      for (const model of models) {
        attemptedModel = model;
        try {
          if (conversationMemoryService.authorizeForConversation) await conversationMemoryService.authorizeForConversation(conversationId, owner);
          const content = await callWriterModel({
            previousDocument: document.content || document,
            userMessage,
            assistantResponse,
            thinkingBudget: settings.thinkingBudget,
            conversationId,
            settings,
            model,
            apiKeyInfo
          });
          const saved = await conversationMemoryService.saveUpdatedDocument({
            owner,
            conversationId,
            content,
            model,
            durationMs: Date.now() - startedAt,
            sourceUserMessageId,
            sourceAssistantMessageId,
            maxDocumentChars: settings.maxDocumentChars
          });
          return {
            ok: true,
            model,
            durationMs: Date.now() - startedAt,
            metadata: saved.metadata,
            apiKey: makeSafeKeyInfo(apiKeyInfo)
          };
        } catch (error) {
          lastError = error;
          logger.warn?.('[conversation-memory] writer attempt failed', {
            conversationId,
            model,
            code: error?.code || null,
            message: error instanceof Error ? error.message : String(error)
          });
        }
      }

      throw lastError || new Error('MEMORY_WRITER_FAILED');
    } catch (error) {
      const errorCode = error?.code || 'MEMORY_WRITER_FAILED';
      await conversationMemoryService.markWriterFailed({
        conversationId,
        errorCode,
        model: attemptedModel,
        durationMs: Date.now() - startedAt,
        sourceUserMessageId,
        sourceAssistantMessageId
      }).catch(() => undefined);
      return {
        ok: false,
        errorCode,
        durationMs: Date.now() - startedAt
      };
    }
  };

  const enqueueUpdateAfterTurn = (payload) => enqueue(payload.conversationId, () => updateAfterTurn(payload));

  // A lazy update: absorbs every turn the document has not covered yet, in one
  // call. `decide` runs inside the queued task and returns { pendingMessages }
  // (oldest first, each { messageId, role, content }) or nothing; because tasks
  // for one conversation run one after another, a second request that arrives
  // while the first is running finds the work already done and does nothing.
  const updateBatch = async ({ conversationId, owner, decide }) => {
    const startedAt = Date.now();
    let attemptedModel = null;
    let sourceUserMessageId = null;
    let sourceAssistantMessageId = null;
    try {
      const settings = await getSettings();
      if (!settings.enabled) return { ok: true, skipped: true, status: 'disabled' };
      // A failure to work out what is pending (a database hiccup) is not a failure
      // of the writer: it must not start the back-off or mark the document failed.
      let plan;
      try {
        plan = await decide();
      } catch (decideError) {
        logger.warn?.('[conversation-memory] could not work out pending turns', {
          conversationId,
          message: decideError instanceof Error ? decideError.message : String(decideError)
        });
        return { ok: true, skipped: true, status: 'decide_failed' };
      }
      const pending = Array.isArray(plan?.pendingMessages) ? plan.pendingMessages : [];
      if (pending.length === 0) return { ok: true, skipped: true, status: 'nothing_pending' };

      const document = await conversationMemoryService.readForConversation(conversationId, owner, { createIfMissing: true });
      const failedAt = document.metadata?.last_writer_status === 'failed' ? new Date(document.metadata.updated_at).getTime() : 0;
      if (failedAt && Date.now() - failedAt < BATCH_FAILURE_BACKOFF_MS) return { ok: true, skipped: true, status: 'backoff' };

      const lastUser = [...pending].reverse().find((message) => message.role === 'user');
      sourceUserMessageId = lastUser ? lastUser.messageId : null;
      sourceAssistantMessageId = Math.max(...pending.map((message) => Number(message.messageId) || 0)) || null;
      const apiKeyInfo = resolveApiKey(settings);
      const models = [settings.batchModel];
      if (settings.allowModelFallback && settings.fallbackModel && settings.fallbackModel !== settings.batchModel) {
        models.push(settings.fallbackModel);
      }

      let lastError = null;
      for (const model of models) {
        attemptedModel = model;
        try {
          if (conversationMemoryService.authorizeForConversation) await conversationMemoryService.authorizeForConversation(conversationId, owner);
          const content = await callWriterModel({
            previousDocument: document.content || document,
            turns: pending,
            // Summarising needs no thinking: the budget is 0 unless an admin set one.
            thinkingBudget: settings.thinkingBudget >= 0 ? settings.thinkingBudget : 0,
            conversationId,
            settings,
            model,
            apiKeyInfo
          });
          const saved = await conversationMemoryService.saveUpdatedDocument({
            owner,
            conversationId,
            content,
            model,
            durationMs: Date.now() - startedAt,
            sourceUserMessageId,
            sourceAssistantMessageId,
            maxDocumentChars: settings.maxDocumentChars
          });
          return { ok: true, model, turns: pending.length, durationMs: Date.now() - startedAt, metadata: saved.metadata };
        } catch (error) {
          lastError = error;
          logger.warn?.('[conversation-memory] batch update attempt failed', {
            conversationId,
            model,
            code: error?.code || null,
            message: error instanceof Error ? error.message : String(error)
          });
        }
      }
      throw lastError || new Error('MEMORY_WRITER_FAILED');
    } catch (error) {
      const errorCode = error?.code || 'MEMORY_WRITER_FAILED';
      await conversationMemoryService.markWriterFailed({
        conversationId,
        errorCode,
        model: attemptedModel,
        durationMs: Date.now() - startedAt,
        sourceUserMessageId,
        sourceAssistantMessageId
      }).catch(() => undefined);
      return { ok: false, errorCode, durationMs: Date.now() - startedAt };
    }
  };

  const enqueueBatchUpdate = (payload) => {
    const key = String(payload?.conversationId || '').trim();
    const previous = batchQueues.get(key) || Promise.resolve();
    const current = previous
      .catch(() => undefined)
      .then(() => updateBatch(payload))
      .catch((error) => {
        logger.warn?.('[conversation-memory] batch update crashed', { conversationId: key, message: error instanceof Error ? error.message : String(error) });
        return { ok: false, errorCode: 'MEMORY_BATCH_CRASHED' };
      })
      .finally(() => {
        if (batchQueues.get(key) === current) batchQueues.delete(key);
      });
    batchQueues.set(key, current);
    return current;
  };

  const getDiagnostics = async ({ force = false } = {}) => {
    const settings = await getSettings({ force }).catch(() => ({ ...DEFAULT_CONVERSATION_MEMORY_SETTINGS, lastValidationStatus: 'fallback' }));
    const apiKeyInfo = resolveApiKey(settings);
    return {
      enabled: Boolean(settings.enabled),
      provider: settings.provider,
      model: settings.model,
      fallbackModel: settings.fallbackModel,
      ...makeSafeKeyInfo(apiKeyInfo),
      temperature: settings.temperature,
      maxOutputTokens: settings.maxOutputTokens,
      timeoutMs: settings.timeoutMs,
      allowModelFallback: settings.allowModelFallback,
      allowChatKeyFallback: settings.allowChatKeyFallback,
      maxDocumentChars: settings.maxDocumentChars,
      storeMetadata: settings.storeMetadata,
      queueSize: queues.size,
      batchQueueSize: batchQueues.size,
      batchModel: settings.batchModel,
      thinkingBudget: settings.thinkingBudget,
      turnQueueSize: turnQueues.size,
      lastValidationStatus: settings.lastValidationStatus || 'valid'
    };
  };

  return {
    getSettings,
    invalidate,
    acquireTurnLock,
    runExclusive,
    updateAfterTurn,
    enqueueUpdateAfterTurn,
    updateBatch,
    enqueueBatchUpdate,
    getDiagnostics
  };
}

module.exports = { createConversationMemoryWriterService };
