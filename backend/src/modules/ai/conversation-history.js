'use strict';

// The recent turns of a conversation, as real chat messages.
//
// A chat model has no memory of its own: whatever it should remember has to be
// sent with the message. Danoa used to send only a private "conversation
// document" that a second model rewrote after every message. This module builds
// the cheaper and more faithful alternative every chat product uses: the last
// few turns, verbatim, within a token budget.
//
// Everything here is pure: rows in, messages out.
//
// Rows come from app_chat_messages, which only the server writes (one user row
// and one assistant row per successful turn). The browser-synced conversation
// copy is never used here: a client could forge "assistant" turns in it.

const { CHARS_PER_TOKEN } = require('./usage-meter');
const { splitTeachingImageFooter } = require('./search/teaching-images');

const MARKER = ' […]';
const USER_MESSAGE_CHARS = 1500;
const OLD_REPLY_CHARS = 800;
// The newest reply may take this share of the budget; it is what "continue" refers to.
const NEWEST_REPLY_SHARE = 0.5;
// A window needs room for at least a short turn; smaller budgets mean "off".
const MIN_USABLE_BUDGET_TOKENS = 400;
// Budgets below this are not offered at all: the next turn alone could push the
// whole window out before the memory could take it over.
const MIN_PLAN_BUDGET_TOKENS = 800;

const tokensOf = (text) => Math.ceil(String(text || '').length / CHARS_PER_TOKEN);

const toRow = (row) => ({
  messageId: Number(row?.messageId ?? row?.message_id),
  role: row?.role === 'assistant' ? 'assistant' : row?.role === 'user' ? 'user' : '',
  content: typeof row?.content !== 'string' ? '' : (row.role === 'assistant'
    ? splitTeachingImageFooter(row.content).text : row.content).trim(),
  turnId: row?.turnId ?? row?.turn_id ?? null
});

// Cuts a text to `limit` characters at the end of a sentence when one is close
// enough, otherwise at a word, and says so.
function clipEnd(text, limit) {
  const value = String(text || '');
  if (value.length <= limit) return value;
  const slice = value.slice(0, Math.max(1, limit - MARKER.length));
  const sentenceEnd = Math.max(
    slice.lastIndexOf('.'), slice.lastIndexOf('؟'), slice.lastIndexOf('?'),
    slice.lastIndexOf('!'), slice.lastIndexOf('\n')
  );
  if (sentenceEnd >= slice.length * 0.6) return `${slice.slice(0, sentenceEnd + 1).trimEnd()}${MARKER}`;
  const wordEnd = slice.lastIndexOf(' ');
  return `${(wordEnd >= slice.length * 0.6 ? slice.slice(0, wordEnd) : slice).trimEnd()}${MARKER}`;
}

// Keeps the start and, mostly, the end of a long text: what comes last is what
// "continue" or "and then?" refers to.
function clipMiddle(text, limit) {
  const value = String(text || '');
  if (value.length <= limit) return value;
  const room = Math.max(8, limit - '\n[…]\n'.length);
  const head = Math.floor(room * 0.25);
  const tail = room - head;
  return `${value.slice(0, head).trimEnd()}\n[…]\n${value.slice(value.length - tail).trimStart()}`;
}

// Pairs each user row with the assistant row that follows it. A row without a
// partner (a half-written turn) is dropped so the messages always alternate and
// start with the user, as the model requires.
function toTurns(rows) {
  const turns = [];
  let open = null;
  for (const row of rows) {
    if (row.role === 'user') {
      open = row;
    } else if (row.role === 'assistant' && open) {
      turns.push({ user: open, assistant: row });
      open = null;
    }
  }
  return turns;
}

/**
 * @param rows        app_chat_messages rows, oldest first
 * @param budgetTokens  the most the window may add to the request
 * @param excludeTurnId the turn being answered now (a retry must not see itself)
 * @returns { messages, tokens, turns, oldestMessageId, newestMessageId, clipped }
 */
