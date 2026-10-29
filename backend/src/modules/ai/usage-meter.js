'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const { normalizeTokenUsage } = require('./token-usage');

// One chat turn calls several models: the optimizer, the intent router, the
// chat model itself, the title generator and the memory writer. Token-based
// billing must charge for all of them, so every model call made while a meter
// is active records its usage here. Outside a meter, recording is a no-op.

const storage = new AsyncLocalStorage();

// Rough, deliberately simple token estimate for calls whose provider usage
// never arrived (an aborted stream). About three characters per token fits
// Persian and English text for the Gemini and GPT tokenizers.
const CHARS_PER_TOKEN = 3;
// Gemini counts an inline image as a fixed block of tokens.
const TOKENS_PER_IMAGE = 258;

const estimateTokensFromText = (text) => Math.ceil(String(text || '').length / CHARS_PER_TOKEN);

const collectText = (value, state) => {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    state.chars += value.length;
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectText(item, state);
    return;
  }
  if (typeof value !== 'object') return;
  if (value.inlineData || value.inline_data || value.type === 'image_url' || value.image_url) {
    state.images += 1;
    return;
  }
  if (typeof value.text === 'string') state.chars += value.text.length;
  if (typeof value.content === 'string') state.chars += value.content.length;
  if (Array.isArray(value.content)) collectText(value.content, state);
  if (Array.isArray(value.parts)) collectText(value.parts, state);
};

// Estimates prompt tokens from a Gemini or OpenAI-compatible request body,
// counting text and a fixed size per image instead of base64 characters.
function estimatePromptTokens(payload) {
  const state = { chars: 0, images: 0 };
  if (payload && typeof payload === 'object') {
    collectText(payload.systemInstruction, state);
    collectText(payload.contents, state);
    collectText(payload.messages, state);
  }
  return Math.ceil(state.chars / CHARS_PER_TOKEN) + state.images * TOKENS_PER_IMAGE;
}

function createMeter() {
  const entries = [];
  return {
    entries,
    record(entry) {
      entries.push(entry);
    },
    snapshot() {
      return entries.map((entry) => ({ ...entry }));
    }
  };
}

function runWithUsageMeter(work) {
  const meter = createMeter();
  return storage.run(meter, () => work(meter));
}

const activeMeter = () => storage.getStore() || null;

// Records one model call. `usage` is the provider's raw usage object. When it
// is missing, `estimate` ({ inputTokens, outputTokens }) is recorded instead and
// marked as estimated so billing and audits can tell the two apart.
function recordModelUsage({ model, usage, estimate, source } = {}) {
  const meter = activeMeter();
  if (!meter) return null;
  const normalized = normalizeTokenUsage(usage);
  const entry = normalized
    ? {
      model: String(model || 'unknown'),
      source: source || null,
      inputTokens: normalized.inputTokens,
      outputTokens: normalized.outputTokens,
      thinkingTokens: normalized.thinkingTokens,
      estimated: false
    }
    : {
      model: String(model || 'unknown'),
      source: source || null,
      inputTokens: Math.max(0, Math.floor(Number(estimate?.inputTokens) || 0)),
      outputTokens: Math.max(0, Math.floor(Number(estimate?.outputTokens) || 0)),
      thinkingTokens: 0,
      estimated: true
    };
  meter.record(entry);
  return entry;
}

const GEMINI_MODEL_PATTERN = /\/models\/([^/:?]+):(?:stream)?generateContent/i;

function modelFromRequest(url, body) {
  if (body && typeof body === 'object' && typeof body.model === 'string' && body.model.trim()) {
    return body.model.trim();
  }
  const match = String(url || '').match(GEMINI_MODEL_PATTERN);
  return match ? decodeURIComponent(match[1]) : null;
}

const isModelRequest = (url) =>
  GEMINI_MODEL_PATTERN.test(String(url || '')) || /\/chat\/completions(?:$|\?)/i.test(String(url || ''));

// Wraps an axios-like client so every model call made with `post` records its
// usage into the active meter. All other methods and properties pass through.
function createMeteredHttpClient(client) {
  if (!client || typeof client.post !== 'function') return client;
  return new Proxy(client, {
    get(target, property, receiver) {
      if (property !== 'post') return Reflect.get(target, property, receiver);
      return async function meteredPost(url, body, config) {
        const response = await target.post(url, body, config);
        if (activeMeter() && isModelRequest(url)) {
          const data = response?.data;
          recordModelUsage({
            model: modelFromRequest(url, body),
            usage: data?.usageMetadata || data?.usage || null,
            estimate: {
              inputTokens: estimatePromptTokens(body),
              outputTokens: 0
            },
            source: 'http'
          });
        }
        return response;
      };
    }
  });
}

module.exports = {
  CHARS_PER_TOKEN,
  createMeteredHttpClient,
  estimatePromptTokens,
  estimateTokensFromText,
  modelFromRequest,
  recordModelUsage,
  runWithUsageMeter
};
