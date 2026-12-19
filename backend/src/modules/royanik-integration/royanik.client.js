'use strict';

const crypto = require('node:crypto');
const {
  ENVELOPE_CONTRACT,
  TOOL_CONTRACT,
  API_PREFIX,
  ENABLED_TOOLS,
  REQUIRED_SCOPES,
  LIMITS,
  RoyanikIntegrationError,
  isUuid,
  validateToolArgs,
  validateTarget,
  buildToolRequest
} = require('./royanik.contract');

// Server-to-server client for the Royanik integrations API (phase 1, read-only).
//
// - The API key lives only here (from the backend environment). It is sent in
//   the Authorization header and never logged, put in a URL, or returned.
// - `userKey` and `editorId` are chosen by the caller from verified identity
//   and the discovered editors. A language model must never supply them.
// - Phase 1 tools only read, so a stale target is re-read and the call is
//   retried once. Write tools must not reuse that retry without idempotency.

const DEFAULTS = Object.freeze({
  pollIntervalMs: 2500,
  pollBackoffMaxMs: 6000,
  // Command TTL is 60 s; allow a small margin before giving up.
  commandTimeoutMs: 75_000,
  requestTimeoutMs: 15_000,
  maxStaleRetries: 1
});

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

const sleepDefault = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadRoyanikConfig(env = process.env) {
  const enabled = String(env.ROYANIK_INTEGRATION_ENABLED || '').trim().toLowerCase() === 'true';
  return {
    enabled,
    baseUrl: String(env.ROYANIK_BASE_URL || '').trim(),
    apiKey: String(env.ROYANIK_API_KEY || '')
  };
}

function normalizeBaseUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch (_error) {
    throw new RoyanikIntegrationError('CONFIG_INVALID', 'ROYANIK_BASE_URL is not a valid URL');
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new RoyanikIntegrationError('CONFIG_INVALID', 'ROYANIK_BASE_URL must use https (http only for localhost)');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new RoyanikIntegrationError('CONFIG_INVALID', 'ROYANIK_BASE_URL must not carry credentials, query or fragment');
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

function createRoyanikClient({
  baseUrl,
  apiKey,
  fetchImpl = globalThis.fetch,
  sleep = sleepDefault,
  now = Date.now,
  randomUuid = () => crypto.randomUUID(),
  ...overrides
} = {}) {
  if (!apiKey || typeof apiKey !== 'string') {
    throw new RoyanikIntegrationError('CONFIG_INVALID', 'ROYANIK_API_KEY is missing');
  }
  if (typeof fetchImpl !== 'function') {
    throw new RoyanikIntegrationError('CONFIG_INVALID', 'fetch is not available');
  }
  const root = normalizeBaseUrl(baseUrl);
  const options = { ...DEFAULTS, ...overrides };

  const userPath = (userKey) => {
    if (typeof userKey !== 'string' || !userKey.trim() || userKey.length > 200) {
      throw new RoyanikIntegrationError('INVALID_REQUEST', 'userKey must come from a verified identity link');
    }
    return `${root}${API_PREFIX}/${encodeURIComponent(userKey)}`;
  };

  const editorPath = (userKey, editorId) => {
    if (!isUuid(editorId)) throw new RoyanikIntegrationError('INVALID_REQUEST', 'editorId must be a UUID taken from /status');
    return `${userPath(userKey)}/editors/${editorId}`;
  };

  async function request(method, url, body) {
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json'
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(options.requestTimeoutMs)
      });
    } catch (error) {
      // Never include the URL's query or the headers; only the failure kind.
      const timedOut = error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw new RoyanikIntegrationError(timedOut ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNREACHABLE', 'Royanik API request failed');
    }
    let payload = null;
    try {
      payload = await response.json();
    } catch (_error) {
      payload = null;
    }
    if (!response.ok) {
      const code = payload?.error?.code;
      throw new RoyanikIntegrationError(
        typeof code === 'string' ? code : 'UPSTREAM_ERROR',
        `Royanik API answered ${response.status}`,
        { httpStatus: response.status }
      );
    }
    if (!payload || payload.contract !== ENVELOPE_CONTRACT || typeof payload.data !== 'object' || payload.data === null) {
      throw new RoyanikIntegrationError('INVALID_RESPONSE', 'Royanik API returned an unexpected envelope');
    }
    return payload.data;
  }

  async function getStatus(userKey) {
    const data = await request('GET', `${userPath(userKey)}/status`);
    const editors = Array.isArray(data.editors) ? data.editors : [];
    return {
      status: data.status,
      editors: editors
        .filter((editor) => editor && isUuid(editor.editorId))
        .map((editor) => ({
          editorId: editor.editorId,
          projectId: editor.projectId ?? null,
          projectTitle: editor.projectTitle ?? null,
          boardId: editor.boardId ?? null
        }))
    };
  }

  // Picks the editor to talk to. With several tabs the caller must name the
  // one that belongs to its own chat session; guessing is not allowed.
  async function resolveEditor(userKey, { editorId } = {}) {
    const { editors } = await getStatus(userKey);
    if (editorId) {
      const match = editors.find((editor) => editor.editorId === editorId);
      if (!match) throw new RoyanikIntegrationError('EDITOR_UNAVAILABLE', 'the requested editor is not open');
      return match;
    }
    if (editors.length === 0) throw new RoyanikIntegrationError('EDITOR_UNAVAILABLE', 'no open Royanik editor for this student');
    if (editors.length > 1) throw new RoyanikIntegrationError('MULTIPLE_EDITORS', 'several tabs are open; the editorId must be chosen explicitly');
    return editors[0];
  }

  async function getTools(userKey, editorId) {
    const data = await request('GET', `${editorPath(userKey, editorId)}/tools`);
    if (data.contract !== TOOL_CONTRACT) {
      throw new RoyanikIntegrationError('INVALID_RESPONSE', 'tools endpoint returned an unexpected contract');
    }
    return {
      target: validateTarget(data.target),
      tools: Array.isArray(data.tools) ? data.tools.filter((tool) => ENABLED_TOOLS.includes(tool)) : []
    };
  }

  async function awaitCommand(userKey, editorId, commandId, requestId) {
    const deadline = now() + options.commandTimeoutMs;
    let wait = options.pollIntervalMs;
    for (;;) {
      await sleep(wait);
      let data;
      try {
        data = await request('GET', `${editorPath(userKey, editorId)}/commands/${encodeURIComponent(commandId)}`);
      } catch (error) {
        // Transient failures back off; auth and contract errors do not.
        if (!(error instanceof RoyanikIntegrationError) || !(error.retryable || error.code.startsWith('UPSTREAM_'))) throw error;
        if (now() >= deadline) throw error;
        wait = Math.min(Math.ceil(wait * 1.5), options.pollBackoffMaxMs);
        continue;
      }
      if (data.status === 'pending') {
        if (now() >= deadline) throw new RoyanikIntegrationError('COMMAND_TIMEOUT', 'the student browser did not answer in time');
        continue;
      }
      if (data.status === 'expired') throw new RoyanikIntegrationError('EXPIRED', 'the command expired before the browser picked it up');
      if (data.status === 'failed') {
        const code = typeof data.result?.error === 'string' ? data.result.error : 'COMMAND_FAILED';
        throw new RoyanikIntegrationError(code, 'the student browser rejected the command');
      }
      if (data.status !== 'applied') throw new RoyanikIntegrationError('INVALID_RESPONSE', 'unknown command status');
      return validateAppliedResult(data.result, requestId);
    }
  }

  function validateAppliedResult(result, requestId) {
    if (!result || typeof result !== 'object') {
      throw new RoyanikIntegrationError('INVALID_RESPONSE', 'applied command has no result');
    }
    if (result.contract !== TOOL_CONTRACT) throw new RoyanikIntegrationError('INVALID_RESPONSE', 'result carries an unexpected contract');
    if (result.requestId !== requestId) throw new RoyanikIntegrationError('RESULT_MISMATCH', 'result belongs to a different request');
    const size = Buffer.byteLength(JSON.stringify(result), 'utf8');
    if (size > LIMITS.maxResultBytes) throw new RoyanikIntegrationError('RESULT_TOO_LARGE', 'result exceeds the contract limit');
    return { target: validateTarget(result.target), data: result.data };
  }

  async function callToolOnce(userKey, editorId, tool, args) {
    const { target, tools } = await getTools(userKey, editorId);
    if (!tools.includes(tool)) {
      // The discovery endpoint only lists tools the key's scopes allow.
      const scopeGap = REQUIRED_SCOPES[tool] ? 'INSUFFICIENT_SCOPE' : 'TOOL_DISABLED';
      throw new RoyanikIntegrationError(scopeGap, `tool "${tool}" is not offered for this editor`);
    }
    const requestId = randomUuid();
    const body = buildToolRequest({ requestId, target, tool, args });
    const accepted = await request('POST', `${editorPath(userKey, editorId)}/tools`, body);
    if (typeof accepted.commandId !== 'string' || !accepted.commandId) {
      throw new RoyanikIntegrationError('INVALID_RESPONSE', 'POST did not return a commandId');
    }
    return awaitCommand(userKey, editorId, accepted.commandId, requestId);
  }

  // Calls one read-only tool. Returns { target, data }. A stale target is
  // refreshed and the read repeated up to `maxStaleRetries` times.
  async function callTool(userKey, editorId, tool, args) {
    const cleanArgs = validateToolArgs(tool, args);
    let attempt = 0;
    for (;;) {
      try {
        return await callToolOnce(userKey, editorId, tool, cleanArgs);
      } catch (error) {
        if (error instanceof RoyanikIntegrationError && error.stale && attempt < options.maxStaleRetries) {
          attempt += 1;
          continue;
        }
        throw error;
      }
    }
  }

  return { getStatus, resolveEditor, getTools, callTool };
}

module.exports = { createRoyanikClient, loadRoyanikConfig, normalizeBaseUrl, DEFAULTS };
