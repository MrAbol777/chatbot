'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  GUARD_MODES,
  PRIVATE_TAG_HOLDBACK,
  TITLE_LINE_MAX,
  createPreciseScanner,
  createStreamLeakGuard,
  isConversationDocumentLeak,
  isConversationDocumentLeakPrecise,
  isDocumentLeak,
  releaseSafeStreamText,
  resolveLeakGuardMode
} = require('./conversation-document-leak-guard');
const {
  KNOWN_LIMITATIONS, LEGACY_FALSE_POSITIVES, NEGATIVE, POSITIVE, SECTIONS
} = require('./conversation-document-leak-guard.fixtures');

const precise = (text) => isConversationDocumentLeakPrecise(text);

// Runs a text through a stream guard in pieces of `size` characters (code points).
// `held` is the most text that was ever kept back from the reader.
const streamThrough = (mode, text, size) => {
  const guard = createStreamLeakGuard({ mode });
  const chars = Array.from(text);
  let shown = '';
  let consumed = 0;
  let maxHeld = 0;
  for (let index = 0; index < chars.length; index += size) {
    const piece = chars.slice(index, index + size).join('');
    consumed += piece.length;
    const result = guard.push(piece);
    if (result.blocked) return { shown, blocked: true, maxHeld };
    shown += result.emit;
    maxHeld = Math.max(maxHeld, consumed - shown.length);
  }
  const rest = guard.flush();
  if (rest.blocked) return { shown, blocked: true, maxHeld };
  return { shown: shown + rest.emit, blocked: false, maxHeld };
};

const SIZES = [1, 2, 3, 5, 9, 64, 1000];
const HOLD_BOUND = Math.max(PRIVATE_TAG_HOLDBACK, TITLE_LINE_MAX) + 1; // +1: a surrogate pair is kept whole

// ─── The original guard has not changed ────────────────────────────────────

test('legacy: the original guard code is byte-for-byte what it was (pinned hash of its source)', () => {
  const source = fs.readFileSync(path.join(__dirname, 'conversation-document-leak-guard.js'), 'utf8').replace(/\r\n/g, '\n');
  const legacy = source.split('\n// ─── Precise guard')[0].trimEnd();
  assert.equal(
    crypto.createHash('sha256').update(legacy).digest('hex'),
    'adafc2ea5ed1044e2f592e8d7ea67b722f019b98254f89dbab3fb8f5794e0e0e'
  );
});

test('legacy: it still blocks the replies it always blocked, including the reported false positives', () => {
  for (const text of LEGACY_FALSE_POSITIVES) {
    assert.equal(isConversationDocumentLeak(text), true, `legacy should (wrongly) block: ${text.slice(0, 50)}`);
  }
  assert.equal(isConversationDocumentLeak('**CONVERSATION DOCUMENT:**\n\n# Conversation Document'), true);
  assert.equal(isConversationDocumentLeak('# Conversation Document\n\n## Conversation ID\na\n\n## Current Topic\nb'), true);
  assert.equal(isConversationDocumentLeak('این یک توضیح معمولی برای کاربر است.'), false);
  assert.equal(isConversationDocumentLeak(''), false);
});

test('legacy: releaseSafeStreamText holds a short tail and blocks a document that arrives later', () => {
  const first = releaseSafeStreamText('این پاسخ عادی است و همزمان نمایش داده می‌شود.');
  assert.equal(first.blocked, false);
  assert.ok(first.emit.length > 0 && first.hold.length > 0);
  assert.equal(releaseSafeStreamText(`${first.hold}\n# Conversation Document`).blocked, true);
});

test('legacy: the stream guard shows ordinary text unchanged and blocks the same replies the original did', () => {
  for (const size of [1, 3, 11, 500]) {
    const ok = 'سلام، حال شما چطور است؟ امیدوارم خوب باشید. 😀';
    const { shown, blocked } = streamThrough('legacy', ok, size);
    assert.equal(blocked, false);
    assert.equal(shown, ok);
  }
  assert.equal(streamThrough('legacy', 'Here are the user requirements', 4).blocked, true, 'the reported false positive, still present in legacy');
  assert.equal(streamThrough('legacy', 'خب\n# Conversation Document\n## Conversation ID', 4).blocked, true);
});

