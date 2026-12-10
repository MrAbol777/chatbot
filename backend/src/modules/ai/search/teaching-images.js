'use strict';

const { isUnsafeImagePrompt } = require('../intent.service');
const { normalizeText } = require('./extract');
const { createTtlCache } = require('./orchestrator');
const { createSearxngClient, isUnsafeResult } = require('./searxng-client');

const MAX_IMAGES = 2;
const SEARCH_TIMEOUT_MS = 2500;
const INTERNAL_SEARCH_TIMEOUT_MS = 1000;
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const QUERY_FENCE = '```danoa-image-query';
const RESULTS_FENCE = '```danoa-images';
const RESERVED_LINES = [QUERY_FENCE, RESULTS_FENCE].map(fence => `\n${fence}`);
const PRIVATE_TOPIC = /(?:my|our) (?:photo|picture|school|house|address|friend|profile)|(?:عکس|تصویر|حساب|آدرس)\s+(?:خودم|من|خانواده|دوستم|مدرسه|محله)|(?:شماره|کد)\s+(?:تلفن|ملی)|https?:\/\/|@|[0-9۰-۹٠-٩]{5,}/iu;
const EDUCATIONAL_TOPIC = /\b(?:aircraft|airplane|flight|helicopter|planet|solar|eclipse|moon|orbit|galaxy|star|volcano|earthquake|tectonic|weather|cloud|water|river|ocean|erosion|glacier|mountain|animal|bird|fish|insect|butterfly|bee|plant|flower|seed|leaf|photosynthesis|fungus|cell|bacteria|microscope|molecule|atom|crystal|mineral|rock|fossil|dinosaur|robot|sensor|circuit|motor|lever|gear|pulley|engine|magnet|prism|light|spectrum|simple machine|triangle|circle|number line|venn|fraction|telescope)\b/i;
const GENERIC_WORDS = /^(?:diagram|illustration|image|photo|photograph|educational|simple|the|of|and)$/i;

// Use generic public lesson terms. User text and uploads never become a search query.
const TEACHING_IMAGE_INSTRUCTION = "\n\nFor a public lesson, when a real visual clearly helps, give the explanation then end with one `danoa-image-query` fenced block containing only 2–7 generic English keywords, e.g. aircraft longitudinal axis roll. Skip greetings, code, uploads, private people and places, sensitive topics, and answers with a sufficient diagram. Use public subject terms only. The server searches and adds any image cards.";

const markerIndex = (text) => {
  const lower = text.toLowerCase();
  const matches = RESERVED_LINES.map(marker => lower.indexOf(marker)).filter(index => index >= 0);
  return matches.length ? Math.min(...matches) : -1;
};

function splitTeachingImageFooter(value) {
  const wrapped = '\n' + String(value ?? '');
  const index = markerIndex(wrapped);
  if (index < 0) return { text: wrapped.slice(1), query: '' };
  const footer = wrapped.slice(index + 1);
  const match = /^```danoa-image-query[ \t]*\r?\n([^\r\n]+)\r?\n```[ \t]*$/i.exec(footer.trimEnd());
  const query = match?.[1].trim().replace(/ +/g, ' ').toLowerCase() || '';
  const usable = /^[a-z][a-z-]*(?: [a-z][a-z-]*){1,6}$/.test(query) && query.length <= 72
    && EDUCATIONAL_TOPIC.test(query) && !PRIVATE_TOPIC.test(query) && !isUnsafeImagePrompt(query);
  return { text: wrapped.slice(1, index).trimEnd(), query: usable ? query : '' };
}

// Release normal text immediately, retaining only a possible split marker at the tail.
function createTeachingImageFooterFilter() {
  let buffer = '\n';
  let first = true;
  let hidden = false;
  return (chunk, done = false) => {
    if (hidden) return '';
    buffer += chunk;
    const index = markerIndex(buffer);
    let cutoff = index < 0 ? buffer.length : index;
    if (index >= 0) {
      hidden = true;
    } else if (!done) {
      const start = buffer.lastIndexOf('\n');
      const tail = buffer.slice(start).toLowerCase();
      if (start >= 0 && RESERVED_LINES.some(marker => marker.startsWith(tail))) cutoff = start;
    }
    const emit = buffer.slice(0, cutoff);
    buffer = hidden ? '' : buffer.slice(cutoff);
    if (!first || !emit) return emit;
    first = false;
    return emit.slice(1);
  };
}

function supportsTeachingImages(message) {
  return typeof message === 'string' && !PRIVATE_TOPIC.test(message) && !isUnsafeImagePrompt(message);
}

function approvedUrl(value, hostname, path) {
  if (typeof value !== 'string' || value.length > 1024) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === hostname && !url.port
      && !url.username && !url.password && !url.search && !url.hash && path.test(url.pathname)
      ? url.href : '';
  } catch {
    return '';
  }
}

