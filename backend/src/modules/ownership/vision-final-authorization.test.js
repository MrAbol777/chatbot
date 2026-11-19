'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os'), path = require('node:path'), fs = require('fs-extra');
const { EventEmitter } = require('node:events');
const { createFakeDb } = require('../../testing/fake-db');
const { ImageOwnershipRepository } = require('../../repositories/ImageOwnershipRepository');
const { createUploadedImageStore } = require('../uploads/uploaded-image-store');
const { createImageAuthorizationService } = require('../uploads/image-authorization.service');
const { createImageUnderstandingService } = require('../image-understanding/image-understanding.service');
const { createAiController } = require('../ai/ai.controller');
const I = '22222222-bbbb-4bbb-8bbb-222222222222';
for (const stream of [false, true]) for (const source of ['current', 'history']) for (const revoked of [false, true]) test(`final vision authorization: ${source}, stream=${stream}, revoked-after-preflight=${revoked}`, async t => {
  const db = createFakeDb(), repo = new ImageOwnershipRepository(db);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'danoa-vision-132-'));
  t.after(() => fs.remove(root));
  const store = createUploadedImageStore({ uploadsDir: root, imageRepository: repo, authorization: createImageAuthorizationService({ imageRepository: repo }), fsApi: fs, getUploadSettings: async () => ({ maxSizeBytes: 10000 }), allowedExtensions: ['.png'], logger: { warn() {}, error() {} } });
  const file = path.join(root, I + '.png');
  await fs.writeFile(file, 'synthetic-image');
  await store.registerUploads({ userId: 'A', files: [{ filename: I + '.png', path: file, mimetype: 'image/png' }] });
  if (revoked) await repo.upsertGrant({ imageId: I, granteeUserId: 'B', grantedByUserId: 'A', canView: false, canUseInChat: true });
  let provider = 0, turns = 0;
  const noa = [];
  const vision = createImageUnderstandingService({ uploadedImagesRepository: store, httpClient: { post: async () => { provider++; throw new Error('unauthorized provider call'); } }, visionConfig: { apiKey: 'synthetic-only' }, visionSettingsResolver: { getRuntimeSettings: async () => ({ enabled: true }), validateVisionSettings() {} } });
  const controller = createAiController({ aiService: { persistVisionChatTurn: async () => ({ messages: [] }), getChatBillingProfile: async () => ({ model: 'synthetic', maxOutputTokens: 1, systemPromptChars: 1 }) }, uploadedImagesRepository: store, imageUnderstandingService: vision,
    errorsRepository: { logError: async () => {} },
    principalResolver: { resolve: async () => ({ principal: { userId: 'B', profile: { id: 'B' } }, supplied: { bearer: true } }) },
    intentRouterService: { route: async () => { if (revoked) await repo.revokeGrant({ imageId: I, granteeUserId: 'B' }); return { ok: true, route: { intent: 'image_understanding' } }; } },
    chatTurnsRepository: { getTurn: async () => null, beginTurn: async i => { turns++; return { turn: { user_id: i.userId, conversation_id: i.conversationId, status: 'streaming' }, created: true }; }, beginAttempt: async () => true, setNoaReservation: async () => true, setIntent: async () => true, finishAttempt: async () => true, markTurn: async () => true },
    noaBillingService: { reserve: async () => { noa.push('reserve'); return { reservationId: 'r', status: 'reserved', pricingMode: 'unit', totalNoa: '1', freeNoa: '0' }; }, capture: async () => { noa.push('capture'); return { status: 'captured' }; }, release: async () => { noa.push('release'); return { status: 'released' }; }, recordShadowUsage: async () => {} } });
  const req = Object.assign(new EventEmitter(), { headers: { accept: stream ? 'application/x-ndjson' : 'application/json' }, cookies: {}, body: { message: 'سلام', conversationId: 'default', imageIds: source === 'current' ? [I] : [], history: source === 'history' ? [{ role: 'user', images: [{ url: '/api/uploads/images/' + I }] }] : [], turnId: 'turn-vision-0001', attemptId: 'attempt-vision-0001' } });
  const res = Object.assign(new EventEmitter(), { locals: {}, statusCode: 200, events: [], status(n) { this.statusCode = n; return this; }, setHeader() {}, flushHeaders() {}, write(c) { this.events.push(JSON.parse(String(c))); return true; }, json(p) { this.payload = p; return this; }, end() { this.writableEnded = true; } });
  await controller.postChat(req, res);
  assert.equal(provider, 0);
  assert.equal(noa.includes('capture'), false);
  assert.ok(JSON.stringify([res.events, res.payload]).includes('IMAGE_NOT_FOUND'), JSON.stringify([res.events, res.payload]));
  if (source === 'current' && !revoked) { assert.deepEqual(noa, []); assert.equal(turns, 0); }
  else { assert.deepEqual(noa, ['reserve', 'release']); assert.equal(turns, 1); }
});
