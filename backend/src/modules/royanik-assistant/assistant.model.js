'use strict';

const { consumeSseResponse } = require('../ai/provider-stream');

// Streaming chat call with tool support for OpenAI-compatible providers
// (IranRouter). The existing stream helper only forwards text; tool calls
// arrive as fragments and are assembled here.

const upstreamError = (code, details) => Object.assign(new Error(code), { code, details });

function createToolCallingModel({ apiKey, baseUrl, fetchImpl = null, requestTimeoutMs = 90_000 } = {}) {
  const key = String(apiKey || '').trim();
  const endpoint = `${String(baseUrl || '').replace(/\/+$/, '')}/chat/completions`;
  const doFetch = fetchImpl || ((...args) => fetch(...args));

  // Returns { text, toolCalls: [{ id, name, arguments }], finishReason, usage }.
  async function call({ model, messages, tools, toolChoice = 'auto', signal, onText }) {
    if (!key) throw upstreamError('API_KEY_MISSING');
    const timeout = AbortSignal.timeout(requestTimeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    const payload = { model, messages, stream: true, stream_options: { include_usage: true } };
    if (Array.isArray(tools) && tools.length) {
      payload.tools = tools.map((tool) => ({ type: 'function', function: tool }));
      payload.tool_choice = toolChoice;
    }

    let response;
    try {
      response = await doFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${key}` },
        body: JSON.stringify(payload),
        signal: combined
      });
    } catch (error) {
      if (signal?.aborted) throw Object.assign(new Error('ASSISTANT_ABORTED'), { code: 'ASSISTANT_ABORTED' });
      if (timeout.aborted) throw upstreamError('UPSTREAM_TIMEOUT');
      throw upstreamError('UPSTREAM_FETCH_FAILED');
    }

    const result = { text: '', toolCalls: [], finishReason: null, usage: null };
    const partial = new Map(); // index -> { id, name, arguments }

    try {
      await consumeSseResponse(response, async (data) => {
        if (data === '[DONE]') return;
        let chunk;
        try {
          chunk = JSON.parse(data);
        } catch (_error) {
          return; // a malformed keep-alive line is not fatal
        }
        if (chunk?.usage) result.usage = chunk.usage;
        const choice = chunk?.choices?.[0];
        if (!choice) return;
        if (choice.finish_reason) result.finishReason = choice.finish_reason;
        const delta = choice.delta || {};
        if (typeof delta.content === 'string' && delta.content) {
          result.text += delta.content;
          if (onText) await onText(delta.content);
        }
        for (const fragment of delta.tool_calls || []) {
          const index = Number.isInteger(fragment.index) ? fragment.index : 0;
          const current = partial.get(index) || { id: '', name: '', arguments: '' };
          if (fragment.id) current.id = fragment.id;
          if (fragment.function?.name) current.name += fragment.function.name;
          if (typeof fragment.function?.arguments === 'string') current.arguments += fragment.function.arguments;
          partial.set(index, current);
        }
      }, combined);
    } catch (error) {
      if (signal?.aborted) throw Object.assign(new Error('ASSISTANT_ABORTED'), { code: 'ASSISTANT_ABORTED' });
      if (timeout.aborted) throw upstreamError('UPSTREAM_TIMEOUT');
      throw error;
    }

    result.toolCalls = [...partial.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, value], position) => ({
        id: value.id || `call_${position}`,
        name: value.name,
        arguments: value.arguments
      }))
      .filter((callItem) => callItem.name);
    return result;
  }

  return { call, configured: Boolean(key) };
}

module.exports = { createToolCallingModel };
