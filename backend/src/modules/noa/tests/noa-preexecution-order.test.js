const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { createAiController } = require('../../ai/ai.controller');
const { createImageGenerationController } = require('../../image-generation/image-generation.controller');

const createJsonResponse = () => ({
  locals: { requestId: 'request-test-1' },
  statusCode: 200,
  payload: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(payload) {
    this.payload = payload;
    return this;
  },
  end() {
    return this;
  }
});

const createChatTurnRepository = () => {
  const turns = new Map();
  return {
    async getTurn(turnId) {
      return turns.get(turnId) || null;
    },
    async beginTurn(input) {
      const turn = {
        turn_id: input.turnId,
        user_id: input.userId,
        conversation_id: input.conversationId || 'default',
        user_message: input.userMessage,
        intent: input.intent,
        status: 'streaming'
      };
      turns.set(input.turnId, turn);
      return { turn, created: true };
    },
    async setNoaReservation(turnId, reservationId) {
      turns.get(turnId).noa_reservation_id = reservationId;
      return true;
    },
    async setIntent(turnId, intent) {
      turns.get(turnId).intent = intent;
      return true;
    },
    async markTurn({ turnId, status, errorCode = null }) {
      const turn = turns.get(turnId);
      if (turn) Object.assign(turn, { status, error_code: errorCode });
    }
  };
};

const createImageRuntimeSettingsResolver = () => ({
  async getRuntimeSettings() {
    return {
      modelAdminValue: 'test-image-model',
      modelSource: 'test',
      provider: 'test',
      baseUrl: 'https://provider.invalid',
      resolution: '1K',
      aspectRatio: '1:1',
      outputFormat: 'png',
      safetyFilterLevel: 'block_only_high',
      runtimeProviderName: 'test',
      runtimeModel: 'test-image-model',
      operation: 'generate',
      promptEnhancerEnabled: true,
      defaultNegativePrompt: '',
      pollIntervalMs: 10,
      pollTimeoutMs: 100,
      maxDownloadMb: 1,
      editEnabled: true,
      enabled: true,
      customArgs: {},
      customArgsJson: '{}',
      lastValidationStatus: 'valid'
    };
  }
});

const replayImageFixture = ({ rowOverrides = {}, appearAfterReserve = false, disabled = false } = {}) => {
  const prompt = 'یک گربه فضانورد';
  const payloadHash = crypto.createHash('sha256').update(JSON.stringify({
    actionKey: 'image_generation', userId: 'user-1', operation: 'generate', prompt,
    aspectRatio: '1:1', conversationId: null, parentImageId: null, imageInputs: []
  })).digest('hex');
  let reserved = false;
  const calls = [];
  const row = { id: 17, task_id: 'image-existing', status: 'COMPLETED', noa_reservation_id: 'reservation-existing',
    deleted_at: null, request_payload_hash: Buffer.from(payloadHash, 'hex'), ...rowOverrides };
  const runtimeSettings = createImageRuntimeSettingsResolver();
  const controller = createImageGenerationController({
    imageGenerationService: {}, imageRuntimeSettingsResolver: {
      getRuntimeSettings: async () => ({ ...await runtimeSettings.getRuntimeSettings(), enabled: !disabled })
    },
    db: { query: async (sql) => {
      calls.push('lookup');
      assert.match(sql, /SELECT id, task_id, status, noa_reservation_id/);
      return [[...(!appearAfterReserve || reserved ? [row] : [])]];
    } },
    noaBillingService: { capture: async () => {}, release: async () => {}, reserve: async () => {
      calls.push('reserve'); reserved = true;
      return { replayed: true, status: 'captured', reservationId: 'reservation-existing' };
    } },
    taskScheduler: () => { throw new Error('Replay must never enqueue a provider operation'); },
    inputOptimizerService: { optimizeInput: async () => { throw new Error('Replay must not invoke optimizer'); } }
  });
  return { calls, run: () => controller.createImageTask(
    { user: { id: 'user-1' }, headers: {}, body: { aspectRatio: '1:1' } }, createJsonResponse(),
    { prompt, idempotencyKey: 'image-operation-replay' }
  ) };
};

test('completed image retry returns its original job without reserving or scheduling again', async () => {
  const fixture = replayImageFixture();
  const result = await fixture.run();
  assert.equal(result.taskId, '17');
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.reused, true);
  assert.deepEqual(fixture.calls, ['lookup']);
});

