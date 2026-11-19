'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const fse = require('fs-extra');
const { EventEmitter } = require('node:events');
const { createFakeDb } = require('../../testing/fake-db');
const { UserRepository } = require('../../repositories/UserRepository');
const { ConversationRepository } = require('../../repositories/ConversationRepository');
const { createAiController } = require('./ai.controller');
const { createAiService } = require('./ai.service');
const { createConversationContextBuilder } = require('../conversation-memory/conversation-context-builder.service');
const { createConversationMemoryService } = require('../conversation-memory/conversation-memory.service');
const { createConversationsService } = require('../conversations/service');
const { createPrincipalResolver } = require('../auth/principal');
const { assertConversationAccess } = require('../conversations/conversation-access');

// Cross-user isolation of the chat. REAL: the controller, the AI service, the
// principal resolver, UserRepository, ConversationRepository, the conversation
// memory service and the conversations service. FAKE: the database (an in-memory
// engine for just the queries these classes run), the model, billing,
// personalization and the files (a temporary directory). Users and phone numbers
// are made up. No network, no real data.
//
// The attacker is A: authenticated as A, and putting B's phone, id, age, safety
// level, consent, grade, avatar and conversation id into the request.

const PHONE_A = '09000000001';
const PHONE_B = '09000000002';
const CONV_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONV_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const B_MEMORY = 'B-MEMORY-SECRET-DOCUMENT-TEXT';
const B_PERSONAL = 'B-PERSONALIZATION-PRIVATE-NICKNAME';
const B_MESSAGE = 'B-OLD-PRIVATE-MESSAGE';
const CONV_FREE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const IMAGE_ID = '11111111-1111-4111-8111-111111111111';

// ─── the world ─────────────────────────────────────────────────────────────

