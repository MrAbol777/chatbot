'use strict';

// Feature flags of the prompt architecture work.
//
// Every default keeps today's behaviour, and nobody enters an experiment by
// accident. The meaning of an EMPTY allowlist differs per feature, on purpose,
// and is written down here once:
//
//   ai.prompt.composed_user_allowlist        empty = NOBODY   (opt-in cohort)
//   input_optimizer.chat_user_allowlist      empty = NOBODY   (opt-in cohort)
//   ai.context.history_user_allowlist        empty = EVERYONE (existing setting,
//                                            unchanged: it only matters once
//                                            ai.context.history_budget_tokens > 0)
//
// This module is pure: settings (key -> value) in, decisions out.

const SETTING_KEYS = Object.freeze({
  architecture: 'ai.prompt.architecture',
  composedAllowlist: 'ai.prompt.composed_user_allowlist',
  logComposition: 'ai.prompt.log_composition',
  leakGuardMode: 'ai.guard.document_leak_mode',
  optimizerChatMode: 'input_optimizer.chat_mode',
  optimizerChatAllowlist: 'input_optimizer.chat_user_allowlist',
  historyBudget: 'ai.context.history_budget_tokens',
  historyAllowlist: 'ai.context.history_user_allowlist',
  memoryUpdateMode: 'ai.conversation_memory.update_mode'
});

const ARCHITECTURES = Object.freeze(['legacy', 'composed']);
const LEAK_GUARD_MODES = Object.freeze(['legacy', 'precise']);
const OPTIMIZER_CHAT_MODES = Object.freeze(['on', 'off', 'off_for_allowlist']);

const DEFAULTS = Object.freeze({
  architecture: 'legacy',
  logComposition: true,
  leakGuardMode: 'legacy',
  optimizerChatMode: 'on'
});

const asList = (value) => (Array.isArray(value)
  ? value.map((item) => String(item ?? '').trim()).filter(Boolean)
  : []);

const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

// Is the user in an allowlist? `emptyMeans` says what an empty list stands for.
function isUserListed(list, userId, emptyMeans) {
  const items = asList(list);
  if (items.length === 0) return emptyMeans === 'everyone';
  const id = String(userId ?? '').trim();
  return id !== '' && items.includes(id);
}

// Reads the settings into the decisions one turn needs.
//
// Phase 1 only PREPARES the composed architecture: `mode` is always "legacy",
// whatever is configured. `composedRequested` records what the settings ask for
// so the logs show it, and nobody is moved over.
//
// `historyUserId` is the id the existing history rule is keyed by (the service
// resolves it from the profile); it defaults to `userId`.
function readPromptFlags(settings = {}, userId = '', { historyUserId = userId } = {}) {
  const source = settings && typeof settings === 'object' ? settings : {};
  const architecture = oneOf(source[SETTING_KEYS.architecture], ARCHITECTURES, DEFAULTS.architecture);
  const composedRequested = architecture === 'composed'
    && isUserListed(source[SETTING_KEYS.composedAllowlist], userId, 'nobody');

  const leakGuardMode = oneOf(source[SETTING_KEYS.leakGuardMode], LEAK_GUARD_MODES, DEFAULTS.leakGuardMode);

  const optimizerChatMode = oneOf(source[SETTING_KEYS.optimizerChatMode], OPTIMIZER_CHAT_MODES, DEFAULTS.optimizerChatMode);
  // The optimizer is on for chat unless an experiment switches it off.
  const optimizerChatEnabled = optimizerChatMode === 'on'
    ? true
    : optimizerChatMode === 'off'
      ? false
      : !isUserListed(source[SETTING_KEYS.optimizerChatAllowlist], userId, 'nobody');

  const historyBudget = Number(source[SETTING_KEYS.historyBudget]);
  const historyEnabled = Number.isFinite(historyBudget)
    && historyBudget >= 800
    && isUserListed(source[SETTING_KEYS.historyAllowlist], historyUserId, 'everyone');

  return {
    mode: 'legacy',
    composedRequested,
    logComposition: typeof source[SETTING_KEYS.logComposition] === 'boolean'
      ? source[SETTING_KEYS.logComposition]
      : DEFAULTS.logComposition,
    leakGuardMode,
    optimizerChatMode,
    optimizerChatEnabled,
    historyEnabled,
    memoryUpdateMode: source[SETTING_KEYS.memoryUpdateMode] === 'on_overflow' ? 'on_overflow' : 'every_turn'
  };
}

// Only non-sensitive names and switches: safe to put in a log line.
function describeFlagsForLog(flags) {
  if (!flags) return null;
  return {
    mode: flags.mode,
    composedRequested: flags.composedRequested,
    leakGuardMode: flags.leakGuardMode,
    optimizerChatEnabled: flags.optimizerChatEnabled,
    historyEnabled: flags.historyEnabled,
    memoryUpdateMode: flags.memoryUpdateMode
  };
}

module.exports = {
  ARCHITECTURES,
  DEFAULTS,
  LEAK_GUARD_MODES,
  OPTIMIZER_CHAT_MODES,
  SETTING_KEYS,
  describeFlagsForLog,
  isUserListed,
  readPromptFlags
};