test('same image key with changed content is rejected before financial or provider work', async () => {
  const fixture = replayImageFixture({ rowOverrides: { request_payload_hash: 'different' } });
  await assert.rejects(fixture.run, { code: 'IMAGE_IDEMPOTENCY_CONFLICT', statusCode: 409 });
  assert.deepEqual(fixture.calls, ['lookup']);
});

test('accepted image can be recovered after new image creation is disabled', async () => {
  const fixture = replayImageFixture({ disabled: true });
  assert.equal((await fixture.run()).taskId, '17');
  assert.deepEqual(fixture.calls, ['lookup']);
});

test('deleted and unverifiable legacy image keys are never silently reused', async () => {
  const deleted = replayImageFixture({ rowOverrides: { deleted_at: new Date() } });
  await assert.rejects(deleted.run, { code: 'IMAGE_REQUEST_DELETED' });
  const legacy = replayImageFixture({ rowOverrides: { request_payload_hash: null } });
  await assert.rejects(legacy.run, { code: 'IMAGE_IDEMPOTENCY_CONFLICT' });
});

test('concurrent loser rechecks the job after the reservation lock and never schedules a second image', async () => {
  const fixture = replayImageFixture({ appearAfterReserve: true });
  const result = await fixture.run();
  assert.equal(result.taskId, '17');
  assert.equal(result.reused, true);
  assert.deepEqual(fixture.calls, ['lookup', 'reserve', 'lookup']);
});

test('chat rejects insufficient Noa before calling optimizer or intent router', async () => {
  const calls = [];
  const insufficient = Object.assign(new Error('NOA_INSUFFICIENT_FUNDS'), {
    code: 'NOA_INSUFFICIENT_FUNDS',
    statusCode: 402,
    details: { requiredNoa: '0.120000', availableNoa: '0.000000' }
  });
  const controller = createAiController({
    aiService: {},
    errorsRepository: { logError: async () => undefined },
    usersRepository: { findUserById: async () => ({ user_id: 'user-1' }) },
    chatTurnsRepository: createChatTurnRepository(),
    conversationsRepository: {},
    inputOptimizerService: {
      optimizeInput: async () => {
        calls.push('optimizer');
        throw new Error('optimizer must not run');
      }
    },
    intentRouterService: {
      route: async () => {
        calls.push('router');
        throw new Error('router must not run');
      }
    },
    noaBillingService: {
      reserve: async () => {
        calls.push('reserve');
        throw insufficient;
      },
      capture: async () => undefined,
      release: async () => undefined
    },
    jwt: { verify: () => ({ sub: 'user-1', type: 'user' }) },
    jwtSecret: 'test-secret'
  });
  const req = {
    headers: { authorization: 'Bearer valid' },
    body: {
      message: 'سلام، حالت چطوره؟',
      conversationId: 'conversation-1',
      clientMessageId: 'client-message-1'
    }
  };
  const res = createJsonResponse();

  await controller.postChat(req, res);

  assert.equal(res.statusCode, 402);
  assert.equal(res.payload.error, 'NOA_INSUFFICIENT_FUNDS');
  assert.deepEqual(calls, ['reserve']);
});

test('a paid chat awaiting review cannot start a new charge or provider attempt', async () => {
  const calls = [];
  const repository = createChatTurnRepository();
  repository.getTurn = async () => ({ turn_id: 'turn-review-123', user_id: 'user-1',
    user_message: 'سلام', conversation_id: 'conversation-1', status: 'needs_review' });
  const controller = createAiController({
    aiService: {}, errorsRepository: { logError: async () => {} },
    usersRepository: { findUserById: async () => ({ user_id: 'user-1' }) },
    chatTurnsRepository: repository, conversationsRepository: {},
    noaBillingService: { reserve: async () => calls.push('reserve'), capture: async () => {}, release: async () => {} },
    jwt: { verify: () => ({ sub: 'user-1', type: 'user' }) }, jwtSecret: 'test-secret'
  });
  const response = createJsonResponse();
  await controller.postChat({ headers: { authorization: 'Bearer valid' }, body: {
    message: 'سلام', turnId: 'turn-review-123', attemptId: 'new-attempt-123', conversationId: 'conversation-1'
  } }, response);
  assert.equal(response.statusCode, 409);
  assert.equal(response.payload.error, 'CHAT_RECOVERY_REVIEW_REQUIRED');
  assert.deepEqual(calls, []);
});

