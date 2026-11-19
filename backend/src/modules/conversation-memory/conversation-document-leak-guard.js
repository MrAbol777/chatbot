const DOCUMENT_TITLE = 'conversation document';
const STREAM_GUARD_MARKERS = [
  DOCUMENT_TITLE,
  'conversation objective',
  'user requirements',
  'last exchange',
  'private internal context',
  'private-conversation-memory'
];
const STREAM_HOLDBACK_LENGTH = Math.max(...STREAM_GUARD_MARKERS.map((marker) => marker.length)) - 1;

const normalizeLeadingText = (value) =>
  String(value || '')
    .replace(/^\uFEFF/, '')
    .trimStart()
    .replace(/^```(?:markdown|md)?\s*/i, '')
    .replace(/^[#*_\s:>-]+/, '')
    .toLowerCase();

const isConversationDocumentLeak = (value) => {
  const text = String(value || '').replace(/^\uFEFF/, '').trim();
  if (!text) return false;

  const normalized = text.toLowerCase();
  if (STREAM_GUARD_MARKERS.some((marker) => normalized.includes(marker))) return true;

  const lead = normalizeLeadingText(text);
  if (lead.startsWith(DOCUMENT_TITLE)) return true;

  const hasDocumentHeading = /(?:^|\n)\s{0,3}#{1,6}\s+(?:\*{1,3}\s*)?conversation document\b/i.test(text);
  if (!hasDocumentHeading) return false;

  const requiredSections = [
    'Conversation ID',
    'Conversation Objective',
    'Current Topic',
    'User Requirements',
    'Current State',
    'Last Exchange'
  ];
  const matchedSections = requiredSections.filter((heading) =>
    new RegExp(`(?:^|\\n)\\s{0,3}#{1,6}\\s+${heading}\\b`, 'i').test(text)
  );
  return matchedSections.length >= 2;
};

const releaseSafeStreamText = (value) => {
  const text = String(value || '');
  if (isConversationDocumentLeak(text)) return { blocked: true, emit: '', hold: '' };
  if (text.length <= STREAM_HOLDBACK_LENGTH) return { blocked: false, emit: '', hold: text };
  return {
    blocked: false,
    emit: text.slice(0, -STREAM_HOLDBACK_LENGTH),
    hold: text.slice(-STREAM_HOLDBACK_LENGTH)
  };
};

const createConversationDocumentLeakError = () => {
  const error = new Error('INTERNAL_CONVERSATION_DOCUMENT_LEAK_BLOCKED');
  error.code = 'INTERNAL_CONVERSATION_DOCUMENT_LEAK_BLOCKED';
  return error;
};

// ─── Precise guard (behind ai.guard.document_leak_mode = "precise") ──────────
//
// The code above is the "legacy" guard and is unchanged. It blocks any reply
// that merely CONTAINS a phrase such as "user requirements" or "last exchange",
// so an ordinary answer about software requirements fails the turn.
//
// The precise guard recognises the private memory document by its STRUCTURE.
// The document (conversation-memory.prompt.js) is a title, "Conversation
// Document", followed by 17 labelled sections in a fixed order. Evidence:
//
//   1. a private tag the application wraps the document in, or
//   2. a line that is exactly the title, or
//   3. section LABELS found in the text, in any decoration: a heading, a
//      bold or plain "Label: value" line, a bullet, a table cell, a JSON key
//      (also snake_case / camelCase). Labels are counted as a "run" while they
//      follow each other within RUN_GAP_CHARS, and the run is the document when
//        - two SIGNATURE labels (Conversation ID, Conversation Objective,
//          Active References, Critical Details..., Last Exchange) occur and at
//          least two labels follow each other in template order, or
//        - one signature label occurs and three such neighbouring pairs exist, or
//        - six neighbouring pairs exist.
//      "Neighbouring" means the next label is 1 or 2 places later in the
//      template. A status report or a ticket template uses common headings
//      (Current State, Open Tasks, ...) but not in the document's own sequence
//      and without its signature labels, so it passes.
//
// KNOWN LIMITATIONS (not solved, by design of this approach):
//   - A TRANSLATED or PARAPHRASED document (Persian headings, a summary in
//     prose) has no recognisable labels and is NOT detected. Reliable detection
//     of that needs a canary, a random token placed inside the document that
//     the model would have to copy; that changes the prompt and belongs to a
//     later phase.
//   - A SPARSE fragment (one signature label and fewer than three neighbouring
//     labels, for example "Current Topic / Open Tasks / Last Exchange") is NOT
//     detected. It cannot be told apart from an ordinary report.
//   - A leak is detected when its evidence is complete, so the first label or
//     two can already have been streamed (a title line and the tags are held
//     back and never shown).
//   - Single-word labels (Corrections, Uncertainties) count only at the start
//     of a line.
//
// SCOPE: the guard runs in ai.service.js (streamed and non-streamed chat). The
// image-analysis stream (image-understanding.service.js) does not use it: that
// path never receives the memory document (its prompt is the vision system
// prompt and the user message), so it has nothing of this kind to leak. It also
// has no output guard of any other kind. Changing that needs its own security
// contract and is intentionally not done here.
//
// COST: every step looks only at the new text plus a 64-character tail, and at
// most 96 characters of each line, so a stream is processed in linear time and
// bounded memory, whatever the length of a line.
const { REQUIRED_MEMORY_HEADINGS } = require('./conversation-memory.prompt');