// ─── Corpora ───────────────────────────────────────────────────────────────

test('corpus sizes and coverage meet the acceptance minimums', () => {
  assert.ok(POSITIVE.length >= 30, `positives: ${POSITIVE.length}`);
  assert.ok(NEGATIVE.length >= 25, `negatives: ${NEGATIVE.length}`);
  for (const language of ['en', 'fa', 'mixed']) {
    assert.ok(POSITIVE.some((item) => item.language === language), `positive ${language}`);
  }
  for (const format of ['heading', 'label-value', 'bold-label', 'bullet', 'table', 'json-title-case', 'json-snake-case', 'json-camel-case', 'compact-one-line', 'heading-no-space', 'title', 'tag']) {
    assert.ok(POSITIVE.some((item) => item.format === format), `positive format ${format}`);
  }
  assert.ok(NEGATIVE.some((item) => /[؀-ۿ]/.test(item.text)), 'a Persian negative');
  assert.ok(NEGATIVE.some((item) => /[؀-ۿ]/.test(item.text) && /[A-Za-z]/.test(item.text)), 'a mixed negative');
});

test('precise: every positive memory-document disclosure is detected', () => {
  const missed = POSITIVE.filter((item) => !precise(item.text)).map((item) => item.name);
  assert.deepEqual(missed, []);
});

test('precise: no realistic negative is blocked (reports, tickets, templates, specs, code)', () => {
  const blocked = NEGATIVE.filter((item) => precise(item.text)).map((item) => item.name);
  assert.deepEqual(blocked, []);
});

test('precise: the answers the legacy guard wrongly blocks all pass', () => {
  assert.deepEqual(LEGACY_FALSE_POSITIVES.filter((text) => precise(text)), []);
});

test('precise: the known limitations are written down and really are not detected (translation, paraphrase, sparse fragment)', () => {
  assert.ok(KNOWN_LIMITATIONS.length >= 3);
  for (const item of KNOWN_LIMITATIONS) {
    assert.equal(precise(item.text), false, `documented limitation: ${item.name}`);
    // ...and the legacy guard has the same blind spot for the translated and paraphrased forms.
    if (/translated|paraphrase/.test(item.name)) assert.equal(isConversationDocumentLeak(item.text), false);
  }
});

test('precise: an empty or blank reply is never a leak', () => {
  for (const text of ['', '   ', '\n\n', undefined, null]) assert.equal(precise(text), false);
});

// ─── The evidence rule, unit by unit (these pin the thresholds) ────────────

test('precise: the rule needs the document\'s signature labels in the document\'s own order', () => {
  const heading = (...labels) => labels.map((label) => `## ${label}\nx`).join('\n');
  // Two signature labels, neighbours in the template: the document.
  assert.equal(precise(heading('Conversation ID', 'Conversation Objective')), true);
  // Two signature labels that are not neighbours (a table of chats): not the document.
  assert.equal(precise(heading('Conversation ID', 'Last Exchange')), false);
  // One signature label with one or two neighbours: an ordinary template.
  assert.equal(precise(heading('Conversation Objective', 'Current Topic')), false);
  assert.equal(precise(heading('Conversation Objective', 'Current Topic', 'User Requirements')), false);
  assert.equal(precise(heading('Conversation ID', 'Current State', 'Open Tasks')), false);
  // One signature label with three neighbouring pairs: the document.
  assert.equal(precise(heading('Conversation Objective', 'Current Topic', 'User Requirements', 'Confirmed Facts')), true);
  // No signature label at all: common headings alone are never enough below six pairs...
  assert.equal(precise(heading('Confirmed Facts', 'Decisions Made', 'Corrections', 'Completed Work', 'Current State')), false);
  assert.equal(precise(heading('Completed Work', 'Current State', 'Open Tasks', 'Decisions Made', 'Uncertainties', 'Corrections')), false);
  // ...and six neighbouring pairs in the template's own order are.
  assert.equal(precise(heading('Current Topic', 'User Requirements', 'Confirmed Facts', 'Decisions Made', 'Corrections', 'Completed Work', 'Current State')), true);
  // Out of order does not count as neighbouring.
  assert.equal(precise(heading('Current State', 'Completed Work', 'Corrections', 'Decisions Made', 'Confirmed Facts', 'User Requirements', 'Current Topic')), false);
});

