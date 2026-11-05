'use strict';

// Settings of the self-hosted web search ("retrieval") path. The provider
// choice lives here too, so an admin can move chat search between SearXNG and
// Gemini's own Google Search grounding without a deploy.
//
// Pure: stored settings in, one validated shape out.

const { RESULT_INPUT_ALLOWANCE, WEB_SEARCH_LEVELS } = require('../web-search');

const PROVIDERS = Object.freeze({
  searxngThenGemini: 'searxng_then_gemini',
  searxng: 'searxng',
  gemini: 'gemini_grounding'
});

const PROVIDER_VALUES = Object.freeze(Object.values(PROVIDERS));

const PROVIDER_LABELS = Object.freeze({
  [PROVIDERS.searxngThenGemini]: 'SearXNG، و در صورت خطا Gemini Search',
  [PROVIDERS.searxng]: 'فقط SearXNG',
  [PROVIDERS.gemini]: 'فقط Gemini Search (Google grounding)'
});

const SEARCH_SETTING_KEYS = Object.freeze({
  provider: 'ai.web_search.provider',
  searxngUrl: 'ai.web_search.searxng.url',
  searxngTimeoutMs: 'ai.web_search.searxng.timeout_ms',
  searxngRetries: 'ai.web_search.searxng.retries',
  regionHint: 'ai.web_search.region_hint',
  blockedDomains: 'ai.web_search.blocked_domains',
  cacheTtlSeconds: 'ai.web_search.cache_ttl_s',
  plannerModel: 'ai.web_search.planner.model',
  plannerTimeoutMs: 'ai.web_search.planner.timeout_ms',
  fetchTimeoutMs: 'ai.web_search.fetch.timeout_ms',
  fetchMaxBytes: 'ai.web_search.fetch.max_bytes',
  maxPages: (level) => `ai.web_search.${level}.max_pages`,
  maxContextChars: (level) => `ai.web_search.${level}.max_context_chars`,
  maxQueries: (level) => `ai.web_search.${level}.max_queries`
});

const LEVEL_DEFAULTS = Object.freeze({
  low: Object.freeze({ maxPages: 0, maxContextChars: 4000, maxQueries: 1 }),
  medium: Object.freeze({ maxPages: 3, maxContextChars: 8000, maxQueries: 2 }),
  high: Object.freeze({ maxPages: 5, maxContextChars: 16_000, maxQueries: 3 })
});

const DEFAULTS = Object.freeze({
  provider: PROVIDERS.searxngThenGemini,
  searxngUrl: 'http://searxng:8080',
  searxngTimeoutMs: 6000,
  searxngRetries: 2,
  regionHint: 'ایران',
  blockedDomains: '',
  cacheTtlSeconds: 300,
  plannerModel: 'gemini-2.5-flash-lite',
  plannerTimeoutMs: 5000,
  fetchTimeoutMs: 5000,
  fetchMaxBytes: 1_000_000
});

// The reservation of a search turn holds RESULT_INPUT_ALLOWANCE tokens for the
// results, and a planner call besides. A level's context may not outgrow that,
// whatever an admin types, or a turn could overrun its reservation.
const PLANNER_TOKEN_ALLOWANCE = 1500;
const INSTRUCTION_TOKEN_ALLOWANCE = 500;
const CHARS_PER_TOKEN = 3;

const maxContextCharsCeiling = (level) =>
  Math.max(0, (RESULT_INPUT_ALLOWANCE[level] || 0) - INSTRUCTION_TOKEN_ALLOWANCE) * CHARS_PER_TOKEN;

const boundedInteger = (value, fallback, minimum, maximum) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, Math.round(number))) : fallback;
};

const cleanString = (value, fallback = '') => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text || fallback;
};

// Accepts an http(s) base URL without credentials; anything else means "not
// configured", which makes the search path fail fast into its fallback.
function normalizeBaseUrl(value) {
  const raw = cleanString(value);
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (url.username || url.password) return '';
    return url.toString().replace(/\/+$/, '');
  } catch (_error) {
    return '';
  }
}

