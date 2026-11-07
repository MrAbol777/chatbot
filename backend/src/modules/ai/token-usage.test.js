'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeTokenUsage } = require('./token-usage');

test('Gemini usage counts thinking tokens as output', () => {
  assert.deepEqual(normalizeTokenUsage({
    promptTokenCount: 2950,
    candidatesTokenCount: 480,
    thoughtsTokenCount: 1100,
    totalTokenCount: 4530
  }), { inputTokens: 2950, outputTokens: 1580, thinkingTokens: 1100, totalTokens: 4530 });
});

test('OpenAI usage keeps reasoning inside completion tokens', () => {
  assert.deepEqual(normalizeTokenUsage(JSON.stringify({
    prompt_tokens: 100,
    completion_tokens: 40,
    total_tokens: 140,
    completion_tokens_details: { reasoning_tokens: 10 }
  })), { inputTokens: 100, outputTokens: 40, thinkingTokens: 10, totalTokens: 140 });
});

test('Anthropic-style and invalid usage', () => {
  assert.deepEqual(normalizeTokenUsage({ input_tokens: 7, output_tokens: 3 }),
    { inputTokens: 7, outputTokens: 3, thinkingTokens: 0, totalTokens: 10 });
  assert.equal(normalizeTokenUsage(null), null);
  assert.equal(normalizeTokenUsage('not json'), null);
  assert.equal(normalizeTokenUsage({}), null);
  assert.deepEqual(normalizeTokenUsage({ promptTokenCount: -5, candidatesTokenCount: 'x' }),
    { inputTokens: 0, outputTokens: 0, thinkingTokens: 0, totalTokens: 0 });
});
