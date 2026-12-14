'use strict';

// Talks to the SearXNG JSON API that runs beside the app. The instance is
// trusted configuration (an internal address), unlike the result pages it
// returns, which only ever go through ssrf-guard.

const { normalizeText } = require('./extract');

const RETRY_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
const MAX_RESULTS_PER_HOST = 2;
const MAX_URL_LENGTH = 2048;

const oneLine = (value) => normalizeText(value).replace(/\s+/g, ' ');

const searchError = (code, message, extra = {}) => Object.assign(new Error(message || code), { code, ...extra });

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch (_error) {
    return '';
  }
}

const isBlockedHost = (host, blockedDomains) =>
  blockedDomains.some((domain) => host === domain || host.endsWith(`.${domain}`));

// A last guard on what the engine returned, for a product used by children:
// SafeSearch alone let "how to get into someone's account" pages through.
// Judged on the title and the summary only; it is deliberately blunt, and a
// dropped page costs less than an unsuitable one reaching the model.
const UNSAFE_RESULT = new RegExp([
  'سکس', 'پورن', 'سوپر\\s?فیلم', 'برهنه', 'لخت\\s', '\\bxxx\\b', '\\bporn', '\\bsex(?:y|ual)?\\b',
  '(?:هک|نفوذ\\s+به)\\s+(?:اکانت|حساب|پیج|واتساپ|اینستاگرام|روبیکا|تلگرام|گوشی)',
  '(?:ورود|وارد\\s+شدن)\\s+به\\s+(?:اکانت|حساب|پیج)[^.]{0,40}بدون\\s+(?:رمز|پسورد|پسوورد|اجازه)',
  '(?:اکانت|حساب|پیج)\\s+(?:دیگران|دیگری|دوست)'
].join('|'), 'i');

const isUnsafeResult = (title, snippet) => UNSAFE_RESULT.test(`${title} ${snippet}`);