// One domain per entry, comma or newline separated: "example.com, bad.ir".
function parseDomainList(value) {
  const entries = Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/);
  const domains = new Set();
  for (const entry of entries) {
    const host = String(entry || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    if (/^[a-z0-9.-]+\.[a-z0-9-]{2,}$/.test(host)) domains.add(host);
  }
  return [...domains];
}

function resolveSearchSettings(settings = {}) {
  const get = (key) => settings[key];
  const provider = PROVIDER_VALUES.includes(get(SEARCH_SETTING_KEYS.provider))
    ? get(SEARCH_SETTING_KEYS.provider)
    : DEFAULTS.provider;
  const levels = {};
  for (const level of WEB_SEARCH_LEVELS) {
    const defaults = LEVEL_DEFAULTS[level];
    levels[level] = {
      maxPages: boundedInteger(get(SEARCH_SETTING_KEYS.maxPages(level)), defaults.maxPages, 0, 8),
      maxQueries: boundedInteger(get(SEARCH_SETTING_KEYS.maxQueries(level)), defaults.maxQueries, 1, 4),
      maxContextChars: boundedInteger(
        get(SEARCH_SETTING_KEYS.maxContextChars(level)),
        defaults.maxContextChars,
        1000,
        maxContextCharsCeiling(level)
      )
    };
  }
  return {
    provider,
    usesRetrieval: provider !== PROVIDERS.gemini,
    fallsBackToGemini: provider === PROVIDERS.searxngThenGemini,
    searxngUrl: normalizeBaseUrl(settings[SEARCH_SETTING_KEYS.searxngUrl] ?? DEFAULTS.searxngUrl),
    searxngTimeoutMs: boundedInteger(get(SEARCH_SETTING_KEYS.searxngTimeoutMs), DEFAULTS.searxngTimeoutMs, 1000, 30_000),
    searxngRetries: boundedInteger(get(SEARCH_SETTING_KEYS.searxngRetries), DEFAULTS.searxngRetries, 0, 5),
    regionHint: cleanString(get(SEARCH_SETTING_KEYS.regionHint), '').slice(0, 24),
    blockedDomains: parseDomainList(get(SEARCH_SETTING_KEYS.blockedDomains)),
    cacheTtlSeconds: boundedInteger(get(SEARCH_SETTING_KEYS.cacheTtlSeconds), DEFAULTS.cacheTtlSeconds, 0, 3600),
    plannerModel: cleanString(get(SEARCH_SETTING_KEYS.plannerModel), DEFAULTS.plannerModel),
    plannerTimeoutMs: boundedInteger(get(SEARCH_SETTING_KEYS.plannerTimeoutMs), DEFAULTS.plannerTimeoutMs, 500, 30_000),
    fetchTimeoutMs: boundedInteger(get(SEARCH_SETTING_KEYS.fetchTimeoutMs), DEFAULTS.fetchTimeoutMs, 1000, 30_000),
    fetchMaxBytes: boundedInteger(get(SEARCH_SETTING_KEYS.fetchMaxBytes), DEFAULTS.fetchMaxBytes, 100_000, 5_000_000),
    levels
  };
}

