'use strict';

// Decides which chat provider answers: the main one (Metis) or IranRouter.
//   off      - Metis only, exactly as without this module
//   fallback - Metis first, IranRouter when Metis fails
//   primary  - IranRouter first, Metis when it fails

const SETTING_KEYS = Object.freeze({
  mode: 'ai.chat.iranrouter.mode',
  model: 'ai.chat.iranrouter.model',
  firstReplyTimeoutMs: 'ai.chat.iranrouter.first_reply_timeout_ms'
});
const MODES = Object.freeze(['off', 'fallback', 'primary']);
const DEFAULT_MODEL = 'openai/gpt-6-luna';
const DEFAULT_FIRST_REPLY_TIMEOUT_MS = 15000;

// Statuses that say the provider (its key, credit, model or servers) is the
// problem. A 400 or 413 is about our request and would fail the same elsewhere.
const PROVIDER_STATUSES = new Set([401, 402, 403, 404, 408, 429]);

// Anything not listed is not retried: a cancelled turn, a blocked or empty
// answer, or a bug in our own code must not be sent to a second model.
function isProviderFailure(error) {
  const code = error?.code;
  if (code === 'UPSTREAM_TIMEOUT' || code === 'UPSTREAM_FETCH_FAILED' || code === 'API_KEY_MISSING') return true;
  if (code === 'UPSTREAM_REQUEST_FAILED') {
    const status = Number(error?.details?.status);
    return !status || status >= 500 || PROVIDER_STATUSES.has(status);
  }
  // What fetch and its body reader throw when the connection itself fails.
  return error instanceof TypeError && /fetch failed|terminated/i.test(error.message);
}

const readPlan = (settings = {}) => {
  const mode = MODES.includes(settings[SETTING_KEYS.mode]) ? settings[SETTING_KEYS.mode] : 'off';
  const model = String(settings[SETTING_KEYS.model] || '').trim() || DEFAULT_MODEL;
  const timeout = Number(settings[SETTING_KEYS.firstReplyTimeoutMs]);
  return {
    mode,
    model,
    firstReplyTimeoutMs: Number.isFinite(timeout) && timeout >= 3000 ? Math.min(120000, timeout) : DEFAULT_FIRST_REPLY_TIMEOUT_MS
  };
};

// One instance is shared by every chat caller, so an outage one of them sees
// spares the others the wait.
function createChatFailover({ provider, logger = console, now = Date.now, failureThreshold = 3, cooldownMs = 120000 }) {
  const health = new Map();
  const log = (message, meta) => {
    if (typeof logger.log === 'function') logger.log('FAILOVER', message, meta);
  };
  const isResting = (name) => (health.get(name)?.restUntil || 0) > now();
  const succeeded = (name) => health.delete(name);
  const failed = (name) => {
    const failures = (health.get(name)?.failures || 0) + 1;
    health.set(name, { failures, restUntil: failures >= failureThreshold ? now() + cooldownMs : 0 });
  };

  const getPlan = (settings) => {
    const plan = readPlan(settings);
    return provider.configured ? plan : { ...plan, mode: 'off' };
  };

  // `main` and `backup` receive { isLast }: only an attempt that has another one
  // after it should give up early. `canRetry` is false once the reader has
  // seen any text, because two models cannot share one answer.
  const run = async ({ plan, requestId, main, backup, canRetry = () => true }) => {
    const metis = { name: 'metis', call: main };
    const iranRouter = { name: provider.name, call: backup };
    let order = plan.mode === 'primary' ? [iranRouter, metis] : [metis, iranRouter];
    // A provider that keeps failing goes to the back of the line for a while.
    if (isResting(order[0].name) && !isResting(order[1].name)) order = [order[1], order[0]];
    const [first, second] = order;

    try {
      const result = await first.call({ isLast: false });
      succeeded(first.name);
      return { ...result, provider: first.name };
    } catch (error) {
      if (!isProviderFailure(error) || !canRetry()) throw error;
      failed(first.name);
      log('switching_provider', {
        requestId,
        from: first.name,
        to: second.name,
        code: error.code || error.name,
        status: Number(error.details?.status) || null
      });
      try {
        const result = await second.call({ isLast: true });
        succeeded(second.name);
        return { ...result, provider: second.name };
      } catch (secondError) {
        if (isProviderFailure(secondError)) failed(second.name);
        log('both_providers_failed', {
          requestId,
          code: secondError?.code || secondError?.name || null,
          status: Number(secondError?.details?.status) || null
        });
        // Text already shown belongs to the second attempt; otherwise the
        // caller keeps seeing the error it already knows how to present.
        throw canRetry() ? error : secondError;
      }
    }
  };

  return { provider, getPlan, run };
}

module.exports = {
  DEFAULT_FIRST_REPLY_TIMEOUT_MS,
  DEFAULT_MODEL,
  MODES,
  SETTING_KEYS,
  createChatFailover,
  isProviderFailure,
  readPlan
};
