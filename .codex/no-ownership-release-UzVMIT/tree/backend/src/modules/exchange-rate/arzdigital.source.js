'use strict';

// Reads the free-market USD rate from arzdigital's public dollar page.
//
// The page carries the rate twice, independently of its visual layout:
//   1. schema.org JSON-LD `ExchangeRateSpecification` with an explicit
//      currency (`"price": 2712000, "priceCurrency": "IRR"`), and
//   2. the converter input `#tomans-input` with `data-value="271200"` (toman).
// Both are read and must agree, so a layout change or a unit mix-up (rial vs
// toman is a factor of ten) fails closed instead of producing a wrong price.

const ARZDIGITAL_USD_URL = 'https://arzdigital.com/currencies/united-states-dollar/';
const SOURCE_KEY = 'arzdigital';
// The two readings normally match exactly; allow a small gap for a page that
// updates one element slightly before the other.
const MAX_SOURCE_DISAGREEMENT = 0.01;
const MAX_HTML_BYTES = 3 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;

class RateSourceError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'RateSourceError';
    this.code = code;
    this.details = details;
  }
}

const toPositiveNumber = (value) => {
  const number = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[,\s]/g, ''));
  return Number.isFinite(number) && number > 0 ? number : null;
};

const JSON_LD_PATTERN = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

function* walk(node) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) yield* walk(item);
    return;
  }
  yield node;
  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') yield* walk(value);
  }
}

const hasType = (node, type) => {
  const value = node['@type'];
  return Array.isArray(value) ? value.includes(type) : value === type;
};

// Returns the toman rate from the JSON-LD block, or null when absent.
function readJsonLdRate(html) {
  for (const match of String(html).matchAll(JSON_LD_PATTERN)) {
    let document;
    try {
      document = JSON.parse(match[1]);
    } catch (_error) {
      continue;
    }
    for (const node of walk(document)) {
      if (!hasType(node, 'ExchangeRateSpecification')) continue;
      if (String(node.currency || '').toUpperCase() !== 'USD') continue;
      const rate = node.currentExchangeRate;
      if (!rate || typeof rate !== 'object') continue;
      const referenceQuantity = toPositiveNumber(rate.referenceQuantity?.value ?? 1);
      const price = toPositiveNumber(rate.price);
      if (!price || !referenceQuantity) continue;
      const currency = String(rate.priceCurrency || '').toUpperCase();
      const perUsd = price / referenceQuantity;
      if (currency === 'IRR') return perUsd / 10;
      if (currency === 'IRT' || currency === 'TOMAN') return perUsd;
    }
  }
  return null;
}

// Returns the toman rate from the converter input, or null when absent.
function readConverterRate(html) {
  const input = String(html).match(/<input\b[^>]*\bid=["']tomans-input["'][^>]*>/i);
  if (!input) return null;
  const dataValue = input[0].match(/\bdata-value=["']([^"']+)["']/i);
  return dataValue ? toPositiveNumber(dataValue[1]) : null;
}

// Parses the page into { tomanPerUsd, readings }. Throws RateSourceError when
// the rate is missing, malformed or inconsistent.
function parseArzdigitalUsdPage(html) {
  if (typeof html !== 'string' || !html) {
    throw new RateSourceError('RATE_SOURCE_EMPTY', 'The rate page was empty.');
  }
  const jsonLd = readJsonLdRate(html);
  const converter = readConverterRate(html);
  const readings = { jsonLd, converter };
  if (jsonLd === null && converter === null) {
    throw new RateSourceError('RATE_SOURCE_LAYOUT_CHANGED', 'No USD rate was found on the page.', readings);
  }
  if (jsonLd === null || converter === null) {
    throw new RateSourceError('RATE_SOURCE_INCOMPLETE', 'Only one of the two USD readings was found.', readings);
  }
  const gap = Math.abs(jsonLd - converter) / Math.max(jsonLd, converter);
  if (gap > MAX_SOURCE_DISAGREEMENT) {
    throw new RateSourceError('RATE_SOURCE_INCONSISTENT', 'The two USD readings disagree.', readings);
  }
  // Rates are kept in whole toman; the JSON-LD value is authoritative.
  return { tomanPerUsd: Math.round(jsonLd), readings };
}

async function fetchArzdigitalUsdRate({ fetchImpl = globalThis.fetch, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new RateSourceError('RATE_SOURCE_UNAVAILABLE', 'No fetch implementation is available.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  let response;
  try {
    response = await fetchImpl(ARZDIGITAL_USD_URL, {
      headers: { Accept: 'text/html', 'User-Agent': 'DanoaRateBot/1.0 (+pricing; 1 request per 15 minutes)' },
      redirect: 'follow',
      signal: controller.signal
    });
  } catch (error) {
    throw new RateSourceError('RATE_SOURCE_UNREACHABLE', 'The rate page could not be reached.', {
      cause: error?.name === 'AbortError' ? 'timeout' : String(error?.cause?.code || error?.code || 'network')
    });
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    throw new RateSourceError('RATE_SOURCE_HTTP_ERROR', 'The rate page returned an error.', { status: response.status });
  }
  const html = await response.text();
  if (html.length > MAX_HTML_BYTES) {
    throw new RateSourceError('RATE_SOURCE_TOO_LARGE', 'The rate page was unexpectedly large.', { length: html.length });
  }
  return { source: SOURCE_KEY, ...parseArzdigitalUsdPage(html) };
}

module.exports = {
  ARZDIGITAL_USD_URL,
  RateSourceError,
  SOURCE_KEY,
  fetchArzdigitalUsdRate,
  parseArzdigitalUsdPage
};
