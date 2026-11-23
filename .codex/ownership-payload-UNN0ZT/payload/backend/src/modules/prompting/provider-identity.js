'use strict';

// Which provider a chat call really goes to, for the logs.
//
// It is derived from the endpoint the call uses, never from a constant:
//   - Gemini models are sent to the Gemini endpoint of the service (an origin
//     fixed in ai.service.js), so the identity is that endpoint's.
//   - every other model is sent to the configured OpenAI-compatible base URL;
//     the configured provider name (config.chat.provider) wins, and without one
//     the name is read from the host.
// Only a name and a host name are returned: no path, query, key or user data.

const PROVIDER_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const hostOf = (url) => {
  try {
    return new URL(String(url || '')).hostname.toLowerCase();
  } catch (_error) {
    return '';
  }
};

const providerFromHost = (host) => {
  if (!host) return 'unknown';
  if (/(^|\.)metisai\.ir$/.test(host)) return 'metis';
  if (host === 'api.openai.com') return 'openai';
  if (host === 'api.x.ai') return 'xai';
  if (/(^|\.)googleapis\.com$/.test(host)) return 'gemini';
  return 'custom';
};

const isGemini = (model) => typeof model === 'string' && model.toLowerCase().includes('gemini');

function resolveProviderIdentity({ model, baseUrl, configuredProvider, geminiOrigin } = {}) {
  if (isGemini(model)) {
    const host = hostOf(geminiOrigin);
    return { provider: providerFromHost(host), endpointHost: host || null, route: 'gemini' };
  }
  const host = hostOf(baseUrl);
  const configured = typeof configuredProvider === 'string' ? configuredProvider.trim().toLowerCase() : '';
  return {
    provider: PROVIDER_NAME_PATTERN.test(configured) ? configured : providerFromHost(host),
    endpointHost: host || null,
    route: 'openai-compatible'
  };
}

module.exports = { providerFromHost, resolveProviderIdentity };
