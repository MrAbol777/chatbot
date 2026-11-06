'use strict';

// Providers report usage in different shapes. Billing and monitoring both read
// it through this one normalizer so they can never disagree on a turn's size.
//
// Gemini:    promptTokenCount, candidatesTokenCount, thoughtsTokenCount,
//            toolUsePromptTokenCount, totalTokenCount
// OpenAI:    prompt_tokens, completion_tokens (reasoning is already included)
// Anthropic: input_tokens, output_tokens
//
// Thinking tokens are billed at the output rate, so they are part of
// outputTokens. Cached prompt tokens are counted at the full input rate; that
// over-estimates cost slightly instead of under-charging.

const count = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
};

const parseUsage = (value) => {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_error) {
    return null;
  }
};

function normalizeTokenUsage(value) {
  const usage = parseUsage(value);
  if (!usage) return null;

  const isGemini = usage.promptTokenCount !== undefined
    || usage.candidatesTokenCount !== undefined
    || usage.totalTokenCount !== undefined;
  if (isGemini) {
    const inputTokens = count(usage.promptTokenCount) + count(usage.toolUsePromptTokenCount);
    const thinkingTokens = count(usage.thoughtsTokenCount);
    const outputTokens = count(usage.candidatesTokenCount) + thinkingTokens;
    const reportedTotal = count(usage.totalTokenCount);
    return {
      inputTokens,
      outputTokens,
      thinkingTokens,
      totalTokens: Math.max(reportedTotal, inputTokens + outputTokens)
    };
  }

  const inputTokens = count(usage.prompt_tokens ?? usage.input_tokens ?? usage.inputTokens);
  const outputTokens = count(usage.completion_tokens ?? usage.output_tokens ?? usage.outputTokens);
  const thinkingTokens = count(
    usage.completion_tokens_details?.reasoning_tokens ?? usage.thinkingTokens
  );
  const reportedTotal = count(usage.total_tokens ?? usage.totalTokens ?? usage.total ?? usage.total_token_count);
  if (!inputTokens && !outputTokens && !reportedTotal) return null;
  return {
    inputTokens,
    outputTokens,
    thinkingTokens,
    totalTokens: Math.max(reportedTotal, inputTokens + outputTokens)
  };
}

module.exports = { normalizeTokenUsage };