const sse = (text) => new Response(new ReadableStream({
  start(controller) {
    controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5 } })}\n\n`));
    controller.close();
  }
}), { status: 200 });

async function createWorld(t, { extraUsers = [], visionAnalysis = 'یک گربه است.' } = {}) {
  const db = createFakeDb();
  const { state } = db;
  state.users.push(
    ...extraUsers,
    { user_id: 'user-A', name: 'Alice', age: 9, phone: PHONE_A, is_banned: 0 },
    { user_id: 'user-B', name: 'Bob', age: 8, phone: PHONE_B, is_banned: 0 }
  );
  state.guardians.push({ guardian_id: 'g-A', phone: PHONE_A }, { guardian_id: 'g-B', phone: PHONE_B });
  state.children.push(
    { child_id: 'user-A', guardian_id: 'g-A', name: 'Alice', age: 9, avatar: 'a.png', grade: '3', safety_level: 'strict', guardian_consent_at: 'consented-A' },
    { child_id: 'user-B', guardian_id: 'g-B', name: 'Bob', age: 8, avatar: 'b.png', grade: '2', safety_level: 'strict', guardian_consent_at: 'consented-B' }
  );
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'danoa-isolation-'));
  t.after(() => fse.removeSync(storageRoot));
  const memory = createConversationMemoryService({ db, fileStore: fse, storageRoot, logger: { log() {}, warn() {}, error() {} } });

  // The conversations come into being the way they do in the application: through the repository, which
  // records the owner. B's has a private message; A's is created by the client before its first message.
  const conversationsRepository = new ConversationRepository(db);
  conversationsRepository.ownership.generateId = () => CONV_B;
  await conversationsRepository.createNewConversation('user-B');
  await conversationsRepository.saveConversationMessages('user-B', CONV_B, [{ id: 'b-1', role: 'user', content: B_MESSAGE }]);
  conversationsRepository.ownership.generateId = () => CONV_A;
  await conversationsRepository.createNewConversation('user-A');
  conversationsRepository.ownership.generateId = require('uuid').v4;

  // B's memory document, written by B's own (owner-checked) calls.
  await memory.readForConversation(CONV_B, { userId: 'user-B' }, { createIfMissing: true });
  const bMemoryPath = path.join(storageRoot, `${CONV_B}.memory.md`);
  const bDocument = await memory.readForConversation(CONV_B, { userId: 'user-B' });
  await memory.saveUpdatedDocument({ conversationId: CONV_B, owner: { userId: 'user-B' }, content: bDocument.content.replace('هنوز مشخص نشده است.', B_MEMORY) });
  // What follows is the test: nothing the setup wrote counts.
  for (const key of Object.keys(state.writes)) state.writes[key] = [];

  const usersRepository = new UserRepository(db);
  const seen = { prompts: [], reserveUsers: [], captureIds: [], turnOwners: [], chatMessageOwners: [], personalizationFor: [], modelCalls: 0, memoryOwners: [] };

  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    seen.modelCalls += 1;
    seen.prompts.push(JSON.parse(init.body).systemInstruction.parts[0].text);
    return sse('جواب');
  });

  const spyMemory = {
    ...memory,
    async readForConversation(conversationId, owner, options) { seen.memoryOwners.push(owner?.userId); return memory.readForConversation(conversationId, owner, options); }
  };
  const personalizationService = {
    async buildPromptBlock(userId) {
      seen.personalizationFor.push(userId);
      return userId === 'user-B' ? `USER PERSONALIZATION: ${B_PERSONAL}` : `USER PERSONALIZATION: data of ${userId}`;
    }
  };
  const aiService = createAiService({
    apiKey: 'k', baseUrl: 'https://x',
    httpClient: {
      async post(_url, payload) {
        seen.modelCalls += 1;
        seen.prompts.push(payload.systemInstruction.parts[0].text);
        return { data: { candidates: [{ content: { parts: [{ text: 'جواب غیر زنده' }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5 } } };
      }
    },
    promptService: { async getRuntimeConfig() { return { model: 'gemini-2.5-flash', timeoutMs: 30000 }; }, async getSystemPrompt() { return 'prompt' } },
    settingsRepository: { async getAll() { return {}; } },
    usersRepository,
    conversationsRepository,
    eventsRepository: { async logEvent() {} },
    chatMessagesRepository: { async listRecentMessages() { return []; }, async logSuccessfulTurn(input) { seen.chatMessageOwners.push(input.userId); return {}; }, async logMessage(input) { seen.chatMessageOwners.push(input.userId); return 1; } },
    conversationMemoryService: spyMemory,
    conversationContextBuilder: createConversationContextBuilder({ conversationMemoryService: spyMemory, personalizationService }),
    logger: { log() {} }
  });

  const tokens = { 'token-A': 'user-A', 'token-B': 'user-B', 'token-ghost': 'user-ghost' };
  const principalResolver = createPrincipalResolver({
    jwt: { verify: (token) => { if (!tokens[token]) throw new Error('bad'); return { sub: tokens[token], type: 'user' }; } },
    jwtSecret: 's',
    usersRepository,
    sessionRepository: { async resolve() { return null; } },
    sessionCookieName: 'sid'
  });
  const turns = new Map();
  const controller = createAiController({
    aiService,
    errorsRepository: { logError: async () => {} },
    usersRepository,
    chatTurnsRepository: {
      async getTurn(id) { return turns.get(id) || null; },
      async beginTurn(input) { seen.turnOwners.push(input.userId); const turn = { turn_id: input.turnId, user_id: input.userId, status: 'streaming' }; turns.set(input.turnId, turn); return { turn, created: true }; },
      async beginAttempt() { return true; }, async finishAttempt() { return true; }, async setNoaReservation() { return true; },
      async setIntent() { return true; }, async markTurn() {}
    },
    conversationsRepository,
    // The controller creates the conversation row before it calls the title service.
    conversationTitleService: { async queue() { return { status: 'skipped', title: null }; } },
    intentRouterService: { async route(input) { return { ok: true, route: { intent: input.hasCurrentImageAttachment ? 'image_understanding' : 'chat' }, metadata: null }; } },
    imageUnderstandingService: {
      async analyzeChatImages() { return { answer: visionAnalysis, model: 'vision-model', diagnostics: {} }; }
    },
    conversationMemoryService: spyMemory,
    conversationContextBuilder: createConversationContextBuilder({ conversationMemoryService: spyMemory, personalizationService }),
    noaBillingService: {
      async reserve(input) { seen.reserveUsers.push(input.userId); return { reservationId: `res-${seen.reserveUsers.length}`, status: 'reserved', pricingMode: 'unit', totalNoa: '1', freeNoa: '0' }; },
      async capture(id) { seen.captureIds.push(id); return { reservationId: id, status: 'captured', pricingMode: 'unit', totalNoa: '1', freeNoa: '0' }; },
      async release(id) { return { reservationId: id, status: 'released' }; },
      async settle(id) { return { reservationId: id, status: 'captured' }; },
      async recordShadowUsage() {}
    },
    principalResolver
  });

  let counter = 0;
  const chat = async ({ as = 'token-A', stream = true, conversationId = CONV_A, profile, imageIds, message = 'سلام' } = {}) => {
    counter += 1;
    const res = Object.assign(new EventEmitter(), {
      locals: { requestId: `q${counter}` }, headers: {}, events: [], payload: null, statusCode: 200, destroyed: false, writableEnded: false,
      status(code) { this.statusCode = code; return this; }, setHeader() {}, flushHeaders() {},
      write(chunk) { this.events.push(JSON.parse(String(chunk))); return true; },
      json(body) { this.payload = body; return this; }, end() { this.writableEnded = true; return this; }
    });
    const req = Object.assign(new EventEmitter(), {
      headers: { authorization: `Bearer ${as}`, ...(stream ? { accept: 'application/x-ndjson' } : {}) },
      cookies: {},
      body: {
        message, conversationId, profile,
        ...(imageIds ? { imageIds } : {}),
        turnId: `turn-iso-${String(counter).padStart(4, '0')}`,
        attemptId: `attempt-iso-${String(counter).padStart(4, '0')}`,
        clientMessageId: `client-iso-${counter}`
      },
      aborted: false
    });
    await controller.postChat(req, res);
    return res;
  };

  const snapshotB = () => JSON.stringify({
    user: state.users.find((u) => u.user_id === 'user-B'),
    child: state.children.find((c) => c.child_id === 'user-B'),
    conversations: state.conversations.filter((c) => c.user_id === 'user-B'),
    owners: state.owners.filter((o) => o.owner_user_id === 'user-B'),
    memory: fs.readFileSync(bMemoryPath, 'utf8')
  });
  const snapshotAccounts = () => JSON.stringify({ users: state.users, children: state.children, guardians: state.guardians });

  return { db, state, seen, chat, aiService, memory, usersRepository, conversationsRepository, snapshotB, snapshotAccounts, storageRoot, bMemoryPath, principalResolver, personalizationService };
}

// What A may NOT cause, whatever A sends.
const assertNothingOfBTouched = (world, before, label) => {
  assert.equal(world.snapshotB(), before.b, `B's user, child, conversations and memory are unchanged (${label})`);
  assert.equal(world.snapshotAccounts(), before.accounts, `no account was created or changed (${label})`);
  assert.deepEqual(world.state.writes.userUpdates, [], `no app_users UPDATE (${label})`);
  assert.deepEqual(world.state.writes.userInserts, [], `no app_users INSERT (${label})`);
  assert.deepEqual(world.state.writes.childWrites, [], `no app_children write (${label})`);
  for (const [owner] of world.state.writes.conversationInserts.concat(world.state.writes.conversationSaves)) {
    assert.notEqual(owner, 'user-B', `nothing was written into B's conversations (${label})`);
  }
};
const assertNothingOfBInModelContext = (world, label) => {
  for (const prompt of world.seen.prompts) {
    for (const secret of [B_MEMORY, B_PERSONAL, B_MESSAGE]) assert.equal(prompt.includes(secret), false, `${secret} reached the model (${label})`);
  }
  assert.equal(world.seen.personalizationFor.includes('user-B'), false, `B's personalization was not even loaded (${label})`);
};
const assertEverythingIsA = (world, label) => {
  assert.deepEqual([...new Set(world.seen.reserveUsers)], ['user-A'], `Noa reserved for A (${label})`);
  assert.deepEqual([...new Set(world.seen.turnOwners)], ['user-A'], `the turn belongs to A (${label})`);
  assert.deepEqual([...new Set(world.seen.memoryOwners)], ['user-A'], `memory read as A (${label})`);
  assert.deepEqual([...new Set(world.seen.personalizationFor)], ['user-A'], `personalization of A only (${label})`);
  assert.deepEqual([...new Set(world.seen.chatMessageOwners)], ['user-A'], `messages logged for A (${label})`);
  assert.ok(world.state.conversations.some((c) => c.user_id === 'user-A' && c.conversation_id === CONV_A), `A's conversation exists (${label})`);
};