test('a lost execution claim cannot reserve chat funds', async () => {
  const calls = [];
  const repository = createChatTurnRepository();
  repository.acquireExecutionLease = async () => false;
  const controller = createAiController({
    aiService: {}, errorsRepository: { logError: async () => {} },
    usersRepository: { findUserById: async () => ({ user_id: 'user-1' }) },
    chatTurnsRepository: repository, conversationsRepository: {},
    noaBillingService: { reserve: async () => calls.push('reserve'), capture: async () => {}, release: async () => {} },
    jwt: { verify: () => ({ sub: 'user-1', type: 'user' }) }, jwtSecret: 'test-secret'
  });
  const response = createJsonResponse();
  await controller.postChat({ headers: { authorization: 'Bearer valid' }, body: {
    message: 'سلام', turnId: 'turn-claim-123', conversationId: 'conversation-1'
  } }, response);
  assert.equal(response.statusCode, 409);
  assert.equal(response.payload.error, 'TURN_IN_PROGRESS');
  assert.deepEqual(calls, []);
});

test('unauthenticated chat is rejected before billing or any AI service is called', async () => {
  const calls = [];
  const controller = createAiController({
    aiService: {},
    errorsRepository: { logError: async () => undefined },
    usersRepository: { findUserById: async () => null },
    inputOptimizerService: {
      optimizeInput: async () => calls.push('optimizer')
    },
    intentRouterService: {
      route: async () => calls.push('router')
    },
    noaBillingService: {
      reserve: async () => calls.push('reserve'),
      capture: async () => undefined,
      release: async () => undefined
    },
    jwt: { verify: () => ({}) },
    jwtSecret: 'test-secret'
  });
  const req = {
    headers: {},
    body: {
      message: 'سلام',
      clientMessageId: 'unauthenticated-message-1'
    }
  };
  const res = createJsonResponse();

  await controller.postChat(req, res);

  assert.equal(res.statusCode, 401);
  assert.equal(res.payload.error, 'AUTHENTICATION_REQUIRED');
  assert.deepEqual(calls, []);
});

test('chat image requests prepare a studio draft without executing or charging an image action', async () => {
  const calls = [];
  const controller = createAiController({
    aiService: {
      enhanceImagePrompt: async () => {
        calls.push('legacy-image-enhancer');
        throw new Error('legacy enhancer must not run');
      },
      persistImageChatTurn: async () => ({ messages: [] })
    },
    errorsRepository: { logError: async () => undefined },
    usersRepository: { findUserById: async () => ({ user_id: 'user-1' }) },
    chatTurnsRepository: createChatTurnRepository(),
    conversationsRepository: { getConversationMessages: async () => [], saveConversationMessages: async () => undefined },
    inputOptimizerService: {
      optimizeInput: async () => {
        calls.push('chat-optimizer');
        throw new Error('chat optimizer must not run for an image action');
      }
    },
    imageGenerationService: { supportsImageEdit: () => true },
    imageGenerationController: {
      createImageTask: async (_req, _res, input) => {
        calls.push('image-task');
        assert.equal(input.enhancedPrompt, '');
        return {
          userId: 'user-1',
          taskId: 'image-task-1',
          status: 'QUEUE',
          noaReservationId: 'image-reservation-1'
        };
      }
    },
    noaBillingService: {
      reserve: async () => {
        calls.push('chat-reserve');
        throw new Error('chat Noa must not be reserved for an image action');
      },
      capture: async () => undefined,
      release: async () => undefined
    },
    jwt: { verify: () => ({ sub: 'user-1', type: 'user' }) },
    jwtSecret: 'test-secret'
  });
  const req = {
    headers: { authorization: 'Bearer valid' },
    body: {
      message: 'یک تصویر گربه فضانورد بساز',
      conversationId: 'conversation-1',
      clientMessageId: 'client-image-1',
      turnId: 'turn-image-1',
      imageIds: []
    }
  };
  const res = createJsonResponse();

  await controller.postChat(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.taskId, undefined);
  assert.equal(res.payload.imageStudioRedirect, true);
  assert.equal(res.payload.imageStudioHandoff.prompt, req.body.message);
  assert.deepEqual(calls, []);
});

