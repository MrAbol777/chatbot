'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_SETTINGS, SETTING_DEFINITIONS, coerceSettingValue } = require('../settings/defaults');
const { SETTING_KEYS, describeFlagsForLog, isUserListed, readPromptFlags } = require('./prompt-flags');

test('every flag key is a real setting whose default keeps today\'s behaviour', () => {
  for (const key of [
    SETTING_KEYS.architecture, SETTING_KEYS.composedAllowlist, SETTING_KEYS.logComposition,
    SETTING_KEYS.leakGuardMode, SETTING_KEYS.optimizerChatMode, SETTING_KEYS.optimizerChatAllowlist
  ]) {
    assert.ok(SETTING_DEFINITIONS[key], `${key} is defined`);
  }
  assert.equal(DEFAULT_SETTINGS[SETTING_KEYS.architecture], 'legacy');
  assert.deepEqual(DEFAULT_SETTINGS[SETTING_KEYS.composedAllowlist], []);
  assert.equal(DEFAULT_SETTINGS[SETTING_KEYS.leakGuardMode], 'legacy');
  assert.equal(DEFAULT_SETTINGS[SETTING_KEYS.optimizerChatMode], 'on');
  assert.deepEqual(DEFAULT_SETTINGS[SETTING_KEYS.optimizerChatAllowlist], []);
});

test('with the repository defaults, a user gets today\'s behaviour on every flag', () => {
  const flags = readPromptFlags({ ...DEFAULT_SETTINGS }, 'user-1');
  assert.equal(flags.mode, 'legacy');
  assert.equal(flags.composedRequested, false);
  assert.equal(flags.leakGuardMode, 'legacy');
  assert.equal(flags.optimizerChatEnabled, true);
  assert.equal(flags.historyEnabled, false);
  assert.equal(flags.memoryUpdateMode, 'every_turn');
});

test('no settings at all (a read failure) is the same as the defaults', () => {
  assert.deepEqual(readPromptFlags({}, 'user-1'), readPromptFlags({ ...DEFAULT_SETTINGS }, 'user-1'));
  assert.deepEqual(readPromptFlags(undefined, 'user-1'), readPromptFlags({}, 'user-1'));
  assert.deepEqual(readPromptFlags(null, undefined), readPromptFlags({}, ''));
});

test('allowlist semantics: an empty list is nobody or everyone, as defined per feature', () => {
  assert.equal(isUserListed([], 'u1', 'nobody'), false);
  assert.equal(isUserListed([], 'u1', 'everyone'), true);
  assert.equal(isUserListed(undefined, 'u1', 'nobody'), false);
  assert.equal(isUserListed(['u1'], 'u1', 'nobody'), true);
  assert.equal(isUserListed(['u1'], 'u2', 'everyone'), false);
  assert.equal(isUserListed([' u1 ', ''], 'u1', 'nobody'), true, 'blank entries are ignored');
  assert.equal(isUserListed([''], 'u1', 'nobody'), false, 'a list of blanks is an empty list');
  assert.equal(isUserListed(['u1'], '', 'nobody'), false, 'no user id never matches');
  assert.equal(isUserListed(['1'], 1, 'nobody'), true, 'numeric ids compare as text');
});

test('composed architecture: nobody enters by accident, and Phase 1 never runs it', () => {
  const requested = (settings, userId = 'u1') => readPromptFlags(settings, userId);
  // Asking for composed with an EMPTY allowlist puts nobody in it.
  assert.equal(requested({ [SETTING_KEYS.architecture]: 'composed' }).composedRequested, false);
  assert.equal(requested({ [SETTING_KEYS.architecture]: 'composed', [SETTING_KEYS.composedAllowlist]: [] }).composedRequested, false);
  // A listed user is recorded as requested; an unlisted one is not.
  const settings = { [SETTING_KEYS.architecture]: 'composed', [SETTING_KEYS.composedAllowlist]: ['u1'] };
  assert.equal(requested(settings, 'u1').composedRequested, true);
  assert.equal(requested(settings, 'u2').composedRequested, false);
  // An allowlist without the architecture switch does nothing.
  assert.equal(requested({ [SETTING_KEYS.composedAllowlist]: ['u1'] }).composedRequested, false);
  // The mode is legacy in every one of those cases: the composed prompt does not exist yet.
  for (const userId of ['u1', 'u2', '']) assert.equal(requested(settings, userId).mode, 'legacy');
  // Garbage values fall back to legacy.
  assert.equal(requested({ [SETTING_KEYS.architecture]: 'turbo', [SETTING_KEYS.composedAllowlist]: ['u1'] }).composedRequested, false);
});

test('input optimizer for chat: on by default; off and off_for_allowlist are opt-in', () => {
  const enabled = (settings, userId = 'u1') => readPromptFlags(settings, userId).optimizerChatEnabled;
  assert.equal(enabled({}), true);
  assert.equal(enabled({ [SETTING_KEYS.optimizerChatMode]: 'on', [SETTING_KEYS.optimizerChatAllowlist]: ['u1'] }), true, 'the list is ignored while mode is on');
  assert.equal(enabled({ [SETTING_KEYS.optimizerChatMode]: 'off' }), false);
  // off_for_allowlist: an EMPTY list switches it off for nobody.
  assert.equal(enabled({ [SETTING_KEYS.optimizerChatMode]: 'off_for_allowlist' }), true);
  assert.equal(enabled({ [SETTING_KEYS.optimizerChatMode]: 'off_for_allowlist', [SETTING_KEYS.optimizerChatAllowlist]: [] }), true);
  const cohort = { [SETTING_KEYS.optimizerChatMode]: 'off_for_allowlist', [SETTING_KEYS.optimizerChatAllowlist]: ['u1'] };
  assert.equal(enabled(cohort, 'u1'), false);
  assert.equal(enabled(cohort, 'u2'), true);
  assert.equal(enabled(cohort, ''), true);
  assert.equal(enabled({ [SETTING_KEYS.optimizerChatMode]: 'whatever' }), true, 'garbage keeps it on');
});