const PRIVATE_TAGS = ['private-conversation-memory', 'private internal context'];
const PRIVATE_TAG_HOLDBACK = Math.max(...PRIVATE_TAGS.map((tag) => tag.length)) - 1;
const TITLE_NAME = 'conversation document';
// A title line is short; a longer line is never held back for it.
const TITLE_LINE_MAX = 80;
// Only the beginning of a line is examined for a label at its start.
const LINE_HEAD_CHARS = 96;
// Longer than the longest label, so one split across two chunks is found.
const TAIL_CHARS = 64;
// Labels further apart than this do not belong to the same run.
const RUN_GAP_CHARS = 2000;

const SIGNATURE_NAMES = new Set([
  'conversation id',
  'conversation objective',
  'active references',
  'critical details that must not be forgotten',
  'last exchange'
]);

const SECTION_TITLES = REQUIRED_MEMORY_HEADINGS
  .filter((heading) => /^##\s/.test(heading))
  .map((heading) => heading.replace(/^#+\s*/, ''));

const LABELS = SECTION_TITLES.map((title, position) => {
  const name = title.toLowerCase();
  return { title, name, words: title.split(' '), index: position + 1, signature: SIGNATURE_NAMES.has(name) };
});
const LABELS_BY_LENGTH = [...LABELS].sort((a, b) => b.name.length - a.name.length);

const capitalize = (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

// "Conversation Objective", "conversation_objective", "conversationObjective",
// "ConversationObjective". Single-word labels are too common to look for inside
// a line.
const INLINE_INDEX = new Map();
const inlineForms = [];
for (const label of LABELS) {
  if (label.words.length < 2) continue;
  const forms = [
    label.title,
    label.words.map((word) => word.toLowerCase()).join('_'),
    label.words.map((word, position) => (position === 0 ? word.toLowerCase() : capitalize(word))).join(''),
    label.words.map(capitalize).join('')
  ];
  for (const form of forms) {
    inlineForms.push(form);
    INLINE_INDEX.set(form.toLowerCase().replace(/[ _]/g, ''), label);
  }
}
inlineForms.sort((a, b) => b.length - a.length);
const MAX_LABEL_CHARS = inlineForms[0].length;
const INLINE_PATTERN = new RegExp(`(?<![A-Za-z0-9_])(?:${inlineForms.join('|')})(?![A-Za-z0-9_])`, 'g');

// What may follow a label that starts a line: the end, or a delimiter.
const LABEL_BOUNDARY = /^\s*(?:[:：|"'*_`}\]),–—-]|$)/;

const decorationName = (raw) => String(raw || '')
  .replace(/^[#*_`\s]+/, '')
  .replace(/[#*_`:：\s]+$/, '')
  .replace(/\s+/g, ' ')
  .toLowerCase();

const hasPrivateTag = (text) => {
  const lower = String(text || '').toLowerCase();
  return PRIVATE_TAGS.some((tag) => lower.includes(tag));
};

// Could this line, as far as it has come, still turn out to be the title?
const titleCandidate = (line) => {
  const rest = line.replace(/^[#*_`>\s]+/, '');
  if (!rest) return true;
  const lower = rest.toLowerCase();
  if (TITLE_NAME.startsWith(lower)) return true;
  return lower.startsWith(TITLE_NAME) && /^[#*_`:：\s]*$/.test(lower.slice(TITLE_NAME.length));
};

const newRun = () => ({ last: 0, lastPosition: -Infinity, neighbours: 0, signatures: new Set() });

const runIsDocument = (run) =>
  (run.signatures.size >= 2 && run.neighbours >= 1)
  || (run.signatures.size >= 1 && run.neighbours >= 3)
  || run.neighbours >= 6;

// Looks at a text as it arrives, in pieces of any size. Memory use and work per
// piece are bounded by the size of the piece, not by the text so far.
//   feed(chunk) -> true once the text so far is the document (and from then on)
//   flush()     -> the same, once the text has ended
//   heldLineLength() -> how many characters of the current, unfinished line the
//                       caller must keep back because it may still become the title
function createPreciseScanner() {
  let leaked = false;
  let total = 0;
  let tail = '';
  let lastCountedEnd = -1;
  let run = newRun();
  let lineBuffer = '';
  let lineStart = 0;
  let head = '';
  let headDone = false;

  const applyHit = (label, position) => {
    if (position - run.lastPosition > RUN_GAP_CHARS) run = newRun();
    if (run.last && label.index > run.last && label.index - run.last <= 2) run.neighbours += 1;
    if (label.signature) run.signatures.add(label.index);
    run.last = label.index;
    run.lastPosition = position;
    if (runIsDocument(run)) leaked = true;
  };

  // Labels are found by two routes (inside a line, and at the start of a line)
  // and not always in text order. They are queued and applied in the order of
  // their position in the TEXT, once no earlier one can still turn up, so the
  // verdict does not depend on how the stream was cut into pieces.
  const pendingHits = [];
  let hitSequence = 0;
  const queueHit = (label, start) => {
    pendingHits.push({ label, start, sequence: hitSequence });
    hitSequence += 1;
  };
  const applyHits = (horizon) => {
    if (pendingHits.length === 0) return;
    pendingHits.sort((a, b) => a.start - b.start || a.sequence - b.sequence);
    while (!leaked && pendingHits.length > 0 && pendingHits[0].start < horizon) {
      const next = pendingHits.shift();
      applyHit(next.label, next.start);
    }
  };

  // Labels written inside a line, in their exact spelling.
  const scanInline = (windowText, windowBase, final) => {
    for (const match of windowText.matchAll(INLINE_PATTERN)) {
      // A match at the very start of a window has lost its preceding character
      // (the window begins mid-text), so the "not inside a longer word" check
      // cannot be trusted. A real match never starts there: it ends in the new
      // text, more than TAIL_CHARS - MAX_LABEL_CHARS characters further on.
      if (match.index === 0 && windowBase > 0) continue;
      const relativeEnd = match.index + match[0].length;
      const end = windowBase + relativeEnd;
      if (end <= lastCountedEnd) continue;
      // A match at the very end may still grow ("...ID" -> "...IDs"); the tail
      // keeps it and it is looked at again with the next piece.
      if (!final && relativeEnd >= windowText.length) continue;
      lastCountedEnd = end;
      queueHit(INLINE_INDEX.get(match[0].toLowerCase().replace(/[ _]/g, '')), windowBase + match.index);
    }
  };

  // A label that starts a line, in any case and behind any decoration.
  const evaluateHead = () => {
    headDone = true;
    const stripped = head.replace(/^[\s>#*_`|"'{[,+•·-]+/, '').replace(/^\d{1,2}[.)]\s+/, '');
    const lower = stripped.toLowerCase();
    for (const label of LABELS_BY_LENGTH) {
      if (!lower.startsWith(label.name)) continue;
      if (!LABEL_BOUNDARY.test(stripped.slice(label.name.length))) continue;
      // Written exactly like the template, it was already counted inside the line.
      if (label.words.length >= 2 && stripped.slice(0, label.name.length) === label.title) return;
      queueHit(label, lineStart + (head.length - stripped.length));
      return;
    }
  };

  const addToLine = (segment) => {
    if (lineBuffer !== null) {
      if (segment.length > TITLE_LINE_MAX) {
        lineBuffer = null;
      } else {
        lineBuffer += segment;
        if (lineBuffer.length > TITLE_LINE_MAX || !titleCandidate(lineBuffer)) lineBuffer = null;
      }
    }
    if (!headDone) {
      head += segment.slice(0, LINE_HEAD_CHARS - head.length);
      if (head.length >= LINE_HEAD_CHARS) evaluateHead();
    }
  };

  const finishLine = () => {
    if (lineBuffer !== null && decorationName(lineBuffer) === TITLE_NAME) leaked = true;
    if (!headDone) evaluateHead();
  };

  const feedLines = (text, chunkBase) => {
    let offset = 0;
    while (!leaked) {
      const newline = text.indexOf('\n', offset);
      addToLine(newline === -1 ? text.slice(offset) : text.slice(offset, newline));
      if (newline === -1) return;
      finishLine();
      lineBuffer = '';
      head = '';
      headDone = false;
      lineStart = chunkBase + newline + 1;
      offset = newline + 1;
    }
  };

  return {
    feed(chunk) {
      if (leaked) return true;
      const text = String(chunk ?? '');
      if (!text) return false;
      const windowText = tail + text;
      if (hasPrivateTag(windowText)) {
        leaked = true;
        return true;
      }
      scanInline(windowText, total - tail.length, false);
      feedLines(text, total);
      total += text.length;
      tail = windowText.slice(-TAIL_CHARS);
      // No label can still turn up before this point: an inline one begins
      // within MAX_LABEL_CHARS of the end, one at a line start within that line.
      applyHits(Math.min(total - MAX_LABEL_CHARS, headDone ? Infinity : lineStart));
      return leaked;
    },
    flush() {
      if (leaked) return true;
      scanInline(tail, total - tail.length, true);
      finishLine();
      applyHits(Infinity);
      return leaked;
    },
    heldLineLength() {
      return lineBuffer === null ? 0 : lineBuffer.length;
    }
  };
}

const isConversationDocumentLeakPrecise = (value) => {
  const text = String(value || '').replace(/^\uFEFF/, '');
  if (!text.trim()) return false;
  const scanner = createPreciseScanner();
  return scanner.feed(text) || scanner.flush();
};

const GUARD_MODES = Object.freeze(['legacy', 'precise']);
const resolveLeakGuardMode = (value) => (GUARD_MODES.includes(value) ? value : 'legacy');

// Whole-reply check for the chosen mode.
const isDocumentLeak = (value, mode = 'legacy') =>
  (resolveLeakGuardMode(mode) === 'precise' ? isConversationDocumentLeakPrecise(value) : isConversationDocumentLeak(value));

// A stream guard has the same shape in both modes:
//   push(delta)  -> { blocked, emit }   text that may be shown now
//   flush()      -> { blocked, emit }   the held rest, once the stream ended
//   reset()                             forget what is held (the reply is replaced)
//   isLeak(text) -> boolean             whole-reply check
function createLegacyStreamGuard() {
  let held = '';
  return {
    push(delta) {
      const next = releaseSafeStreamText(held + delta);
      if (next.blocked) return { blocked: true, emit: '' };
      held = next.hold;
      return { blocked: false, emit: next.emit };
    },
    flush() {
      const emit = held;
      held = '';
      return { blocked: false, emit };
    },
    reset() { held = ''; },
    isLeak: (text) => isConversationDocumentLeak(text)
  };
}

// Holds back at most the last PRIVATE_TAG_HOLDBACK characters (a tag may be
// split across events) and the current line while it can still become the title
// (at most TITLE_LINE_MAX characters). Everything else is released at once.
function createPreciseStreamGuard() {
  let scanner = createPreciseScanner();
  let pending = '';
  return {
    push(delta) {
      const text = String(delta ?? '');
      if (scanner.feed(text)) return { blocked: true, emit: '' };
      pending += text;
      let cut = pending.length - Math.max(PRIVATE_TAG_HOLDBACK, scanner.heldLineLength());
      if (cut <= 0) return { blocked: false, emit: '' };
      // Never split a surrogate pair between two events.
      if ((pending.charCodeAt(cut - 1) & 0xfc00) === 0xd800) cut -= 1;
      const emit = pending.slice(0, cut);
      pending = pending.slice(cut);
      return { blocked: false, emit };
    },
    flush() {
      if (scanner.flush()) return { blocked: true, emit: '' };
      const emit = pending;
      pending = '';
      return { blocked: false, emit };
    },
    reset() {
      scanner = createPreciseScanner();
      pending = '';
    },
    isLeak: (text) => isConversationDocumentLeakPrecise(text)
  };
}

const createStreamLeakGuard = ({ mode = 'legacy' } = {}) =>
  (resolveLeakGuardMode(mode) === 'precise' ? createPreciseStreamGuard() : createLegacyStreamGuard());

module.exports = {
  GUARD_MODES,
  PRIVATE_TAG_HOLDBACK,
  TITLE_LINE_MAX,
  createConversationDocumentLeakError,
  createPreciseScanner,
  createStreamLeakGuard,
  isConversationDocumentLeak,
  isConversationDocumentLeakPrecise,
  isDocumentLeak,
  releaseSafeStreamText,
  resolveLeakGuardMode
};
