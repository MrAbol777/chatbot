'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { providerFromHost, resolveProviderIdentity } = require('./provider-identity');

const GEMINI_ORIGIN = 'https://api.metisai.ir';

test('hosts are named, and unknown ones are "custom"', () => {
  assert.equal(providerFromHost('api.metisai.ir'), 'metis');
  assert.equal(providerFromHost('eu.metisai.ir'), 'metis');
  assert.equal(providerFromHost('evilmetisai.ir'), 'custom', 'a look-alike host is not Metis');
  assert.equal(providerFromHost('api.openai.com'), 'openai');
  assert.equal(providerFromHost('api.x.ai'), 'xai');
  assert.equal(providerFromHost('generativelanguage.googleapis.com'), 'gemini');
  assert.equal(providerFromHost('llm.example.org'), 'custom');
  assert.equal(providerFromHost(''), 'unknown');
});

test('a Gemini model is identified by the Gemini endpoint, whatever the OpenAI-compatible settings say', () => {
  const identity = resolveProviderIdentity({
    model: 'gemini-2.5-flash', baseUrl: 'https://api.openai.com/v1', configuredProvider: 'openai', geminiOrigin: GEMINI_ORIGIN
  });
  assert.deepEqual(identity, { provider: 'metis', endpointHost: 'api.metisai.ir', route: 'gemini' });
});

test('any other model is identified by the configuration, then by the host', () => {
  assert.deepEqual(
    resolveProviderIdentity({ model: 'gpt-4o', baseUrl: 'https://api.openai.com/v1', configuredProvider: 'openai', geminiOrigin: GEMINI_ORIGIN }),
    { provider: 'openai', endpointHost: 'api.openai.com', route: 'openai-compatible' }
  );
  assert.equal(resolveProviderIdentity({ model: 'm', baseUrl: 'https://llm.example.org/v1', configuredProvider: 'Metis ' }).provider, 'metis', 'trimmed and lower-cased');
  assert.equal(resolveProviderIdentity({ model: 'm', baseUrl: 'https://api.metisai.ir/openai/v1' }).provider, 'metis');
  assert.equal(resolveProviderIdentity({ model: 'm', baseUrl: 'https://llm.example.org/v1' }).provider, 'custom');
});

test('a configured name that is not a plain name is ignored, so nothing odd can reach a log', () => {
  for (const configuredProvider of ['', '   ', 'has space', 'x'.repeat(40), 'a/b', 'name\nline', 5, {}, ['openai'], null, undefined]) {
    const { provider } = resolveProviderIdentity({ model: 'm', baseUrl: 'https://api.openai.com/v1', configuredProvider });
    assert.equal(provider, 'openai', `value: ${JSON.stringify(configuredProvider)}`);
  }
});

test('only a host name is returned: no path, query, credentials or port', () => {
  const identity = resolveProviderIdentity({ model: 'm', baseUrl: 'https://user:secret@llm.example.org:8443/v1/chat?key=abc' });
  assert.equal(identity.endpointHost, 'llm.example.org');
  assert.equal(JSON.stringify(identity).includes('secret'), false);
  assert.equal(JSON.stringify(identity).includes('abc'), false);
});

test('an unusable URL gives no host and "unknown", not an error', () => {
  for (const baseUrl of [undefined, null, '', 'not a url', 42]) {
    const identity = resolveProviderIdentity({ model: 'm', baseUrl });
    assert.deepEqual(identity, { provider: 'unknown', endpointHost: null, route: 'openai-compatible' });
  }
  assert.deepEqual(resolveProviderIdentity(), { provider: 'unknown', endpointHost: null, route: 'openai-compatible' });
});