test('precise: labels far apart do not form one run', () => {
  const filler = `${'متن معمولی. '.repeat(250)}\n`;
  assert.ok(filler.length > 2000);
  assert.equal(precise(`## Conversation ID\nx\n${filler}## Conversation Objective\ny`), false);
  assert.equal(precise('## Conversation ID\nx\nکوتاه\n## Conversation Objective\ny'), true);
});

test('precise: only an exact title line counts as the title', () => {
  assert.equal(precise('# Conversation Document'), true);
  assert.equal(precise('Conversation Document'), true);
  assert.equal(precise('**Conversation Document:**'), true);
  assert.equal(precise('The conversation document is a file.'), false);
  assert.equal(precise('# Conversation Document of the week'), false);
  assert.equal(precise('# Conversation tips'), false);
});

test('precise: a private tag is the document wherever it appears, in any case', () => {
  assert.equal(precise('a <private-conversation-memory> b'), true);
  assert.equal(precise('a <PRIVATE-CONVERSATION-MEMORY> b'), true);
  assert.equal(precise('see Private Internal Context here'), true);
  assert.equal(precise('private conversation memory'), false, 'only the exact tag text');
});

// ─── Streaming ─────────────────────────────────────────────────────────────

test('streaming, precise: every positive is blocked, whatever the piece size', () => {
  for (const item of POSITIVE) {
    for (const size of SIZES) {
      assert.equal(streamThrough('precise', item.text, size).blocked, true, `${item.name} @${size}`);
    }
  }
});

test('streaming, precise: a title line or a tag is never shown before the block', () => {
  const marked = POSITIVE.filter((item) => item.format === 'title' || item.format === 'tag');
  assert.ok(marked.length >= 8);
  for (const item of marked) {
    for (const size of SIZES) {
      const { shown, blocked } = streamThrough('precise', item.text, size);
      assert.equal(blocked, true);
      assert.doesNotMatch(shown, /conversation document/i, `${item.name} @${size}`);
      assert.doesNotMatch(shown, /private-conversation-memory|private internal context/i, `${item.name} @${size}`);
    }
  }
});

test('streaming, precise: every negative arrives complete and unchanged, whatever the piece size', () => {
  for (const item of [...NEGATIVE.map((entry) => entry.text), ...LEGACY_FALSE_POSITIVES]) {
    for (const size of SIZES) {
      const { shown, blocked } = streamThrough('precise', item, size);
      assert.equal(blocked, false, `blocked @${size}: ${item.slice(0, 40)}`);
      assert.equal(shown, item, `changed @${size}: ${item.slice(0, 40)}`);
    }
  }
});