function buildHistoryWindow(rows, { budgetTokens, excludeTurnId = null } = {}) {
  const budget = Math.max(0, Math.floor(Number(budgetTokens) || 0));
  const empty = { messages: [], tokens: 0, turns: 0, oldestMessageId: null, newestMessageId: null, clipped: 0 };
  if (budget < MIN_USABLE_BUDGET_TOKENS) return empty;

  const usable = (Array.isArray(rows) ? rows : [])
    .map(toRow)
    .filter((row) => row.role && row.content && Number.isFinite(row.messageId))
    .filter((row) => !(excludeTurnId && row.turnId && row.turnId === excludeTurnId))
    .sort((a, b) => a.messageId - b.messageId);
  const turns = toTurns(usable);
  if (turns.length === 0) return empty;

  const budgetChars = budget * CHARS_PER_TOKEN;
  const included = [];
  let used = 0;
  let clipped = 0;
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const newest = index === turns.length - 1;
    const user = clipEnd(turns[index].user.content, USER_MESSAGE_CHARS);
    const assistant = newest
      ? clipMiddle(turns[index].assistant.content, Math.floor(budgetChars * NEWEST_REPLY_SHARE))
      : clipEnd(turns[index].assistant.content, OLD_REPLY_CHARS);
    const cost = tokensOf(user) + tokensOf(assistant);
    // The newest turn always goes in (it is what the question is about); older
    // ones only while they fit.
    if (!newest && used + cost > budget) break;
    if (newest && cost > budget) {
      // A single oversized turn: keep as much of it as the budget allows.
      const room = budgetChars - user.length;
      included.unshift({ turn: turns[index], user, assistant: clipMiddle(assistant, Math.max(200, room)) });
      used += budget;
      clipped += 1;
      continue;
    }
    if (user !== turns[index].user.content || assistant !== turns[index].assistant.content) clipped += 1;
    included.unshift({ turn: turns[index], user, assistant });
    used += cost;
  }

  const messages = included.flatMap((item) => [
    { role: 'user', content: item.user },
    { role: 'assistant', content: item.assistant }
  ]);
  return {
    messages,
    tokens: used,
    turns: included.length,
    oldestMessageId: included[0].turn.user.messageId,
    newestMessageId: included[included.length - 1].turn.assistant.messageId,
    clipped
  };
}

// The next turn can add at most a full-size user message plus a newest reply of
// half the budget. The memory must already cover whatever that much growth
// would push out, so the check looks at a window smaller by exactly that.
const checkBudgetTokens = (budgetTokens) => Math.max(
  MIN_USABLE_BUDGET_TOKENS,
  Math.floor((Number(budgetTokens) || 0) * NEWEST_REPLY_SHARE - USER_MESSAGE_CHARS / CHARS_PER_TOKEN)
);

/**
 * True when messages are about to fall out of the window that the memory
 * document does not cover yet. The check uses a smaller window than the real
 * one, so the document is updated before the next turn pushes anything out.
 *
 * @param rows            app_chat_messages rows, oldest first
 * @param lastProcessedId the newest message the document already covers (0: none)
 */
function needsMemoryUpdate(rows, { lastProcessedId, budgetTokens }) {
  if ((Number(budgetTokens) || 0) < MIN_PLAN_BUDGET_TOKENS) return false;
  const window = buildHistoryWindow(rows, { budgetTokens: checkBudgetTokens(budgetTokens) });
  const processed = Number(lastProcessedId) || 0;
  // No window (history off, budget too small, or nothing to show): no update is due.
  if (window.oldestMessageId === null) return false;
  const normalized = (Array.isArray(rows) ? rows : []).map(toRow).filter((row) => row.role && row.content && Number.isFinite(row.messageId));
  return normalized.some((row) => row.messageId < window.oldestMessageId && row.messageId > processed);
}

/**
 * The messages the document must absorb: everything after `lastProcessedId`,
 * oldest first, at most `maxMessages`, each one clipped.
 */
function pendingForMemory(rows, { lastProcessedId, maxMessages = 24 }) {
  const processed = Number(lastProcessedId) || 0;
  return (Array.isArray(rows) ? rows : [])
    .map(toRow)
    .filter((row) => row.role && row.content && Number.isFinite(row.messageId) && row.messageId > processed)
    .sort((a, b) => a.messageId - b.messageId)
    .slice(-maxMessages)
    .map((row) => ({
      messageId: row.messageId,
      role: row.role,
      content: row.role === 'user' ? clipEnd(row.content, USER_MESSAGE_CHARS) : clipMiddle(row.content, 1200)
    }));
}

module.exports = {
  MIN_PLAN_BUDGET_TOKENS,
  MIN_USABLE_BUDGET_TOKENS,
  checkBudgetTokens,
  buildHistoryWindow,
  clipEnd,
  clipMiddle,
  needsMemoryUpdate,
  pendingForMemory,
  tokensOf
};
