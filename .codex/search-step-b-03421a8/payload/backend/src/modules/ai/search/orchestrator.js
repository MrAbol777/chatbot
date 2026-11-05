'use strict';

// One web search for one chat message: plan the queries, ask SearXNG, read the
// best pages, and hand back the text block and the sources to show. It never
// calls the chat model and never throws for "no answer": every outcome is a
// status the caller can act on (answer with sources, answer without, fall back
// to another provider).

const { buildContextBlock } = require('./context-block');
const { extractMainText } = require('./extract');
const { resolveSearchSettings } = require('./search-settings');
const { safeGet } = require('./ssrf-guard');

const SNIPPET_ONLY_EXTRAS = 2;
const LOW_LEVEL_SNIPPET_ITEMS = 5;
const MAX_CACHE_ENTRIES = 300;

function createTtlCache({ now = Date.now, maxEntries = MAX_CACHE_ENTRIES } = {}) {
  const store = new Map();
  return {
    get(key) {
      const hit = store.get(key);
      if (!hit) return undefined;
      if (hit.expiresAt <= now()) {
        store.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key, value, ttlMs) {
      if (!(ttlMs > 0)) return;
      if (store.size >= maxEntries) store.delete(store.keys().next().value);
      store.set(key, { value, expiresAt: now() + ttlMs });
    },
    get size() { return store.size; }
  };
}

// Takes one result from each query in turn, so a second query adds new
// angles instead of repeating the first one's top hits.
function interleave(lists) {
  const merged = [];
  const seen = new Set();
  for (let index = 0; lists.some((list) => index < list.length); index += 1) {
    for (const list of lists) {
      const item = list[index];
      if (!item || seen.has(item.url)) continue;
      seen.add(item.url);
      merged.push(item);
    }
  }
  return merged;
}

function createWebSearchService({
  settingsRepository,
  searxng,
  planner,
  fetchPage = safeGet,
  extract = extractMainText,
  cache = createTtlCache(),
  logger = console
} = {}) {
  const readSettings = async () => resolveSearchSettings(
    settingsRepository && typeof settingsRepository.getAll === 'function'
      ? await settingsRepository.getAll().catch(() => ({}))
      : {}
  );

  async function searchOne(query, settings, signal) {
    const key = `s:${settings.searxngUrl}:${query}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const { results } = await searxng.search({
      baseUrl: settings.searxngUrl,
      query,
      language: 'fa-IR',
      safesearch: 2,
      timeoutMs: settings.searxngTimeoutMs,
      retries: settings.searxngRetries,
      blockedDomains: settings.blockedDomains,
      signal
    });
    cache.set(key, results, settings.cacheTtlSeconds * 1000);
    return results;
  }

  async function readPage(item, settings, maxChars) {
    const key = `p:${item.url}:${maxChars}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    let text = '';
    try {
      const page = await fetchPage(item.url, { timeoutMs: settings.fetchTimeoutMs, maxBytes: settings.fetchMaxBytes });
      text = extract(page.body, page.url, { maxChars }).text;
    } catch (error) {
      logger.warn?.('[web-search] page skipped', { host: item.host, code: error?.code, message: String(error?.message || '').slice(0, 120) });
    }
    cache.set(key, text, settings.cacheTtlSeconds * 1000);
    return text;
  }

  async function retrieve({ message, recentUserMessages = [], level = 'medium', signal, today = new Date() }) {
    const settings = await readSettings();
    const limits = settings.levels[level] || settings.levels.medium;
    if (!settings.searxngUrl) return { status: 'failed', error: 'SEARXNG_NOT_CONFIGURED', queries: [], sources: [], contextBlock: '' };

    const plan = await planner.plan({ message, recentUserMessages, today, settings, maxQueries: limits.maxQueries });
    if (plan.action === 'refuse') return { status: 'refused', reason: plan.reason, queries: [], sources: [], contextBlock: '' };
    if (plan.action === 'skip') return { status: 'skipped', reason: plan.reason, queries: [], sources: [], contextBlock: '' };

    const settled = await Promise.allSettled(plan.queries.map((query) => searchOne(query, settings, signal)));
    const lists = settled.filter((entry) => entry.status === 'fulfilled').map((entry) => entry.value);
    if (lists.length === 0) {
      const reason = settled.find((entry) => entry.status === 'rejected')?.reason;
      return { status: 'failed', error: reason?.code || 'SEARXNG_UNREACHABLE', queries: plan.queries, sources: [], contextBlock: '' };
    }
    const merged = interleave(lists);
    if (merged.length === 0) return { status: 'none', queries: plan.queries, sources: [], contextBlock: '' };

    const pageCount = Math.min(limits.maxPages, merged.length);
    const snippetCount = pageCount > 0 ? Math.min(merged.length - pageCount, SNIPPET_ONLY_EXTRAS) : Math.min(merged.length, LOW_LEVEL_SNIPPET_ITEMS);
    const perPageChars = pageCount > 0 ? Math.max(600, Math.floor((limits.maxContextChars * 0.8) / pageCount)) : 0;
    const pageItems = merged.slice(0, pageCount);
    const texts = await Promise.all(pageItems.map((item) => readPage(item, settings, perPageChars)));
    const items = [
      ...pageItems.map((item, index) => ({ ...item, text: texts[index] })),
      ...merged.slice(pageCount, pageCount + snippetCount).map((item) => ({ ...item, text: '' }))
    ];
    const block = buildContextBlock(items, { maxChars: limits.maxContextChars });
    if (block.sources.length === 0) return { status: 'none', queries: plan.queries, sources: [], contextBlock: '' };

    logger.log?.('SEARCH', 'retrieval_ready', {
      level,
      queries: plan.queries.length,
      planner: plan.source,
      pagesRead: texts.filter(Boolean).length,
      sources: block.sources.length
    });
    return { status: 'results', queries: plan.queries, sources: block.sources, contextBlock: block.text };
  }

  return { retrieve };
}

module.exports = { createTtlCache, createWebSearchService, interleave };