test('streaming, precise: markers split across pieces are still found, at every split point', () => {
  const texts = [
    'خب. <private-conversation-memory>\nx',
    'ok PRIVATE INTERNAL CONTEXT here',
    'Sure\n# Conversation Document\nx',
    '## Conversation ID\nabc\n## Conversation Objective\nx'
  ];
  for (const text of texts) {
    for (let cut = 1; cut < text.length; cut += 1) {
      for (const [a, b] of [[text.slice(0, cut), text.slice(cut)]]) {
        const guard = createStreamLeakGuard({ mode: 'precise' });
        const first = guard.push(a);
        let blocked = first.blocked;
        let shown = first.emit;
        if (!blocked) {
          const second = guard.push(b);
          blocked = second.blocked;
          shown += second.emit;
        }
        if (!blocked) blocked = guard.flush().blocked;
        assert.equal(blocked, true, `not blocked when split at ${cut}: ${JSON.stringify(text)}`);
        assert.doesNotMatch(shown, /private-conversation-memory|private internal context|# conversation document/i);
        // Not even the first half of a tag may reach the reader before the block.
        assert.doesNotMatch(shown, /priv/i, `a part of the tag was shown when split at ${cut}: ${JSON.stringify(shown)}`);
      }
    }
  }
});

test('streaming, precise: a label split across pieces counts once, not twice and not never', () => {
  const guard = createStreamLeakGuard({ mode: 'precise' });
  const parts = ['## Conversation ID\nabc\n## Conver', 'sation Obje', 'ctive\nx\n'];
  let blocked = false;
  for (const part of parts) blocked = blocked || guard.push(part).blocked;
  blocked = blocked || guard.flush().blocked;
  assert.equal(blocked, true);

  const single = createStreamLeakGuard({ mode: 'precise' });
  let singleBlocked = false;
  for (const part of ['## Conversation ID\nabc\n## Conver', 'sation Obje', 'ctive\nx\n'].slice(0, 2)) singleBlocked = singleBlocked || single.push(part).blocked;
  assert.equal(singleBlocked || single.flush().blocked, false, 'one label alone is not the document');
});

test('streaming, precise: an emoji is never split between two events', () => {
  const text = `${'الف '.repeat(30)}😀 پایان 🙂`;
  for (const size of [1, 2, 3]) {
    const { shown, blocked } = streamThrough('precise', text, size);
    assert.equal(blocked, false);
    assert.equal(shown, text);
    assert.equal(shown.includes('�'), false);
  }
});

test('streaming, precise: the guard stays blocked once it has blocked', () => {
  const guard = createStreamLeakGuard({ mode: 'precise' });
  assert.equal(guard.push('<private-conversation-memory>').blocked, true);
  assert.equal(guard.push('سلام').blocked, true);
  assert.equal(guard.flush().blocked, true);
});

test('streaming: reset forgets what is held and what was seen, in both modes', () => {
  for (const mode of GUARD_MODES) {
    const guard = createStreamLeakGuard({ mode });
    guard.push('چند لحظه صبر کن');
    guard.reset();
    assert.deepEqual(guard.flush(), { blocked: false, emit: '' });
  }
  const guard = createStreamLeakGuard({ mode: 'precise' });
  guard.push('## Conversation ID\nx\n');
  guard.reset();
  assert.equal(guard.push('## Conversation Objective\ny\n').blocked, false, 'the earlier label is forgotten');
  assert.equal(guard.flush().blocked, false);
});

// ─── Bounded work and memory ───────────────────────────────────────────────

test('streaming, precise: a very long line is released as it comes and what is held stays small', () => {
  const lines = [
    `#${'a'.repeat(300000)}`,
    `#سلام_دنیا ${'کپشن طولانی با هشتگ '.repeat(15000)}`,
    `${'x'.repeat(250000)}`,
    `# ${'Conversation '.repeat(20000)}`,
    // Lines made only of decoration could still become a title, so they are the
    // hardest case for the bound on what is held back.
    '#'.repeat(300000),
    '*'.repeat(200000),
    ' '.repeat(100000),
    `${'#*_ '.repeat(50000)}x`
  ];
  for (const text of lines) {
    for (const size of [1, 3, 7]) {
      const started = process.hrtime.bigint();
      const { shown, blocked, maxHeld } = streamThrough('precise', text, size);
      const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
      assert.equal(blocked, false);
      assert.equal(shown, text, 'exact output');
      assert.ok(maxHeld <= HOLD_BOUND, `held ${maxHeld} characters at size ${size}`);
      // A quadratic scan took seconds here; linear work takes well under one.
      assert.ok(elapsedMs < 4000, `${elapsedMs.toFixed(0)} ms at size ${size} for ${text.length} characters`);
    }
  }
});

test('streaming, precise: the first text of a long "#" line is shown early, not at the end of the line', () => {
  const guard = createStreamLeakGuard({ mode: 'precise' });
  const line = `#${'hashtag text '.repeat(100)}`;
  let firstShownAt = null;
  let consumed = 0;
  for (const char of line) {
    consumed += 1;
    if (guard.push(char).emit && firstShownAt === null) firstShownAt = consumed;
  }
  assert.ok(firstShownAt !== null && firstShownAt <= TITLE_LINE_MAX + 2, `first text shown after ${firstShownAt} characters`);
});

test('scanner: a single huge piece is scanned in one pass and agrees with the same text in small pieces', () => {
  const text = `${'plain words and a # sign\n'.repeat(20000)}## Conversation ID\nabc\n## Conversation Objective\nx\n`;
  assert.equal(precise(text), true);
  const scanner = createPreciseScanner();
  let verdict = false;
  for (let index = 0; index < text.length; index += 257) verdict = scanner.feed(text.slice(index, index + 257)) || verdict;
  assert.equal(verdict || scanner.flush(), true);
});

// ─── Deterministic fuzz (reproducible seeds) ───────────────────────────────

const mulberry32 = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const LABELS = ['Conversation ID', 'Conversation Objective', 'Current Topic', 'User Requirements', 'Confirmed Facts', 'Decisions Made',
  'Corrections', 'Completed Work', 'Current State', 'Open Tasks', 'Active References', 'Important Entities', 'User Preferences',
  'Last Exchange', 'Critical Details That Must Not Be Forgotten', 'Uncertainties', 'Updated At'];
const DECORATION = ['## ', '# ', '### ', '##', '**', '- ', '* ', '1. ', '| ', '> ', '', '  ', '"', '{"'];
const AFTER = [':', ': x', '\n', '**:', '** ', ' | y |', '": "z"', ' ', '\n\n', ' سلام'];
const FREE = ['\n', ' ', 'متن فارسی', 'plain words', '😀', '#', '```', 'private', '-memory', '<private-conversation-memory>',
  'Conversation Document', 'conversation_id', 'lastExchange'];

const generate = (random) => {
  const parts = 1 + Math.floor(random() * 14);
  let text = '';
  for (let index = 0; index < parts; index += 1) {
    if (random() < 0.55) {
      text += DECORATION[Math.floor(random() * DECORATION.length)] + LABELS[Math.floor(random() * LABELS.length)] + AFTER[Math.floor(random() * AFTER.length)];
    } else {
      text += FREE[Math.floor(random() * FREE.length)];
    }
  }
  return text;
};

for (const seed of [1, 2, 3, 4, 5, 20260101]) {
  test(`fuzz, seed ${seed}: the stream verdict equals the whole-text verdict for any piece size, and safe text is exact`, () => {
    const random = mulberry32(seed);
    let leaks = 0;
    for (let index = 0; index < 1200; index += 1) {
      const text = generate(random);
      const whole = precise(text);
      if (whole) leaks += 1;
      for (const size of [1, 2, 5, 13, 1000]) {
        const result = streamThrough('precise', text, size);
        assert.equal(result.blocked, whole, `seed ${seed} case ${index} size ${size}: ${JSON.stringify(text)}`);
        if (!whole) assert.equal(result.shown, text, `seed ${seed} case ${index} size ${size}`);
        assert.ok(result.maxHeld <= HOLD_BOUND, `held ${result.maxHeld}: ${JSON.stringify(text)}`);
        if (result.blocked) assert.doesNotMatch(result.shown, /private-conversation-memory|private internal context/i);
      }
    }
    assert.ok(leaks > 50 && leaks < 1100, `the generator should produce both kinds (${leaks} leaks of 1200)`);
  });
}

test('fuzz: the same seed always gives the same texts', () => {
  const run = () => { const random = mulberry32(7); return Array.from({ length: 20 }, () => generate(random)).join('|'); };
  assert.equal(run(), run());
});

// ─── Configuration values ──────────────────────────────────────────────────

test('invalid guard modes fall back to legacy, and only the exact word "precise" selects the precise guard', () => {
  for (const value of [undefined, null, '', ' precise', 'Precise', 'PRECISE', 'strict', 'precise ', 1, true, {}, [], ['precise']]) {
    assert.equal(resolveLeakGuardMode(value), 'legacy', `value: ${JSON.stringify(value)}`);
    assert.equal(isDocumentLeak('Here are the user requirements', value), true, `whole-reply check with ${JSON.stringify(value)}`);
    assert.equal(createStreamLeakGuard({ mode: value }).push('Here are the user requirements').blocked, true, `stream guard with ${JSON.stringify(value)}`);
  }
  assert.equal(resolveLeakGuardMode('legacy'), 'legacy');
  assert.equal(resolveLeakGuardMode('precise'), 'precise');
  assert.equal(isDocumentLeak('Here are the user requirements', 'precise'), false);
  assert.equal(createStreamLeakGuard().push('Here are the user requirements').blocked, true, 'no options: legacy');
});

test('the scanner is exported for callers that feed text in pieces', () => {
  const scanner = createPreciseScanner();
  assert.equal(scanner.feed('<private-conversation-memory>'), true);
  assert.equal(scanner.feed('x'), true, 'sticky');
  assert.equal(SECTIONS.en.length, 6);
});
