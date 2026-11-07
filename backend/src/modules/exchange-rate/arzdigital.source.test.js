'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchArzdigitalUsdRate, parseArzdigitalUsdPage } = require('./arzdigital.source');

// A minimal page with the same two structures the live page carries.
const page = ({ irr = 2712000, currency = 'IRR', toman = '271200', jsonLd = true, converter = true } = {}) => `
<html><head>
${jsonLd ? `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
  {"@type":["WebPage","FAQPage"],"name":"دلار"},
  {"@type":"ExchangeRateSpecification","name":"دلار به ریال ایران","currency":"USD",
   "currentExchangeRate":{"@type":"UnitPriceSpecification","price":${irr},"priceCurrency":"${currency}",
   "referenceQuantity":{"@type":"QuantitativeValue","value":1,"unitText":"USD"}}}]}</script>` : ''}
<script type="application/ld+json">{ not json</script>
</head><body>
${converter ? `<input type="text" id="tomans-input" inputmode="decimal" class="arz-input" data-value="${toman}" value="271,200">` : ''}
</body></html>`;

test('reads the rial JSON-LD rate and the toman converter and returns toman', () => {
  assert.deepEqual(parseArzdigitalUsdPage(page()), {
    tomanPerUsd: 271200,
    readings: { jsonLd: 271200, converter: 271200 }
  });
});

test('a toman-denominated JSON-LD price is not divided by ten', () => {
  assert.equal(parseArzdigitalUsdPage(page({ irr: 271200, currency: 'IRT' })).tomanPerUsd, 271200);
});

test('fails closed when the layout changes or the readings disagree', () => {
  assert.throws(() => parseArzdigitalUsdPage(page({ jsonLd: false, converter: false })), { code: 'RATE_SOURCE_LAYOUT_CHANGED' });
  assert.throws(() => parseArzdigitalUsdPage(page({ converter: false })), { code: 'RATE_SOURCE_INCOMPLETE' });
  // A rial/toman mix-up is a factor of ten and must never pass.
  assert.throws(() => parseArzdigitalUsdPage(page({ toman: '2712000' })), { code: 'RATE_SOURCE_INCONSISTENT' });
  assert.throws(() => parseArzdigitalUsdPage(page({ currency: 'EUR' })), { code: 'RATE_SOURCE_INCOMPLETE' });
  assert.throws(() => parseArzdigitalUsdPage(''), { code: 'RATE_SOURCE_EMPTY' });
});

test('fetch reports network and HTTP failures without throwing raw errors', async () => {
  await assert.rejects(
    fetchArzdigitalUsdRate({ fetchImpl: async () => { throw Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } }); } }),
    { code: 'RATE_SOURCE_UNREACHABLE' }
  );
  await assert.rejects(
    fetchArzdigitalUsdRate({ fetchImpl: async () => new Response('busy', { status: 503 }) }),
    { code: 'RATE_SOURCE_HTTP_ERROR' }
  );
  const result = await fetchArzdigitalUsdRate({ fetchImpl: async () => new Response(page(), { status: 200 }) });
  assert.equal(result.source, 'arzdigital');
  assert.equal(result.tomanPerUsd, 271200);
});
