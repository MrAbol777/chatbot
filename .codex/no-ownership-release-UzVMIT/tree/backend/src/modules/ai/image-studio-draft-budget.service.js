'use strict';

const { createHash } = require('node:crypto');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const integer = (value, fallback, min, max) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : fallback;
};
const budgetError = (reason) => Object.assign(new Error('Image draft preparation is unavailable.'), { code: 'IMAGE_DRAFT_BUDGET_UNAVAILABLE', reason });

function createImageStudioDraftBudgetService({ repository, env = process.env, now = () => new Date() }) {
  const config = {
    userRequests: integer(env.IMAGE_DRAFT_USER_DAILY_REQUESTS, 20, 0, 10000),
    globalRequests: integer(env.IMAGE_DRAFT_GLOBAL_DAILY_REQUESTS, 500, 0, 1000000),
    userTokens: integer(env.IMAGE_DRAFT_USER_DAILY_TOKENS, 400000, 0, 1000000000),
    globalTokens: integer(env.IMAGE_DRAFT_GLOBAL_DAILY_TOKENS, 10000000, 0, 1000000000),
    maxInputBytes: integer(env.IMAGE_DRAFT_MAX_INPUT_BYTES, 24000, 2000, 40000),
    maxOutputTokens: integer(env.IMAGE_DRAFT_MAX_OUTPUT_TOKENS, 1536, 256, 2048),
    cacheSeconds: integer(env.IMAGE_DRAFT_CACHE_SECONDS, 3600, 60, 86400)
  };
  const run = async ({ userId, conversationId, operationId, messages, modelSnapshot, call, validate }) => {
    if (!repository?.claim || !repository?.finish || !userId || !operationId || typeof call !== 'function') throw budgetError('persistent_store_required');
    const serialized = JSON.stringify(messages);
    const inputBytes = Buffer.byteLength(serialized, 'utf8');
    if (inputBytes > config.maxInputBytes) throw budgetError('input_limit');
    const date = now().toISOString().slice(0, 10);
    const operationHash = hash(`${userId}\0${conversationId}\0${operationId}`);
    const payloadHash = hash(JSON.stringify({ policy: env.IMAGE_DRAFT_POLICY_VERSION || '1', conversationId, modelSnapshot, messages }));
    // UTF-8 byte length is a conservative admission unit for bounded text,
    // not an assertion about the provider's tokenizer or a currency estimate.
    const tokenCeiling = inputBytes + config.maxOutputTokens + 1024;
    await repository.recoverExpired?.();
    const claim = await repository.claim({ operationHash, payloadHash, userId, conversationId, date, tokenCeiling,
      model: typeof modelSnapshot?.model === 'string' ? modelSnapshot.model.slice(0, 191) : null,
      limits: config, cacheSeconds: config.cacheSeconds, leaseSeconds: 90 });
    if (claim.status === 'cached') return { ...claim.result, cached: true };
    if (claim.status !== 'admitted') throw budgetError(claim.status);
    let result;
    try {
      result = await call({ maxOutputTokens: config.maxOutputTokens, timeoutMs: 20000, responseFormat: 'json_object', allowFallback: false });
    } catch (error) {
      await repository.finish({ operationHash, status: 'failed', actualTokens: error?.code === 'API_KEY_MISSING' ? 0 : null,
        accountingBasis: error?.code === 'API_KEY_MISSING' ? 'no_provider_call' : undefined,
        errorCode: String(error?.code || 'PROVIDER_FAILURE').slice(0, 100) });
      throw budgetError('provider_failure');
    }
    const usage = result?.tokenUsage;
    const total = Number(usage?.total_tokens ?? usage?.totalTokenCount ?? usage?.totalTokens);
    const actualTokens = Number.isSafeInteger(total) && total >= 0 ? total : null;
    if (typeof validate === 'function') {
      try { validate(result); } catch {
        await repository.finish({ operationHash, status: 'failed', result, actualTokens, errorCode: 'INVALID_PROVIDER_REPLY' });
        throw budgetError('invalid_reply');
      }
    }
    await repository.finish({ operationHash, status: 'succeeded', result, actualTokens });
    return result;
  };
  return { run, config };
}

module.exports = { createImageStudioDraftBudgetService };