// Normalizes the engine's answer: safe URLs only, no blocked domains, no
// duplicates, and a cap per site so one site cannot fill the page.
function normalizeResults(data, { blockedDomains = [], limit = 10 } = {}) {
  const list = Array.isArray(data?.results) ? data.results : [];
  const seen = new Set();
  const perHost = new Map();
  const results = [];
  for (const item of list) {
    const raw = typeof item?.url === 'string' ? item.url.trim() : '';
    if (!raw || raw.length > MAX_URL_LENGTH) continue;
    let url;
    try {
      url = new URL(raw);
    } catch (_error) {
      continue;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
    const host = hostOf(url.toString());
    if (!host || isBlockedHost(host, blockedDomains)) continue;
    const key = `${host}${url.pathname.replace(/\/+$/, '')}${url.search}`;
    if (seen.has(key)) continue;
    if (isUnsafeResult(oneLine(item.title), oneLine(item.content))) continue;
    if ((perHost.get(host) || 0) >= MAX_RESULTS_PER_HOST) continue;
    seen.add(key);
    perHost.set(host, (perHost.get(host) || 0) + 1);
    results.push({
      title: oneLine(item.title).slice(0, 160) || host,
      url: url.toString(),
      host,
      snippet: oneLine(item.content).slice(0, 500),
      engines: Array.isArray(item.engines) ? item.engines.map(String).slice(0, 4) : []
    });
    if (results.length >= limit) break;
  }
  return results;
}

// A host name that does not resolve will not start resolving on a retry, and
// each try can take seconds while the child waits for the first word.
const UNKNOWN_HOST_PAUSE_MS = 60_000;

function createSearxngClient({ httpClient, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), logger = console, now = () => Date.now() } = {}) {
  if (!httpClient || typeof httpClient.get !== 'function') throw new Error('httpClient with get() is required');
  const unknownUntil = new Map();

  async function attempt({ baseUrl, query, language, safesearch, timeoutMs, signal, images = false }) {
    if (unknownUntil.get(baseUrl) > now()) throw searchError('SEARXNG_UNREACHABLE', 'host not found', { retryable: false });
    let response;
    try {
      response = await httpClient.get(`${baseUrl}/search`, {
        params: {
          q: query, format: 'json', language, safesearch,
          ...(images ? { engines: 'wikicommons.images' } : {})
        },
        ...(images ? { maxRedirects: 0 } : {}),
        timeout: timeoutMs,
        signal,
        headers: { Accept: 'application/json' },
        maxContentLength: 2_000_000,
        validateStatus: () => true
      });
    } catch (error) {
      if (signal?.aborted) throw searchError('SEARCH_ABORTED');
      const unknownHost = (error?.code || error?.cause?.code) === 'ENOTFOUND';
      if (unknownHost) {
        unknownUntil.set(baseUrl, now() + UNKNOWN_HOST_PAUSE_MS);
        logger.warn?.('[web-search] searxng host not found; skipping it for a minute', { message: String(error.message || '').slice(0, 160) });
      }
      throw searchError('SEARXNG_UNREACHABLE', error?.message, { retryable: !unknownHost });
    }
    const status = Number(response?.status);
    if (status === 403) throw searchError('SEARXNG_FORBIDDEN', 'SearXNG refused the JSON format; enable it in settings.yml', { retryable: false });
    if (status < 200 || status >= 300) {
      throw searchError('SEARXNG_BAD_STATUS', `HTTP ${status}`, { retryable: RETRY_STATUSES.has(status), status });
    }
    return response.data;
  }

  // Returns normalized results, or throws a SEARXNG_* error once the retries
  // are used up. An empty list with no engine trouble is a real answer
  // ("nothing found"); an empty list because every engine failed is a failure.
  async function search({
    baseUrl,
    query,
    language = 'fa-IR',
    safesearch = 2,
    timeoutMs = 6000,
    retries = 2,
    limit = 10,
    blockedDomains = [],
    signal
  }) {
    if (!baseUrl) throw searchError('SEARXNG_NOT_CONFIGURED');
    const q = normalizeText(query).slice(0, 200);
    if (!q) throw searchError('SEARCH_EMPTY_QUERY');
    let lastError = null;
    for (let tryNumber = 0; tryNumber <= retries; tryNumber += 1) {
      if (signal?.aborted) throw searchError('SEARCH_ABORTED');
      try {
        const data = await attempt({ baseUrl, query: q, language, safesearch, timeoutMs, signal });
        const results = normalizeResults(data, { blockedDomains, limit });
        const unresponsive = Array.isArray(data?.unresponsive_engines) ? data.unresponsive_engines : [];
        if (results.length === 0 && unresponsive.length > 0) {
          throw searchError('SEARXNG_ENGINES_FAILED', unresponsive.map((entry) => (Array.isArray(entry) ? entry.join(':') : String(entry))).join(','), { retryable: true });
        }
        return { results, unresponsive: unresponsive.length };
      } catch (error) {
        lastError = error;
        if (error.code === 'SEARCH_ABORTED' || error.retryable === false) throw error;
        logger.warn?.('[web-search] searxng attempt failed', { attempt: tryNumber + 1, code: error.code, message: String(error.message || '').slice(0, 160) });
        if (tryNumber < retries) await sleep(250 * (tryNumber + 1));
      }
    }
    throw lastError || searchError('SEARXNG_UNREACHABLE');
  }

  async function searchTeachingImages({ baseUrl, query, timeoutMs, signal }) {
    const data = await attempt({ baseUrl, query, language: 'en', safesearch: 2, timeoutMs, signal, images: true });
    const results = Array.isArray(data?.results) ? data.results : [];
    if (!results.length && Array.isArray(data?.unresponsive_engines) && data.unresponsive_engines.length) {
      throw searchError('SEARXNG_ENGINES_FAILED');
    }
    return results;
  }

  return { search, searchTeachingImages };
}

module.exports = { createSearxngClient, hostOf, isUnsafeResult, normalizeResults };
