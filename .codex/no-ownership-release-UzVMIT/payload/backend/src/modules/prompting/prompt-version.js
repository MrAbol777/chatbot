'use strict';

// Prompt version identifiers.
//
// A version names the STATIC part of the chat prompt (the instructions that are
// the same for every user), so a log line can say which prompt produced a
// reply. It is a hash of the real text: editing the prompt changes the
// identifier, and nothing about a user, a conversation or its memory goes in.
//
// Format: "<architecture>:<mode>:<12 hex characters>", for example
// "arch1:legacy:3fa9c2d1e07b".

const crypto = require('node:crypto');

const PROMPT_ARCHITECTURE = 'arch1';
const HASH_LENGTH = 12;
const MODES = Object.freeze(['legacy', 'composed']);

// Line endings and trailing spaces are not part of the meaning, so an editor
// that saves "\r\n" does not look like a new prompt.
const normalize = (text) => String(text ?? '').replace(/\r\n?/g, '\n').trim();

const hashPromptText = (text) =>
  crypto.createHash('sha256').update(normalize(text), 'utf8').digest('hex').slice(0, HASH_LENGTH);

function computePromptVersion({ mode = 'legacy', staticText = '', architecture = PROMPT_ARCHITECTURE } = {}) {
  const safeMode = MODES.includes(mode) ? mode : 'legacy';
  return `${architecture}:${safeMode}:${hashPromptText(staticText)}`;
}

// The same text is hashed on every turn; remember the last one.
function createPromptVersionResolver({ architecture = PROMPT_ARCHITECTURE } = {}) {
  let lastText = null;
  let lastHash = '';
  return ({ mode = 'legacy', staticText = '' } = {}) => {
    if (lastText === null || lastText !== staticText) {
      lastText = staticText;
      lastHash = hashPromptText(staticText);
    }
    const safeMode = MODES.includes(mode) ? mode : 'legacy';
    return `${architecture}:${safeMode}:${lastHash}`;
  };
}

module.exports = {
  HASH_LENGTH,
  MODES,
  PROMPT_ARCHITECTURE,
  computePromptVersion,
  createPromptVersionResolver,
  hashPromptText
};