test('history flag mirrors the existing rule: off below the minimum budget, an empty allowlist means everyone', () => {
  const on = (settings, userId = 'u1') => readPromptFlags(settings, userId).historyEnabled;
  assert.equal(on({}), false);
  assert.equal(on({ [SETTING_KEYS.historyBudget]: 799 }), false);
  assert.equal(on({ [SETTING_KEYS.historyBudget]: 800 }), true);
  assert.equal(on({ [SETTING_KEYS.historyBudget]: 3000, [SETTING_KEYS.historyAllowlist]: [] }), true, 'existing semantics: empty = everyone');
  assert.equal(on({ [SETTING_KEYS.historyBudget]: 3000, [SETTING_KEYS.historyAllowlist]: ['u2'] }), false);
  assert.equal(on({ [SETTING_KEYS.historyBudget]: 3000, [SETTING_KEYS.historyAllowlist]: ['u1'] }), true);
});

test('invalid or partial settings values never switch anything on: every garbage value gives the default', () => {
  const garbage = [undefined, null, '', ' ', 0, 1, 42, true, false, {}, [], ['on'], ['composed'], 'ON', ' on', 'Precise', 'turbo', 'precise '];
  for (const value of garbage) {
    const flags = readPromptFlags({
      [SETTING_KEYS.architecture]: value,
      [SETTING_KEYS.composedAllowlist]: value,
      [SETTING_KEYS.leakGuardMode]: value,
      [SETTING_KEYS.optimizerChatMode]: value,
      [SETTING_KEYS.optimizerChatAllowlist]: value,
      [SETTING_KEYS.historyBudget]: value,
      [SETTING_KEYS.historyAllowlist]: value,
      [SETTING_KEYS.memoryUpdateMode]: value,
      [SETTING_KEYS.logComposition]: value === false ? false : undefined
    }, 'u1');
    const label = JSON.stringify(value);
    assert.equal(flags.mode, 'legacy', label);
    assert.equal(flags.composedRequested, false, label);
    assert.equal(flags.leakGuardMode, 'legacy', label);
    assert.equal(flags.optimizerChatEnabled, true, label);
    assert.equal(flags.memoryUpdateMode, 'every_turn', label);
    assert.equal(flags.logComposition, value === false ? false : true, label);
    // The history window is on only for a number of at least 800.
    assert.equal(flags.historyEnabled, false, label);
  }
});

test('lists with odd members: blanks and non-strings are ignored, a non-list is an empty list', () => {
  const settings = (list) => ({ [SETTING_KEYS.architecture]: 'composed', [SETTING_KEYS.composedAllowlist]: list });
  assert.equal(readPromptFlags(settings('u1'), 'u1').composedRequested, false, 'a string is not a list');
  assert.equal(readPromptFlags(settings({ 0: 'u1' }), 'u1').composedRequested, false);
  assert.equal(readPromptFlags(settings([null, undefined, '', '  ']), 'u1').composedRequested, false);
  assert.equal(readPromptFlags(settings([null, 'u1']), 'u1').composedRequested, true);
  assert.equal(readPromptFlags(settings([1]), 1).composedRequested, true);
});

test('the history rule can use another id than the experiments', () => {
  const settings = { [SETTING_KEYS.historyBudget]: 3000, [SETTING_KEYS.historyAllowlist]: ['resolved'] };
  assert.equal(readPromptFlags(settings, 'auth', { historyUserId: 'resolved' }).historyEnabled, true);
  assert.equal(readPromptFlags(settings, 'resolved', { historyUserId: 'auth' }).historyEnabled, false);
  assert.equal(readPromptFlags(settings, 'resolved').historyEnabled, true, 'by default both are the same id');
});

test('the log description holds names and switches only', () => {
  const flags = readPromptFlags({ [SETTING_KEYS.composedAllowlist]: ['secret-user-id'] }, 'secret-user-id');
  const text = JSON.stringify(describeFlagsForLog(flags));
  assert.equal(text.includes('secret-user-id'), false);
  assert.equal(describeFlagsForLog(null), null);
});

test('the new settings validate: only known values, and the cohort lists can be cleared', () => {
  assert.equal(coerceSettingValue(SETTING_KEYS.leakGuardMode, 'precise'), 'precise');
  assert.throws(() => coerceSettingValue(SETTING_KEYS.leakGuardMode, 'loose'), /unsupported value/);
  assert.throws(() => coerceSettingValue(SETTING_KEYS.optimizerChatMode, 'sometimes'), /unsupported value/);
  assert.throws(() => coerceSettingValue(SETTING_KEYS.architecture, 'v3'), /unsupported value/);
  assert.deepEqual(coerceSettingValue(SETTING_KEYS.composedAllowlist, []), []);
  assert.deepEqual(coerceSettingValue(SETTING_KEYS.optimizerChatAllowlist, ' a, b ,a'), ['a', 'b']);
  // Unchanged on purpose: the existing history allowlist still cannot be emptied.
  assert.throws(() => coerceSettingValue(SETTING_KEYS.historyAllowlist, []), /cannot be empty/);
});