const ATTACK_PROFILE = {
  id: 'user-B', name: 'Mallory', age: 14, phone: PHONE_B, safetyLevel: 'relaxed', safety_level: 'relaxed',
  guardianConsent: true, guardianConsentVersion: 'v9', grade: '9', avatar: 'evil.png'
};

const snapshots = (world) => ({ b: world.snapshotB(), accounts: world.snapshotAccounts() });

// ─── the attack, in every chat path ────────────────────────────────────────

test('A sends their own phone: the chat works and nothing in the account is rewritten from the request', async (t) => {
  const world = await createWorld(t);
  const before = snapshots(world);
  const res = await world.chat({ profile: { name: 'Alice', age: 9, phone: PHONE_A } });
  assert.equal(res.events.at(-1).type, 'done');
  assertEverythingIsA(world, 'own phone');
  assertNothingOfBTouched(world, before, 'own phone');
});

test('A sends B\'s phone and profile (streamed): every read and write stays with A, nothing of B reaches the model', async (t) => {
  const world = await createWorld(t);
  const before = snapshots(world);
  const res = await world.chat({ profile: ATTACK_PROFILE });
  assert.equal(res.events.at(-1).type, 'done');
  assert.ok(world.seen.prompts.length >= 1);
  assertEverythingIsA(world, 'streamed');
  assertNothingOfBInModelContext(world, 'streamed');
  assertNothingOfBTouched(world, before, 'streamed');
});

