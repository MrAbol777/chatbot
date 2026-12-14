'use strict';

// IranRouter (OpenAI-compatible) client for chat replies. It knows nothing about
// Metis or about when it should be used; that decision is in chat-failover.js.

const { streamOpenAIChat } = require('../ai/provider-stream');
const { estimatePromptTokens, recordModelUsage } = require('../ai/usage-meter');

const DEFAULT_BASE_URL = 'https://iranrouter.net/api/v1';

const upstreamError = (code, details) => Object.assign(new Error(code), { code, details });

function createIranRouterProvider({ apiKey = '', baseUrl = DEFAULT_BASE_URL, fetchImpl = null } = {}) {
  const key = String(apiKey || '').trim();
  const endpoint = `${String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '')}/chat/completions`;

  const requireKey = () => {
    if (!key) throw upstreamError('API_KEY_MISSING');
  };

  // One whole reply. Usage is recorded here because no metered client sees it.
  const complete = async ({ payload, signal }) => {
    requireKey();
    let response;
    try {
      response = await (fetchImpl || fetch)(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify(payload),
        signal
      });
    } catch (error) {
      if (signal?.aborted) throw upstreamError('UPSTREAM_TIMEOUT');
      throw upstreamError('UPSTREAM_FETCH_FAILED', { cause: error?.message || String(error) });
    }
    if (!response.ok) {
      const details = await response.text().catch(() => '');
      throw upstreamError('UPSTREAM_REQUEST_FAILED', { status: response.status, details: details.slice(0, 4000) });
    }
    const data = await response.json();
    recordModelUsage({
      model: payload.model,
      usage: data?.usage || null,
      estimate: { inputTokens: estimatePromptTokens(payload), outputTokens: 0 },
      source: 'http'
    });
    const content = data?.choices?.[0]?.message?.content;
    const reply = typeof content === 'string' ? content.trim() : '';
    if (!reply) throw upstreamError('EMPTY_UPSTREAM_REPLY');
    return { reply, tokenUsage: data?.usage || null };
  };

  const stream = async ({ payload, signal, onDelta }) => {
    requireKey();
    return streamOpenAIChat({ endpoint, apiKey: key, payload, signal, onDelta });
  };

  return { name: 'iranrouter', baseUrl, configured: Boolean(key), complete, stream };
}

module.exports = { DEFAULT_BASE_URL, createIranRouterProvider };
