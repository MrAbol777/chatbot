'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { estimateChatTurnTokens } = require('./chat-token-estimate');

const profile = { model: 'gemini-2.5-flash', maxOutputTokens: 4096, thinkingBudget: 1024, systemPromptChars: 2300 };

test('ceiling covers prompt, longest reply and side calls; minimum a short reply', () => {
  const estimate = estimateChatTurnTokens({
    profile,
    message: 'x'.repeat(300),
    history: [{ role: 'user', content: 'a'.repeat(3000) }, { role: 'assistant', text: 'b'.repeat(3000) }],
    memoryChars: 1500
  });
  // system (2300 + 700) / 3 = 1000, message 100, history 2000, memory 500.
  assert.deepEqual(estimate, {
    model: 'gemini-2.5-flash',
    ceilingInputTokens: 1000 + 300 + 2000 + 500 + 6000,
    ceilingOutputTokens: 4096 + 1024 + 1500,
    minimumInputTokens: 1100,
    minimumOutputTokens: 300
  });
  assert.ok(estimate.minimumInputTokens <= estimate.ceilingInputTokens);
});

test('images count for vision and chat; huge history is capped', () => {
  const estimate = estimateChatTurnTokens({
    profile: { ...profile, thinkingBudget: 0 },
    history: [{ content: 'z'.repeat(3_000_000) }],
    imageCount: 2
  });
  assert.equal(estimate.minimumInputTokens, 1000 + 2 * 258 * 2);
  assert.equal(estimate.ceilingInputTokens, 1000 + 60_000 + 2 * 258 * 2 + 6000);
  assert.equal(estimate.ceilingOutputTokens, 4096 + 1500);
});

test('no profile means no token estimate', () => {
  assert.equal(estimateChatTurnTokens({ profile: null }), null);
  assert.equal(estimateChatTurnTokens({ profile: { maxOutputTokens: 10 } }), null);
});

test('document text is included in the minimum hold and the ceiling', () => {
  const ordinary = estimateChatTurnTokens({ profile, message: 'خلاصه کن' });
  const withDocument = estimateChatTurnTokens({ profile, message: 'خلاصه کن', documentChars: 24_000 });
  assert.equal(withDocument.minimumInputTokens - ordinary.minimumInputTokens, 8_000);
  assert.equal(withDocument.ceilingInputTokens - ordinary.ceilingInputTokens, 16_000);
});