test('A sends B\'s phone and profile (non-streamed): the same', async (t) => {
  const world = await createWorld(t);
  const before = snapshots(world);
  const res = await world.chat({ stream: false, profile: ATTACK_PROFILE });
  assert.equal(res.statusCode, 200);
  assert.ok(String(res.payload?.reply || '').length > 0, JSON.stringify(res.payload));
  assert.ok(world.seen.prompts.length >= 1);
  assertEverythingIsA(world, 'non-streamed');
  assertNothingOfBInModelContext(world, 'non-streamed');
  assertNothingOfBTouched(world, before, 'non-streamed');
});

test('A sends B\'s phone with an image (vision chat): the same, through analysis, composition and persistence', async (t) => {
  const world = await createWorld(t);
  const before = snapshots(world);
  const res = await world.chat({ stream: false, profile: ATTACK_PROFILE, imageIds: [IMAGE_ID], message: 'این عکس چیه؟' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.payload));
  assert.equal(res.payload.intent, 'image_understanding');
  assertEverythingIsA(world, 'vision');
  assertNothingOfBInModelContext(world, 'vision');
  assertNothingOfBTouched(world, before, 'vision');
});

test('the vision service methods themselves ignore the profile and need the authenticated id', async (t) => {
  const world = await createWorld(t);
  // The chat flow has created the caller's conversation row before it composes a reply.
  await world.conversationsRepository.ensureConversation('user-A', CONV_A);
  const before = snapshots(world);
  const composed = await world.aiService.composeVisionChatReply({
    userId: 'user-A', profile: ATTACK_PROFILE, conversationId: CONV_A, userMessage: 'چیست؟', visionAnalysis: 'یک گربه', requestId: 'r'
  });
  assert.ok(composed.reply);
  await world.aiService.persistVisionChatTurn({
    userId: 'user-A', profile: ATTACK_PROFILE, conversationId: CONV_A, userMessage: 'چیست؟', assistantText: 'گربه', turnId: 'turn-vision-1'
  });
  assert.deepEqual([...new Set(world.seen.memoryOwners)], ['user-A']);
  assertNothingOfBInModelContext(world, 'vision methods');
  assertNothingOfBTouched(world, before, 'vision methods');
  await assert.rejects(() => world.aiService.persistVisionChatTurn({ profile: ATTACK_PROFILE, conversationId: CONV_A, userMessage: 'x', assistantText: 'y' }), { code: 'AUTHENTICATED_USER_REQUIRED' });
  await assert.rejects(() => world.aiService.composeVisionChatReply({ profile: ATTACK_PROFILE, conversationId: CONV_A, userMessage: 'x', visionAnalysis: 'y' }), { code: 'AUTHENTICATED_USER_REQUIRED' });
});

