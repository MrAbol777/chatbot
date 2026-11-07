'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { RESULT_INPUT_ALLOWANCE } = require('../web-search');
const { SETTING_DEFINITIONS, coerceSettingValue } = require('../../settings/defaults');
const {
  CHARS_PER_TOKEN,
  maxContextCharsCeiling,
  normalizeBaseUrl,
  parseDomainList,
  resolveSearchSettings
} = require('./search-settings');

test('nothing configured means SearXNG first, Gemini Search as the fallback', () => {
  const settings = resolveSearchSettings({});
  assert.equal(settings.provider, 'searxng_then_gemini');
  assert.equal(settings.usesRetrieval, true);
  assert.equal(settings.fallsBackToGemini, true);
  assert.equal(settings.searxngUrl, 'http://searxng:8080');
  assert.equal(settings.searxngRetries, 2);
  assert.deepEqual(settings.levels.medium, { maxPages: 3, maxQueries: 2, maxContextChars: 8000 });
});

test('the admin can pick each provider, and an unknown one falls back to the default', () => {
  assert.deepEqual(
    [['searxng', true, false], ['gemini_grounding', false, false], ['searxng_then_gemini', true, true], ['nonsense', true, true]]
      .map(([provider]) => resolveSearchSettings({ 'ai.web_search.provider': provider }))
      .map((s) => [s.usesRetrieval, s.fallsBackToGemini]),
    [[true, false], [false, false], [true, true], [true, true]]
  );
});

test('every value is bounded, and a level\'s context can never outgrow its token reservation', () => {
  const wild = resolveSearchSettings({
    'ai.web_search.searxng.retries': 99,
    'ai.web_search.searxng.timeout_ms': 1,
    'ai.web_search.cache_ttl_s': -4,
    'ai.web_search.fetch.max_bytes': 'abc',
    'ai.web_search.low.max_context_chars': 10_000_000,
    'ai.web_search.high.max_pages': 50
  });
  assert.equal(wild.searxngRetries, 5);
  assert.equal(wild.searxngTimeoutMs, 1000);
  assert.equal(wild.cacheTtlSeconds, 0);
  assert.equal(wild.fetchMaxBytes, 1_000_000);
  assert.equal(wild.levels.high.maxPages, 8);
  for (const level of ['low', 'medium', 'high']) {
    const chars = resolveSearchSettings({ [`ai.web_search.${level}.max_context_chars`]: 99_999_999 }).levels[level].maxContextChars;
    assert.equal(chars, maxContextCharsCeiling(level));
    assert.ok(chars / CHARS_PER_TOKEN < RESULT_INPUT_ALLOWANCE[level]);
  }
});

test('the SearXNG address must be a plain http(s) URL; anything else means not configured', () => {
  assert.equal(normalizeBaseUrl('http://searxng:8080/'), 'http://searxng:8080');
  assert.equal(normalizeBaseUrl('https://search.example.ir/base/'), 'https://search.example.ir/base');
  for (const bad of ['', 'ftp://x', 'javascript:alert(1)', 'http://u:p@host', 'not a url', null]) assert.equal(normalizeBaseUrl(bad), '', String(bad));
  assert.equal(resolveSearchSettings({ 'ai.web_search.searxng.url': 'ftp://x' }).searxngUrl, '');
});

test('blocked domains accept commas, spaces and lines, in any form', () => {
  assert.deepEqual(parseDomainList('Bad.IR, https://www.evil.com/path\nspam.example  not_a_domain'), ['bad.ir', 'evil.com', 'spam.example']);
  assert.deepEqual(parseDomainList(null), []);
  assert.deepEqual(resolveSearchSettings({ 'ai.web_search.blocked_domains': 'a.ir,b.ir' }).blockedDomains, ['a.ir', 'b.ir']);
});

test('every setting is editable in the admin panel and validated on save', () => {
  const keys = Object.keys(SETTING_DEFINITIONS).filter((key) => key.startsWith('ai.web_search.') && /provider|searxng|region|blocked|cache|planner|fetch|max_pages|max_queries|max_context/.test(key));
  assert.ok(keys.length >= 20);
  for (const key of keys) assert.equal(SETTING_DEFINITIONS[key].adminEditable, true, key);
  assert.equal(coerceSettingValue('ai.web_search.provider', 'gemini_grounding'), 'gemini_grounding');
  assert.throws(() => coerceSettingValue('ai.web_search.provider', 'bing'));
  assert.throws(() => coerceSettingValue('ai.web_search.searxng.retries', 9));
  // Empty is allowed where it means "off": no region word, no blocked domains.
  assert.equal(coerceSettingValue('ai.web_search.region_hint', ''), null);
  assert.equal(coerceSettingValue('ai.web_search.blocked_domains', ''), null);
  assert.equal(resolveSearchSettings({ 'ai.web_search.region_hint': null }).regionHint, '');
});