// Definitions merged into the admin settings by settings/defaults.js.
function buildSearchSettingDefinitions(levelLabels) {
  const definitions = {
    [SEARCH_SETTING_KEYS.provider]: {
      label: 'ارائه‌دهندهٔ جستجوی وب چت (searxng_then_gemini: SearXNG سپس Gemini، searxng: فقط SearXNG، gemini_grounding: فقط Gemini Search)',
      type: 'string',
      category: 'ai',
      defaultValue: DEFAULTS.provider,
      allowedValues: [...PROVIDER_VALUES],
      adminEditable: true
    },
    [SEARCH_SETTING_KEYS.searxngUrl]: {
      label: 'آدرس داخلی SearXNG',
      type: 'string',
      category: 'ai',
      defaultValue: DEFAULTS.searxngUrl,
      adminEditable: true
    },
    [SEARCH_SETTING_KEYS.searxngTimeoutMs]: {
      label: 'Timeout هر درخواست SearXNG (ms)',
      type: 'number', category: 'ai', defaultValue: DEFAULTS.searxngTimeoutMs, min: 1000, max: 30_000, adminEditable: true
    },
    [SEARCH_SETTING_KEYS.searxngRetries]: {
      label: 'تعداد تلاش مجدد SearXNG پیش از رفتن به Gemini',
      type: 'number', category: 'ai', defaultValue: DEFAULTS.searxngRetries, min: 0, max: 5, adminEditable: true
    },
    [SEARCH_SETTING_KEYS.regionHint]: {
      label: 'کلمهٔ منطقه برای جستجوی قیمت و اخبار (خالی = بدون افزودن)',
      type: 'string', category: 'ai', defaultValue: DEFAULTS.regionHint, nullable: true, adminEditable: true
    },
    [SEARCH_SETTING_KEYS.blockedDomains]: {
      label: 'دامنه‌های مسدود در جستجو (با ویرگول یا خط جدید)',
      type: 'string', category: 'ai', defaultValue: DEFAULTS.blockedDomains, nullable: true, adminEditable: true
    },
    [SEARCH_SETTING_KEYS.cacheTtlSeconds]: {
      label: 'مدت کش نتایج جستجو (ثانیه، ۰ = بدون کش)',
      type: 'number', category: 'ai', defaultValue: DEFAULTS.cacheTtlSeconds, min: 0, max: 3600, adminEditable: true
    },
    [SEARCH_SETTING_KEYS.plannerModel]: {
      label: 'مدل بازنویسی و بررسی ایمنی پرس‌وجوی جستجو',
      type: 'string', category: 'ai', defaultValue: DEFAULTS.plannerModel, adminEditable: true
    },
    [SEARCH_SETTING_KEYS.plannerTimeoutMs]: {
      label: 'Timeout مدل بازنویسی پرس‌وجو (ms)',
      type: 'number', category: 'ai', defaultValue: DEFAULTS.plannerTimeoutMs, min: 500, max: 30_000, adminEditable: true
    },
    [SEARCH_SETTING_KEYS.fetchTimeoutMs]: {
      label: 'Timeout خواندن هر صفحهٔ نتیجه (ms)',
      type: 'number', category: 'ai', defaultValue: DEFAULTS.fetchTimeoutMs, min: 1000, max: 30_000, adminEditable: true
    },
    [SEARCH_SETTING_KEYS.fetchMaxBytes]: {
      label: 'حداکثر حجم هر صفحهٔ نتیجه (بایت)',
      type: 'number', category: 'ai', defaultValue: DEFAULTS.fetchMaxBytes, min: 100_000, max: 5_000_000, adminEditable: true
    }
  };
  for (const level of WEB_SEARCH_LEVELS) {
    const label = levelLabels[level];
    definitions[SEARCH_SETTING_KEYS.maxQueries(level)] = {
      label: `تعداد پرس‌وجوی جستجوی ${label}`,
      type: 'number', category: 'ai', defaultValue: LEVEL_DEFAULTS[level].maxQueries, min: 1, max: 4, adminEditable: true
    };
    definitions[SEARCH_SETTING_KEYS.maxPages(level)] = {
      label: `تعداد صفحهٔ خوانده‌شده در جستجوی ${label} (۰ = فقط خلاصهٔ نتایج)`,
      type: 'number', category: 'ai', defaultValue: LEVEL_DEFAULTS[level].maxPages, min: 0, max: 8, adminEditable: true
    };
    definitions[SEARCH_SETTING_KEYS.maxContextChars(level)] = {
      label: `سقف کاراکتر متن منابع در جستجوی ${label}`,
      type: 'number',
      category: 'ai',
      defaultValue: LEVEL_DEFAULTS[level].maxContextChars,
      min: 1000,
      max: maxContextCharsCeiling(level),
      adminEditable: true
    };
  }
  return definitions;
}

module.exports = {
  CHARS_PER_TOKEN,
  DEFAULTS,
  LEVEL_DEFAULTS,
  PLANNER_TOKEN_ALLOWANCE,
  PROVIDERS,
  PROVIDER_LABELS,
  PROVIDER_VALUES,
  SEARCH_SETTING_KEYS,
  buildSearchSettingDefinitions,
  maxContextCharsCeiling,
  normalizeBaseUrl,
  parseDomainList,
  resolveSearchSettings
};
