'use strict';

const { CHARS_PER_TOKEN } = require('./usage-meter');

// Sizes a token-billed chat reservation before any model has run.
//
// The ceiling must cover the most a turn can cost: the full prompt (system
// prompt, history, memory, images), the longest reply with thinking, and the
// side calls (input optimizer, intent router, title, memory writer). The
// minimum is what even a short reply costs; a balance below it cannot chat.
// Both are estimates: settlement always charges the provider-reported usage.

const SYSTEM_INSTRUCTION_CHARS = 700; // appended to the system prompt per turn
const SIDE_CALL_INPUT_TOKENS = 6000;
const SIDE_CALL_OUTPUT_TOKENS = 1500;
const MINIMUM_REPLY_TOKENS = 300;
const HISTORY_TOKEN_CAP = 60_000;
const IMAGE_TOKENS = 258;
const MAX_ESTIMATE = 2_000_000;

const tokens = (chars) => Math.ceil(Math.max(0, Number(chars) || 0) / CHARS_PER_TOKEN);
const bounded = (value) => Math.min(MAX_ESTIMATE, Math.max(0, Math.ceil(value)));

const messageText = (item) => {
  if (!item || typeof item !== 'object') return '';
  const value = item.content ?? item.text ?? item.message ?? '';
  return typeof value === 'string' ? value : '';
};

// `historyTokens`: when the model is shown a bounded window of recent turns, the
// ceiling is sized from that window, not from the whole stored conversation.
function estimateChatTurnTokens({ profile, message = '', history = [], imageCount = 0, documentChars = 0, memoryChars = 0, historyTokens = null }) {
  if (!profile || !profile.model) return null;
  const systemTokens = tokens(Number(profile.systemPromptChars || 0) + SYSTEM_INSTRUCTION_CHARS);
  const messageTokens = tokens(String(message || '').length);
  const historyChars = (Array.isArray(history) ? history : []).reduce((sum, item) => sum + messageText(item).length, 0);
  const historyTokenEstimate = historyTokens !== null && historyTokens !== undefined
    && Number.isFinite(Number(historyTokens)) && Number(historyTokens) >= 0
    ? Math.min(HISTORY_TOKEN_CAP, Math.ceil(Number(historyTokens)))
    : Math.min(HISTORY_TOKEN_CAP, tokens(historyChars));
  // An image is read once by the vision model and again by the chat model.
  const imageTokens = Math.max(0, Math.floor(Number(imageCount) || 0)) * IMAGE_TOKENS * 2;
  const memoryTokens = tokens(memoryChars);
  const documentTokens = tokens(documentChars);
  const replyTokens = Math.max(0, Number(profile.maxOutputTokens) || 0) + Math.max(0, Number(profile.thinkingBudget) || 0);
  // Search results the model reads back (web search turns only).
  const extraInputTokens = Math.max(0, Number(profile.extraInputTokens) || 0);

  return {
    model: String(profile.model),
    ceilingInputTokens: bounded(systemTokens + messageTokens * 3 + historyTokenEstimate + memoryTokens + imageTokens + documentTokens * 2 + SIDE_CALL_INPUT_TOKENS + extraInputTokens),
    ceilingOutputTokens: bounded(replyTokens + SIDE_CALL_OUTPUT_TOKENS),
    minimumInputTokens: bounded(systemTokens + messageTokens + imageTokens + documentTokens),
    minimumOutputTokens: Math.min(MINIMUM_REPLY_TOKENS, bounded(replyTokens + SIDE_CALL_OUTPUT_TOKENS))
  };
}

module.exports = { estimateChatTurnTokens };