function searchTerms(value) {
  return (value.toLowerCase().match(/[a-z]+/g) || []).filter(term => !GENERIC_WORDS.test(term)).map(term => {
    if (term === 'axis' || term === 'axes') return 'axis';
    if (/^(?:aeroplane|airplane)s?$/.test(term)) return 'aircraft';
    return term.replace(/s$/, '');
  });
}

function normalizeTeachingImages(results, query) {
  const terms = [...new Set(searchTerms(query))];
  const images = [];
  const seen = new Set();
  for (const result of results) {
    const title = normalizeText(result?.title).slice(0, 150);
    const context = normalizeText(result?.content).slice(0, 400);
    if (!title || !terms.length || isUnsafeResult(title, context) || isUnsafeImagePrompt(`${title} ${context}`)) continue;
    const words = new Set(searchTerms(`${title} ${context}`));
    if (terms.filter(term => words.has(term)).length < Math.min(terms.length, 2)) continue;
    const source = approvedUrl(result.url, 'commons.wikimedia.org', /^\/wiki\/File(?::|%3a)[^/]+$/i);
    const preview = approvedUrl(result.thumbnail_src, 'upload.wikimedia.org', /^\/wikipedia\/commons\/(?:thumb\/)?[\w/%().,+!~=-]+\.(?:jpe?g|png|webp)$/i);
    if (!source || !preview || seen.has(source) || seen.has(preview)) continue;
    seen.add(source);
    seen.add(preview);
    images.push({ title, source, preview });
    if (images.length === MAX_IMAGES) break;
  }
  return images;
}

async function searchCommons(httpClient, query, signal) {
  const { data } = await httpClient.get(COMMONS_API, {
    params: {
      action: 'query', generator: 'search', gsrnamespace: 6, gsrlimit: 8,
      gsrsearch: `filetype:bitmap|drawing ${query}`,
      prop: 'imageinfo', iiprop: 'url|extmetadata', iiextmetadatafilter: 'ImageDescription', iiurlwidth: 320,
      format: 'json', formatversion: 2
    },
    headers: { Accept: 'application/json', 'User-Agent': 'DanoaImageSearchBot/1.0 (https://danoa.ir/)' },
    maxRedirects: 0,
    maxContentLength: 250_000,
    timeout: SEARCH_TIMEOUT_MS,
    signal
  });
  const pages = Array.isArray(data?.query?.pages) ? data.query.pages.slice(0, 8) : [];
  return pages.sort((left, right) => (left?.index ?? 9) - (right?.index ?? 9)).map(page => {
    const image = page?.imageinfo?.[0];
    const description = image?.extmetadata?.ImageDescription?.value;
    return {
      title: typeof page?.title === 'string' ? page.title.replace(/^File:/i, '').replace(/\.[^.]+$/, '') : '',
      content: typeof description === 'string' ? description.slice(0, 3000).replace(/<[^>]*>/g, ' ') : '',
      url: image?.descriptionurl,
      thumbnail_src: image?.thumburl
    };
  });
}

function createTeachingImageSearch({ httpClient, cache = createTtlCache({ maxEntries: 100 }) }) {
  if (typeof httpClient?.get !== 'function') return null;
  const { searchTeachingImages } = createSearxngClient({ httpClient });
  return async ({ query, settings, signal }) => {
    if (!query || !settings?.searxngUrl || signal?.aborted) return [];
    if (settings.blockedDomains.some(domain => domain === 'wikimedia.org' || domain === 'commons.wikimedia.org' || domain === 'upload.wikimedia.org')) return [];
    const key = `${settings.searxngUrl}:teaching:${query}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const deadline = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
    const totalSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const timeoutMs = Math.min(settings.searxngTimeoutMs, INTERNAL_SEARCH_TIMEOUT_MS);
    let results;
    try {
      results = await searchTeachingImages({
        baseUrl: settings.searxngUrl, query, timeoutMs,
        signal: AbortSignal.any([totalSignal, AbortSignal.timeout(timeoutMs)])
      });
    } catch {
      if (totalSignal.aborted) return [];
      try {
        results = await searchCommons(httpClient, query, totalSignal);
      } catch {
        return [];
      }
    }
    const images = normalizeTeachingImages(results, query);
    cache.set(key, images, settings.cacheTtlSeconds * 1000);
    return images;
  };
}

function withTeachingImages(text, images) {
  // JSON stringification escapes line breaks, so remote titles cannot close this fence.
  return images.length ? [text, '', RESULTS_FENCE, JSON.stringify(images), '```'].join('\n') : text;
}

module.exports = {
  TEACHING_IMAGE_INSTRUCTION,
  createTeachingImageFooterFilter,
  createTeachingImageSearch,
  splitTeachingImageFooter,
  supportsTeachingImages,
  withTeachingImages
};