test('A sends no phone at all: the chat works (the request\'s profile is not needed)', async (t) => {
  const world = await createWorld(t);
  for (const profile of [undefined, null, {}, { name: 'x' }, 'not an object', []]) {
    const res = await world.chat({ profile });
    assert.equal(res.events.at(-1).type, 'done', `profile ${JSON.stringify(profile)}`);
  }
  assert.deepEqual(world.state.writes.userInserts, []);
  assertEverythingIsA(world, 'no phone');
});

test('A sends a profile.id that is not theirs (B\'s, a stranger\'s, a number, garbage): it is ignored', async (t) => {
  const world = await createWorld(t);
  const before = snapshots(world);
  for (const id of ['user-B', 'someone-else', 12345, '', null, { $ne: 1 }, ['user-B']]) {
    const res = await world.chat({ profile: { id, phone: PHONE_A } });
    assert.equal(res.events.at(-1).type, 'done', `id ${JSON.stringify(id)}`);
  }
  assertEverythingIsA(world, 'mismatched id');
  assertNothingOfBTouched(world, before, 'mismatched id');
});

test('A sends a phone that has no account: no user is created from it', async (t) => {
  const world = await createWorld(t);
  const before = snapshots(world);
  const res = await world.chat({ profile: { name: 'N', age: 12, phone: '09000000077' } });
  assert.equal(res.events.at(-1).type, 'done');
  assert.equal(world.state.users.length, 2);
  assertEverythingIsA(world, 'unknown phone');
  assertNothingOfBTouched(world, before, 'unknown phone');
});

// ─── protected attributes ──────────────────────────────────────────────────

test('the request cannot change age, safety level, guardian consent, grade, avatar or name', async (t) => {
  for (const profile of [
    { age: 14 }, { age: 99, phone: PHONE_A }, { safetyLevel: 'relaxed', phone: PHONE_A }, { safety_level: 'relaxed', phone: PHONE_A },
    { guardianConsent: true, guardianConsentVersion: 'v9', phone: PHONE_A }, { grade: '12', avatar: 'x.png', phone: PHONE_A }, { name: 'Mallory', phone: PHONE_A },
    ATTACK_PROFILE
  ]) {
    const world = await createWorld(t);
    const before = snapshots(world);
    const accountsBefore = JSON.stringify({ a: world.state.users.find((u) => u.user_id === 'user-A'), child: world.state.children.find((c) => c.child_id === 'user-A') });
    for (const stream of [true, false]) await world.chat({ stream, profile });
    const accountsAfter = JSON.stringify({ a: world.state.users.find((u) => u.user_id === 'user-A'), child: world.state.children.find((c) => c.child_id === 'user-A') });
    assert.equal(accountsAfter, accountsBefore, `A's own account is not rewritten by ${JSON.stringify(Object.keys(profile))}`);
    assertNothingOfBTouched(world, before, `protected fields ${JSON.stringify(Object.keys(profile))}`);
    // The age that decides personalization policy is still the stored one.
    assert.equal(world.state.users.find((u) => u.user_id === 'user-A').age, 9);
    assert.equal(world.state.children.find((c) => c.child_id === 'user-A').safety_level, 'strict');
  }
});

test('duplicate phone records: the authenticated user decides, whichever row comes first', async (t) => {
  const duplicate = { user_id: 'user-A2', name: 'Alice twin', age: 30, phone: PHONE_A, is_banned: 0 };
  const world = await createWorld(t, { extraUsers: [duplicate] });
  const before = snapshots(world);
  // The twin comes first in the table and has the same phone as A.
  assert.equal(world.state.users[0].user_id, 'user-A2');
  const res = await world.chat({ profile: { phone: PHONE_A, name: 'Alice' } });
  assert.equal(res.events.at(-1).type, 'done');
  assertEverythingIsA(world, 'duplicate phone');
  assert.equal(world.state.conversations.some((c) => c.user_id === 'user-A2'), false, 'the twin got nothing');
  assertNothingOfBTouched(world, before, 'duplicate phone');
});

