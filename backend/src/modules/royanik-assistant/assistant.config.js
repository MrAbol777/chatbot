'use strict';

// Runtime configuration for the Royanik assistant.
//
// Secrets and switches that must never be editable from the admin panel come
// from the environment. Tunables an admin may change (model, daily cap) are
// admin settings, read per request through `readTunables`.

const SETTING_KEYS = Object.freeze({
  enabled: 'royanik.assistant.enabled',
  model: 'royanik.assistant.model',
  dailyLimit: 'royanik.assistant.daily_limit',
  maxToolRounds: 'royanik.assistant.max_tool_rounds'
});

const DEFAULT_MODEL = 'openai/gpt-6-luna';
const DEFAULT_DAILY_LIMIT = 20;
const DEFAULT_MAX_TOOL_ROUNDS = 4;

const SESSION_TTL_SECONDS = Object.freeze({ min: 60, default: 15 * 60, max: 60 * 60 });

// Chat input limits. The browser sends the history, so every part is capped.
const INPUT_LIMITS = Object.freeze({
  maxMessages: 24,
  maxMessageChars: 6000,
  maxTotalChars: 24000
});

const splitList = (value) => String(value || '').split(',').map((item) => item.trim()).filter(Boolean);

function loadAssistantConfig(env = process.env) {
  return {
    // Off unless explicitly switched on; nothing else in Danoa changes.
    enabled: String(env.ROYANIK_ASSISTANT_ENABLED || '').trim().toLowerCase() === 'true',
    // Keys Royanik's server uses to open a student session on Danoa.
    // Several may be listed so a key can be rotated without downtime.
    partnerKeys: splitList(env.ROYANIK_PARTNER_API_KEYS),
    // Signs short-lived session tokens. Must be long and random.
    sessionSecret: String(env.ROYANIK_SESSION_SECRET || ''),
    sessionTtlSeconds: clampInt(env.ROYANIK_SESSION_TTL_SECONDS, SESSION_TTL_SECONDS.min, SESSION_TTL_SECONDS.max, SESSION_TTL_SECONDS.default),
    // Pages allowed to frame the chat (CSP frame-ancestors), documented for the web server.
    embedAncestors: splitList(env.ROYANIK_EMBED_ANCESTORS)
  };
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

// Reads the admin-editable values from a settings map ({ key: value }).
function readTunables(settings = {}) {
  return {
    enabled: settings[SETTING_KEYS.enabled] === true,
    model: String(settings[SETTING_KEYS.model] || '').trim() || DEFAULT_MODEL,
    dailyLimit: clampInt(settings[SETTING_KEYS.dailyLimit], 1, 500, DEFAULT_DAILY_LIMIT),
    maxToolRounds: clampInt(settings[SETTING_KEYS.maxToolRounds], 1, 8, DEFAULT_MAX_TOOL_ROUNDS)
  };
}

// A reason string when the module must stay off, or null when it can start.
function configProblem(config) {
  if (!config.enabled) return 'disabled';
  if (config.partnerKeys.length === 0) return 'ROYANIK_PARTNER_API_KEYS is empty';
  if (config.partnerKeys.some((key) => key.length < 24)) return 'a partner key is shorter than 24 characters';
  if (config.sessionSecret.length < 32) return 'ROYANIK_SESSION_SECRET must be at least 32 characters';
  return null;
}

module.exports = {
  SETTING_KEYS,
  DEFAULT_MODEL,
  DEFAULT_DAILY_LIMIT,
  DEFAULT_MAX_TOOL_ROUNDS,
  SESSION_TTL_SECONDS,
  INPUT_LIMITS,
  loadAssistantConfig,
  readTunables,
  configProblem
};
