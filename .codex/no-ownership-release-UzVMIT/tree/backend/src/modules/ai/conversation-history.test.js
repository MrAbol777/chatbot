'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildHistoryWindow,
  clipEnd,
  clipMiddle,
  checkBudgetTokens,
  needsMemoryUpdate,
  pendingForMemory,
  tokensOf
} = require('./conversation-history');

// n turns: ids 1..2n, user rows odd, assistant rows even.
const makeRows = (turns, { user = (i) => `سؤال ${i}`, assistant = (i) => `جواب ${i}.` } = {}) => {
  const rows = [];
  let id = 1;
  for (let index = 1; index <= turns; index += 1) {
    rows.push({ messageId: id++, role: 'user', content: user(index), turnId: `turn-${index}` });
    rows.push({ messageId: id++, role: 'assistant', content: assistant(index), turnId: `turn-${index}` });
  }
  return rows;
};

const roles = (window) => window.messages.map((message) => message.role);

test('a short conversation is sent whole, oldest first, alternating from the user', () => {
  const window = buildHistoryWindow(makeRows(3), { budgetTokens: 2500 });
  assert.equal(window.turns, 3);
  assert.deepEqual(roles(window), ['user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
  assert.equal(window.messages[0].content, 'سؤال 1');
  assert.equal(window.messages.at(-1).content, 'جواب 3.');
  assert.equal(window.oldestMessageId, 1);
  assert.equal(window.newestMessageId, 6);
  assert.equal(window.clipped, 0);
});

test('a long conversation keeps the newest turns that fit the budget, and never more', () => {
  const rows = makeRows(60, { assistant: (i) => `جواب ${i}. ${'متن توضیحی بلند. '.repeat(30)}` });
  const window = buildHistoryWindow(rows, { budgetTokens: 2500 });
  assert.ok(window.tokens <= 2500, `tokens ${window.tokens}`);
  assert.ok(window.turns > 3 && window.turns < 30, `turns ${window.turns}`);
  assert.equal(window.newestMessageId, 120);
  assert.ok(window.oldestMessageId > 1);
  // The window is a contiguous tail: no gaps in the middle.
  assert.equal(window.messages.length, window.turns * 2);
  assert.equal(window.messages.at(-1).role, 'assistant');
});

test('the newest reply stays whole while old replies are cut at a sentence', () => {
  const longReply = (label) => `${label} ${'جمله‌ی کامل و مفید. '.repeat(120)}`;
  const rows = makeRows(4, { assistant: (i) => longReply(`جواب ${i}`) });
  const window = buildHistoryWindow(rows, { budgetTokens: 6000 });
  const replies = window.messages.filter((message) => message.role === 'assistant');
  assert.equal(replies.at(-1).content, longReply('جواب 4').trim(), 'the newest reply is untouched');
  for (const old of replies.slice(0, -1)) {
    assert.ok(old.content.length <= 800, `old reply is ${old.content.length} chars`);
    assert.match(old.content, /\. \[…\]$/, 'cut at the end of a sentence and marked');
  }
  assert.ok(window.clipped >= 3);
});

test('an oversized newest reply keeps its start and, mostly, its end', () => {
  const start = 'ابتدای داستان: '.repeat(10);
  const end = ' پایان: روباه به خانه رسید.';
  const reply = `${start}${'وسط داستان. '.repeat(900)}${end}`;
  const window = buildHistoryWindow(makeRows(1, { assistant: () => reply }), { budgetTokens: 2000 });
  const kept = window.messages[1].content;
  assert.ok(kept.length <= 3000 + 8, `kept ${kept.length}`);
  assert.ok(kept.startsWith('ابتدای داستان'));
  assert.ok(kept.endsWith('روباه به خانه رسید.'), 'the end is what "continue" refers to');
  assert.match(kept, /\n\[…\]\n/);
});

test('one huge user message is cut, and the newest turn always goes in', () => {
  const rows = makeRows(2, { user: (i) => (i === 2 ? 'پرسش بسیار بلند '.repeat(500) : 'سؤال کوتاه') });
  const window = buildHistoryWindow(rows, { budgetTokens: 800 });
  assert.ok(window.turns >= 1);
  assert.equal(window.newestMessageId, 4);
  assert.ok(window.messages.find((message) => message.role === 'user' && message.content.length > 1000).content.length <= 1500);
  assert.ok(window.tokens <= 800 + 1);
});

test('the turn being answered is left out, so a retry never sees itself', () => {
  const rows = makeRows(3);
  const window = buildHistoryWindow(rows, { budgetTokens: 2500, excludeTurnId: 'turn-3' });
  assert.equal(window.turns, 2);
  assert.equal(window.messages.at(-1).content, 'جواب 2.');
});

test('rows that cannot be paired are dropped, so the messages always alternate', () => {
  const rows = [
    { messageId: 1, role: 'assistant', content: 'یتیم' },
    { messageId: 2, role: 'user', content: 'سؤال ۱' },
    { messageId: 3, role: 'assistant', content: 'جواب ۱' },
    { messageId: 4, role: 'user', content: 'سؤال بی‌جواب' },
    { messageId: 5, role: 'user', content: 'سؤال ۲' },
    { messageId: 6, role: 'assistant', content: 'جواب ۲' },
    { messageId: 7, role: 'user', content: '   ' },
    { messageId: 8, role: 'system', content: 'نباید بیاید' },
    { messageId: 'x', role: 'user', content: 'بدون شناسه' }
  ];
  const window = buildHistoryWindow(rows, { budgetTokens: 2500 });
  assert.deepEqual(window.messages.map((message) => message.content), ['سؤال ۱', 'جواب ۱', 'سؤال ۲', 'جواب ۲']);
});

test('rows given out of order are sorted by message id', () => {
  const rows = makeRows(2).reverse();
  assert.deepEqual(buildHistoryWindow(rows, { budgetTokens: 2500 }).messages.map((message) => message.content), ['سؤال 1', 'جواب 1.', 'سؤال 2', 'جواب 2.']);
});

test('no budget, a tiny budget, or no rows gives no history', () => {
  for (const budgetTokens of [0, -5, undefined, 100]) {
    assert.equal(buildHistoryWindow(makeRows(3), { budgetTokens }).messages.length, 0);
  }
  assert.equal(buildHistoryWindow([], { budgetTokens: 2500 }).messages.length, 0);
  assert.equal(buildHistoryWindow(null, { budgetTokens: 2500 }).messages.length, 0);
});

test('clipping helpers cut where a reader would, and say so', () => {
  assert.equal(clipEnd('کوتاه', 100), 'کوتاه');
  // A sentence end close to the limit wins: the cut is clean, and marked.
  const text = `${'ا'.repeat(60)}. ${'ب'.repeat(100)}`;
  assert.equal(clipEnd(text, 80), `${'ا'.repeat(60)}. […]`);
  // No sentence or word end near the limit: a plain cut, still marked.
  assert.equal(clipEnd('ب'.repeat(200), 50), `${'ب'.repeat(46)} […]`);
  assert.match(clipEnd('کلمه '.repeat(100), 60), / \[…\]$/);
  assert.equal(clipMiddle('abc', 100), 'abc');
  assert.equal(tokensOf('x'.repeat(30)), 10);
});

// ─── when the memory document must catch up ───────────────────────────────

test('a conversation that fits the window needs no memory update', () => {
  assert.equal(needsMemoryUpdate(makeRows(4), { lastProcessedId: 0, budgetTokens: 2500 }), false);
});

test('turns about to fall out of the window, not yet in the document, call for an update', () => {
  const rows = makeRows(60, { assistant: (i) => `جواب ${i}. ${'متن توضیحی بلند. '.repeat(30)}` });
  assert.equal(needsMemoryUpdate(rows, { lastProcessedId: 0, budgetTokens: 2500 }), true);
});

test('once the document covers what the window drops, nothing is due', () => {
  const rows = makeRows(60, { assistant: (i) => `جواب ${i}. ${'متن توضیحی بلند. '.repeat(30)}` });
  // The check uses a smaller window (room for the next turn): whatever it drops must be covered.
  const small = buildHistoryWindow(rows, { budgetTokens: checkBudgetTokens(2500) });
  assert.equal(needsMemoryUpdate(rows, { lastProcessedId: small.oldestMessageId - 1, budgetTokens: 2500 }), false);
  assert.equal(needsMemoryUpdate(rows, { lastProcessedId: small.oldestMessageId - 2, budgetTokens: 2500 }), true);
});

test('the check window leaves room for the largest next turn: a full user message and a half-budget reply', () => {
  assert.equal(checkBudgetTokens(2500), 750);
  assert.equal(checkBudgetTokens(4000), 1500);
  // Never below a usable window.
  assert.equal(checkBudgetTokens(800), 400);
});

test('a long reply right after an update cannot push uncovered messages out unseen', () => {
  // The document covers up to message 20; the next turn adds a long reply.
  const rows = makeRows(30, { assistant: () => 'پاسخ نسبتاً بلند. '.repeat(40) });
  const budget = 2500;
  const covered = 20;
  // Before the next turn the check must already ask for an update ...
  const before = rows.filter((row) => row.messageId <= 40);
  assert.equal(needsMemoryUpdate(before, { lastProcessedId: covered, budgetTokens: budget }), true);
  // ... and once the document is brought up to the check window's edge, adding the
  // biggest possible next turn still leaves nothing uncovered outside the real window.
  const edge = buildHistoryWindow(before, { budgetTokens: checkBudgetTokens(budget) }).oldestMessageId - 1;
  const bigTurn = [
    { messageId: 41, role: 'user', content: 'ب'.repeat(1500), turnId: 'x' },
    { messageId: 42, role: 'assistant', content: 'ج'.repeat(2400), turnId: 'x' }
  ];
  const after = [...before, ...bigTurn];
  const realWindow = buildHistoryWindow(after, { budgetTokens: budget });
  assert.ok(realWindow.oldestMessageId <= edge + 1, `window starts at ${realWindow.oldestMessageId}, the document covers up to ${edge}`);
});

test('budgets too small to carry a window are off for the memory check too', () => {
  const rows = makeRows(60, { assistant: (i) => `جواب ${i}. ${'متن توضیحی بلند. '.repeat(30)}` });
  for (const budgetTokens of [400, 500, 666, 799]) {
    assert.equal(needsMemoryUpdate(rows, { lastProcessedId: 0, budgetTokens }), false, `budget ${budgetTokens}`);
  }
  assert.equal(needsMemoryUpdate(rows, { lastProcessedId: 0, budgetTokens: 800 }), true);
});

test('history off means no update is ever due', () => {
  assert.equal(needsMemoryUpdate(makeRows(60), { lastProcessedId: 0, budgetTokens: 0 }), false);
});

test('the pending turns are everything after the last covered message, clipped and capped', () => {
  const rows = makeRows(30, { assistant: (i) => `جواب ${i}. ${'متن. '.repeat(500)}`, user: (i) => `سؤال ${i}` });
  const pending = pendingForMemory(rows, { lastProcessedId: 20 });
  assert.equal(pending.length, 24, 'capped at 24 messages');
  assert.ok(pending[0].messageId > 20);
  assert.equal(pending.at(-1).messageId, 60);
  assert.ok(pending.every((message) => message.content.length <= 1500));
  assert.deepEqual(pending.map((message) => message.messageId), [...pending.map((message) => message.messageId)].sort((a, b) => a - b));
  assert.equal(pendingForMemory(rows, { lastProcessedId: 60 }).length, 0);
  assert.equal(pendingForMemory(rows, { lastProcessedId: 56 }).length, 4);
});