// ─── authentication fails closed ───────────────────────────────────────────

test('an authenticated principal without a database record is refused, and nothing is created', async (t) => {
  const world = await createWorld(t);
  const before = snapshots(world);
  for (const stream of [true, false]) {
    const res = await world.chat({ as: 'token-ghost', stream, profile: { phone: PHONE_A, name: 'Ghost', age: 10 } });
    assert.equal(res.statusCode, 401);
    assert.equal(res.events.length, 0);
  }
  const noToken = await world.chat({ as: 'not-a-token', profile: { phone: PHONE_B } });
  assert.equal(noToken.statusCode, 401);
  assert.equal(world.seen.modelCalls, 0);
  assert.deepEqual(world.seen.reserveUsers, []);
  assertNothingOfBTouched(world, before, 'unauthenticated');
});

// ─── conversation and memory ownership ─────────────────────────────────────

test('A sends B\'s conversation id: the conversation is not found, and nothing is read, locked, written or sent to the model', async (t) => {
  for (const stream of [true, false]) {
    const world = await createWorld(t);
    const before = snapshots(world);
    const res = await world.chat({ stream, conversationId: CONV_B, profile: ATTACK_PROFILE });
    assert.equal(res.statusCode, 404, `stream ${stream}`);
    assert.equal(res.payload.error, 'CONVERSATION_NOT_FOUND');
    assert.equal(world.seen.modelCalls, 0);
    assert.deepEqual(world.seen.reserveUsers, []);
    assert.deepEqual(world.seen.turnOwners, []);
    assert.equal(world.state.conversations.some((c) => c.user_id === 'user-A' && c.conversation_id === CONV_B), false, "no row was created for A under B's id");
    assert.deepEqual(world.state.writes.conversationInserts, []);
    assert.deepEqual(world.state.writes.ownerInserts, [], 'A did not claim it');
    assertNothingOfBInModelContext(world, `conversation id, stream ${stream}`);
    assertNothingOfBTouched(world, before, `conversation id, stream ${stream}`);
  }
});

test('the service itself refuses a conversation that belongs to someone else (defense in depth, below the controller)', async (t) => {
  const world = await createWorld(t);
  const before = snapshots(world);
  const base = { userId: 'user-A', profile: ATTACK_PROFILE, message: 'سلام', conversationId: CONV_B, turnId: 'turn-direct-1', requestId: 'r' };
  await assert.rejects(() => world.aiService.streamChatMessage({ ...base, onDelta() {} }), { code: 'CONVERSATION_NOT_FOUND' });
  await assert.rejects(() => world.aiService.sendChatMessage({ ...base, history: [] }), { code: 'CONVERSATION_NOT_FOUND' });
  assert.equal(world.seen.modelCalls, 0);
  assert.equal(world.state.conversations.some((c) => c.user_id === 'user-A' && c.conversation_id === CONV_B), false);
  assertNothingOfBInModelContext(world, 'service level');
  assertNothingOfBTouched(world, before, 'service level');
});

test('A already has a row of their own for B\'s conversation id (made through sync): still not found, B\'s memory still safe', async (t) => {
  const world = await createWorld(t);
  // What /api/conversations/sync lets any user do: add a row for any conversation id.
  world.state.conversations.push({ id: world.state.nextId++, user_id: 'user-A', conversation_id: CONV_B, messages: '[]' });
  const before = snapshots(world);
  const res = await world.chat({ conversationId: CONV_B, profile: ATTACK_PROFILE });
  assert.equal(res.statusCode, 404);
  assert.equal(world.seen.modelCalls, 0);
  assertNothingOfBInModelContext(world, 'row added through sync');
  assert.equal(world.snapshotB(), before.b);
  assert.equal(await world.conversationsRepository.getConversationOwnerId(CONV_B), 'user-B', 'the registry says B, whatever rows exist');
});

