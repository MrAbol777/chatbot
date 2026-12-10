'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveSearchSettings } = require('./search-settings');
const {
  createTeachingImageFooterFilter, createTeachingImageSearch, splitTeachingImageFooter, supportsTeachingImages, withTeachingImages
} = require('./teaching-images');

const imageRow = (id, title = 'Aircraft roll axis', extra = {}) => ({
  title, url: `https://commons.wikimedia.org/wiki/File:${id}.svg`,
  thumbnail_src: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/${id}.svg/320px-${id}.svg.png`,
  ...extra
});
const footer = query => ['```danoa-image-query', query, '```'].join('\n');

test('only accepts a complete public-topic footer and removes model-authored image blocks', () => {
  const valid = 'تعریف محور طولی.\n' + footer('aircraft roll axis');
  assert.deepEqual(splitTeachingImageFooter(valid), { text: 'تعریف محور طولی.', query: 'aircraft roll axis' });
  assert.equal(splitTeachingImageFooter('answer\n' + footer('aircraft example.com')).query, '');
  assert.equal(splitTeachingImageFooter('answer\n' + footer('aircraft my school')).query, '');
  assert.equal(splitTeachingImageFooter('answer\n' + footer('private name')).query, '');
  assert.deepEqual(splitTeachingImageFooter('answer\n```danoa-images\n[{}]\n```'), { text: 'answer', query: '' });
  assert.equal(supportsTeachingImages('عکس مدرسه ما را کنار توضیح بگذار'), false);
  assert.equal(supportsTeachingImages('محور طولی را توضیح بده'), true);
});

test('the stream keeps normal content and never emits a footer split across chunks', () => {
  const filter = createTeachingImageFooterFilter();
  assert.equal(filter('جواب'), 'جواب');
  const chunks = [...('\n' + footer('aircraft roll axis'))].map(character => filter(character)).join('');
  assert.equal(chunks + filter('', true), '');

  const code = createTeachingImageFooterFilter();
  const ordinary = 'تعریف.\n```python\nx = 3\n```';
  assert.equal([...ordinary].map(character => code(character)).join('') + code('', true), ordinary);
});

test('a single cached query supplies at most two relevant Commons previews', async () => {
  const calls = [];
  const find = createTeachingImageSearch({ httpClient: { async get(url, options) {
    calls.push({url, options});
    return { status: 200, data: { results: [
      imageRow('other', 'Car wheel'),
      imageRow('untrusted', 'Aircraft roll axis', { thumbnail_src: 'https://upload.wikimedia.org.evil.test/image.png' }),
      imageRow('unsafe-source', 'Aircraft roll axis', { url: 'https://commons.wikimedia.org/wiki/Main_Page' }),
      imageRow('Roll-1'), imageRow('Roll-1'), imageRow('Roll-2'), imageRow('Roll-3')
    ] } };
  } } });
  const settings = resolveSearchSettings({ 'ai.web_search.searxng.url': 'http://searxng.test:8080' });
  const input = { query: 'aircraft roll axis', settings };
  const photos = await find(input);
  assert.equal(photos.length, 2);
  assert.ok(photos[0].source.endsWith('Roll-1.svg'));
  assert.ok(photos[1].source.endsWith('Roll-2.svg'));
  assert.deepEqual(await find(input), photos);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://searxng.test:8080/search');
  assert.deepEqual(calls[0].options.params, {
    q: input.query, format: 'json', language: 'en', safesearch: 2, engines: 'wikicommons.images'
  });
  assert.equal(calls[0].options.maxRedirects, 0);
  assert.equal(calls[0].options.timeout, 1000);
  const completed = withTeachingImages('توضیح', photos);
  assert.match(completed, /danoa-images/);
  assert.equal(splitTeachingImageFooter(completed).text, 'توضیح');
});

test('an unreachable internal search uses the same public Commons source directly', async () => {
  const requests = [];
  const row = imageRow('Roll', 'Flight dynamics', { url: 'https://commons.wikimedia.org/wiki/File%3ARoll.svg' });
  const find = createTeachingImageSearch({ httpClient: { async get(url, options) {
    requests.push({url, options});
    if (requests.length === 1) throw new Error('ENOTFOUND');
    return { data: { query: { pages: [{
      title: 'File:Flight dynamics.svg',
      imageinfo: [{
        descriptionurl: row.url, thumburl: row.thumbnail_src,
        extmetadata: { ImageDescription: { value: '<p>Axes of an aeroplane and its three rotations.</p>' } }
      }]
    }] } } };
  } } });
  const result = await find({ settings: resolveSearchSettings(), query: 'aircraft roll axis' });
  assert.equal(result.length, 1);
  assert.equal(result[0].source, row.url);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url, 'https://commons.wikimedia.org/w/api.php');
  assert.match(requests[1].options.params.gsrsearch, /aircraft roll axis$/);
  assert.equal(requests[1].options.maxRedirects, 0);
});

test('a blocked site, cancelled turn or search outage leaves the text untouched', async () => {
  let calls = 0;
  const find = createTeachingImageSearch({ httpClient: { async get() { calls += 1; throw new Error('offline'); } } });
  const settings = resolveSearchSettings();
  const query = 'aircraft roll axis';
  assert.deepEqual(await find({query, settings, signal: AbortSignal.abort()}), []);
  assert.deepEqual(await find({query, settings: {...settings, blockedDomains: ['wikimedia.org']}}), []);
  assert.equal(calls, 0);
  assert.equal(withTeachingImages('توضیح', await find({query, settings})), 'توضیح');
  assert.equal(calls, 2);
});