test('image task reserves and claims idempotency before optimizer and refiner', async () => {
  const calls = [];
  const db = {
    async query(sql) {
      if (sql.includes('SELECT id, task_id, status, noa_reservation_id')) {
        calls.push('lookup');
        return [[]];
      }
      if (sql.includes('INSERT INTO image_generations')) {
        calls.push(sql.includes("'WAITING'") ? 'insert-waiting' : 'insert-wrong-status');
        return [{ insertId: 17 }];
      }
      if (sql.includes("SET prompt = ?, refined_prompt = ?, status = 'QUEUE'")) {
        calls.push('mark-queue');
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    }
  };
  const controller = createImageGenerationController({
    imageGenerationService: {},
    imagePromptRefinerService: {
      refine: async () => {
        calls.push('refiner');
        return {
          ok: true,
          refinedPrompt: 'A cat astronaut',
          negativePrompt: '',
          status: 'success',
          metadata: { enabled: true }
        };
      },
      getSettings: async () => ({ storeMetadata: true }),
      mergeNegativePrompts: (...values) => values.filter(Boolean).join(', ')
    },
    inputOptimizerService: {
      optimizeInput: async () => {
        calls.push('optimizer');
        return {
          optimizedTextEn: 'A cat astronaut',
          needsClarification: false,
          status: 'success',
          fallbackUsed: false,
          ambiguityLevel: 'none'
        };
      }
    },
    db,
    noaBillingService: {
      reserve: async () => {
        calls.push('reserve');
        return {
          reservationId: 'image-reservation-1',
          status: 'reserved',
          amountNoa: '1.700000',
          unitPriceNoa: '1.700000'
        };
      },
      capture: async () => undefined,
      release: async () => undefined
    },
    imageRuntimeSettingsResolver: createImageRuntimeSettingsResolver(),
    taskScheduler: () => {
      calls.push('schedule');
    }
  });

  const result = await controller.createImageTask(
    {
      user: { id: 'user-1' },
      headers: {},
      body: { aspectRatio: '1:1' }
    },
    createJsonResponse(),
    {
      prompt: 'یک گربه فضانورد',
      idempotencyKey: 'image-operation-1'
    }
  );

  assert.equal(result.status, 'QUEUE');
  assert.deepEqual(calls, [
    'lookup',
    'reserve',
    'insert-waiting',
    'optimizer',
    'refiner',
    'mark-queue',
    'schedule'
  ]);
});

test('image task releases its Noa reservation when prompt preparation fails', async () => {
  const calls = [];
  const db = {
    async query(sql) {
      if (sql.includes('SELECT id, task_id, status, noa_reservation_id')) return [[]];
      if (sql.includes('INSERT INTO image_generations')) return [{ insertId: 18 }];
      if (sql.includes("SET status = 'ERROR'")) {
        calls.push('mark-error');
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    }
  };
  const controller = createImageGenerationController({
    imageGenerationService: {},
    imagePromptRefinerService: {
      refine: async () => {
        calls.push('refiner');
        throw Object.assign(new Error('refiner failed'), { code: 'REFINER_FAILED' });
      }
    },
    db,
    noaBillingService: {
      reserve: async () => ({
        reservationId: 'image-reservation-2',
        status: 'reserved',
        amountNoa: '1.700000',
        unitPriceNoa: '1.700000'
      }),
      capture: async () => undefined,
      release: async (reservationId, options) => {
        calls.push(`release:${reservationId}:${options.reason}`);
        return { status: 'released' };
      }
    },
    imageRuntimeSettingsResolver: createImageRuntimeSettingsResolver(),
    taskScheduler: () => undefined
  });

  await assert.rejects(
    () => controller.createImageTask(
      {
        user: { id: 'user-1' },
        headers: {},
        body: {}
      },
      createJsonResponse(),
      {
        prompt: 'یک منظره آرام',
        optimizerResult: {
          optimizedTextEn: 'A calm landscape',
          needsClarification: false,
          status: 'success',
          fallbackUsed: false
        },
        idempotencyKey: 'image-operation-2'
      }
    ),
    /refiner failed/
  );

  assert.deepEqual(calls, [
    'refiner',
    'release:image-reservation-2:image_preparation_failed',
    'mark-error'
  ]);
});