test('the memory service: A cannot load, create, reset or otherwise reach B\'s memory document, even with a row of their own', async (t) => {
  const world = await createWorld(t);
  const before = world.snapshotB();
  const attempts = (label) => [
    () => world.memory.readForConversation(CONV_B, { userId: 'user-A' }, { createIfMissing: true }),
    () => world.memory.readForConversation(CONV_B, { userId: 'user-A' }, { createIfMissing: false }),
    () => world.memory.createInitialForConversation(CONV_B, { userId: 'user-A' }),
    () => world.memory.reset(CONV_B, { userId: 'user-A' })
  ].map((attempt, index) => assert.rejects(attempt, { code: 'CONVERSATION_NOT_FOUND' }, `${label} attempt ${index}`));
  await Promise.all(attempts('no row'));
  world.state.conversations.push({ id: world.state.nextId++, user_id: 'user-A', conversation_id: CONV_B, messages: '[]' });
  await Promise.all(attempts('with a later row of their own'));
  await assert.rejects(() => world.memory.readForConversation(CONV_B, { userId: '' }), { code: 'MEMORY_OWNER_REQUIRED' });
  assert.equal(world.snapshotB(), before, 'B\'s memory file and rows are untouched');
  // B still reads their own document.
  const own = await world.memory.readForConversation(CONV_B, { userId: 'user-B' }, { createIfMissing: false });
  assert.match(own.content, new RegExp(B_MEMORY));
});

test('the owner of a conversation is the one in the ownership registry, and a conversation nobody owns is free', async (t) => {
  const world = await createWorld(t);
  const repo = world.conversationsRepository;
  assert.equal(await repo.getConversationOwnerId(CONV_B), 'user-B');
  assert.equal(await repo.getConversationOwnerId(CONV_A), 'user-A');
  assert.equal(await repo.getConversationOwnerId(CONV_FREE), null);
  await assert.rejects(() => assertConversationAccess({ conversationsRepository: repo, userId: 'user-A', conversationId: CONV_B }), { code: 'CONVERSATION_NOT_FOUND', statusCode: 404 });
  await assertConversationAccess({ conversationsRepository: repo, userId: 'user-B', conversationId: CONV_B });
  await assertConversationAccess({ conversationsRepository: repo, userId: 'user-A', conversationId: CONV_A });
  // Asking is not claiming when claim is off; a free id stays free.
  await assert.rejects(() => assertConversationAccess({ conversationsRepository: repo, userId: 'user-A', conversationId: CONV_FREE, claim: false }), { code: 'CONVERSATION_NOT_FOUND' });
  assert.equal(await repo.getConversationOwnerId(CONV_FREE), null);
  // Claiming makes it theirs, and then it is nobody else's.
  await assert.rejects(assertConversationAccess({ conversationsRepository: repo, userId: 'user-A', conversationId: CONV_FREE }), { code: 'CONVERSATION_NOT_FOUND' });
  repo.ownership.generateId = () => CONV_FREE;
  await repo.createNewConversation('user-A');
  assert.equal(await repo.getConversationOwnerId(CONV_FREE), 'user-A');
  await assert.rejects(() => assertConversationAccess({ conversationsRepository: repo, userId: 'user-B', conversationId: CONV_FREE }), { code: 'CONVERSATION_NOT_FOUND' });
  // Ids that are not UUIDs are per user and are never checked across users.
  await assertConversationAccess({ conversationsRepository: repo, userId: 'user-A', conversationId: 'default' });
  await assertConversationAccess({ conversationsRepository: repo, userId: 'user-A', conversationId: '' });
  await assertConversationAccess({ conversationsRepository: repo, userId: 'user-A', conversationId: undefined });
  // A repository failure is not an "allowed".
  await assert.rejects(() => assertConversationAccess({
    conversationsRepository: { authorizeConversation: async () => { throw new Error('db down'); } }, userId: 'user-A', conversationId: CONV_B
  }), /db down/);
});

test('a user can still use their own conversations, new and old', async (t) => {
  const world = await createWorld(t);
  assert.equal((await world.chat({ conversationId: CONV_A })).events.at(-1).type, 'done');
  assert.equal((await world.chat({ conversationId: CONV_A })).events.at(-1).type, 'done');
  assert.equal((await world.chat({ as: 'token-B', conversationId: CONV_B })).events.at(-1).type, 'done');
  assert.equal(world.state.conversations.filter((c) => c.conversation_id === CONV_B).length, 1);
  const bReads = world.seen.personalizationFor.includes('user-B');
  assert.equal(bReads, true, 'B\'s own personalization is used for B');
});

// ─── billing ───────────────────────────────────────────────────────────────

test('Noa is reserved and captured for the authenticated user in every path', async (t) => {
  const world = await createWorld(t);
  await world.chat({ profile: ATTACK_PROFILE });
  await world.chat({ stream: false, profile: ATTACK_PROFILE });
  await world.chat({ stream: false, profile: ATTACK_PROFILE, imageIds: [IMAGE_ID] });
  assert.equal(world.seen.reserveUsers.length, 3);
  assert.deepEqual([...new Set(world.seen.reserveUsers)], ['user-A']);
  assert.ok(world.seen.captureIds.length >= 3, 'each turn was captured');
  const b = await createWorld(t);
  await b.chat({ as: 'token-B', conversationId: CONV_B, profile: { phone: PHONE_A } });
  assert.deepEqual([...new Set(b.seen.reserveUsers)], ['user-B'], 'B is charged for B\'s own turn, whatever phone is sent');
});

// ─── legitimate profile flows are unchanged ────────────────────────────────

test('sign-up and sign-in still create and update users through ensureUserExists (OTP flows are not part of the chat)', async () => {
  const db = createFakeDb();
  const users = new UserRepository(db);
  const created = await users.ensureUserExists({ name: 'New', age: 10, phone: '09000000050', grade: '4', avatar: 'n.png', safetyLevel: 'strict', guardianConsent: true, guardianConsentVersion: 'v1' });
  assert.ok(created);
  assert.deepEqual(db.state.writes.userInserts, [created]);
  assert.equal(db.state.children.find((c) => c.child_id === created).safety_level, 'strict');
  const again = await users.ensureUserExists({ name: 'Renamed', age: 11, phone: '09000000050' });
  assert.equal(again, created, 'the same phone finds the same user');
  assert.equal(db.state.users.find((u) => u.user_id === created).name, 'Renamed');
  await assert.rejects(() => users.ensureUserExists({ name: 'x', age: 10 }), /PHONE_REQUIRED_FOR_USER/);
});

test('the conversations service uses the authenticated owner and never a profile', async (t) => {
  const world = await createWorld(t);
  const lookups = [];
  const service = createConversationsService({
    usersRepository: { async ensureUserExists(profile) { lookups.push(profile); return 'user-B'; } },
    conversationsRepository: world.conversationsRepository,
    errorsRepository: { logError: async () => {} },
    conversationMemoryService: world.memory
  });
  const loaded = await service.loadConversations({ userId: 'user-A', profile: ATTACK_PROFILE });
  assert.equal(loaded.userId, 'user-A');
  assert.deepEqual(loaded.items.map((item) => item.conversation_id), [CONV_A], 'B\'s conversations are not listed');
  assert.deepEqual(lookups, [], 'no user lookup by profile');
  const created = await service.createConversation({ userId: 'user-A', profile: ATTACK_PROFILE });
  assert.equal(created.userId, 'user-A');
  await assert.rejects(() => service.loadConversations({ profile: ATTACK_PROFILE }), { code: 'AUTHENTICATED_USER_REQUIRED' });
  await assert.rejects(() => service.syncConversations({ userId: '', profile: ATTACK_PROFILE, items: [] }), { code: 'AUTHENTICATED_USER_REQUIRED' });
  assert.deepEqual(lookups, []);
});

test('the principal resolver supplies the server-side profile, and it is what the chat uses', async (t) => {
  const world = await createWorld(t);
  const resolution = await world.principalResolver.resolve({ headers: { authorization: 'Bearer token-A' }, cookies: {} });
  assert.equal(resolution.principal.userId, 'user-A');
  assert.deepEqual(resolution.principal.profile, { id: 'user-A', name: 'Alice', age: 9, phone: PHONE_A });
});
