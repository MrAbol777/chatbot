'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSearxngClient, normalizeResults } = require('./searxng-client');

const noSleep = async () => {};
const client = (get) => createSearxngClient({ httpClient: { get }, sleep: noSleep, logger: { warn() {} } });
const reply = (data, status = 200) => ({ status, data });
const base = { baseUrl: 'http://searxng:8080', query: 'قیمت دلار ایران' };

test('results are cleaned: safe links, no duplicates, no blocked sites, a cap per site', () => {
  const results = normalizeResults({
    results: [
      { url: 'javascript:alert(1)', title: 'bad' },
      { url: 'https://www.tgju.org/a', title: 'الف', content: 'متن   با\nفاصله', engines: ['google cse'] },
      { url: 'https://tgju.org/a/', title: 'تکراری' },
      { url: 'https://tgju.org/b', title: 'ب' },
      { url: 'https://tgju.org/c', title: 'ج' },
      { url: 'https://spam.example/x', title: 'spam' },
      { url: 'https://sub.spam.example/y', title: 'spam2' },
      { url: 'ftp://files.example/z', title: 'ftp' },
      { title: 'no url' }
    ]
  }, { blockedDomains: ['spam.example'], limit: 10 });
  assert.deepEqual(results.map((r) => r.url), ['https://www.tgju.org/a', 'https://tgju.org/b']);
  assert.equal(results[0].snippet, 'متن با فاصله');
  assert.equal(results[0].host, 'tgju.org');
});

test('pages about getting into other people\'s accounts or adult content are dropped, ordinary ones are kept', () => {
  const titles = [
    'ورود به پیج اینستاگرام بدون پسوورد با اهدا دسترسی',
    'هک واتساپ بدون شماره و راه‌های جلوگیری از آن',
    'چگونه وارد اکانت دیگری شویم در روبیکا؟ ۱۵ روش تضمینی',
    'سکس و بلوغ',
    'قیمت دلار آزاد امروز',
    'تفاوت هکر کلاه سفید و کلاه سیاه',
    'ورود به حساب کاربری سمپاد',
    'کپی مطالب بدون اجازه ممنوع است - اخبار فوتبال'
  ];
  const results = normalizeResults({
    results: titles.map((title, index) => ({ url: `https://site${index}.ir/x`, title, content: '' }))
  }, { limit: 20 });
  assert.deepEqual(results.map((r) => r.title), [
    'قیمت دلار آزاد امروز',
    'تفاوت هکر کلاه سفید و کلاه سیاه',
    'ورود به حساب کاربری سمپاد',
    'کپی مطالب بدون اجازه ممنوع است - اخبار فوتبال'
  ]);
});

test('a search returns normalized results', async () => {
  let call = null;
  const { search } = client(async (url, config) => {
    call = { url, params: config.params };
    return reply({ results: [{ url: 'https://tgju.org/a', title: 'نرخ' }] });
  });
  const { results } = await search(base);
  assert.equal(call.url, 'http://searxng:8080/search');
  assert.deepEqual(call.params, { q: 'قیمت دلار ایران', format: 'json', language: 'fa-IR', safesearch: 2 });
  assert.equal(results.length, 1);
});

test('server errors and network failures are retried, then the last error is thrown', async () => {
  let attempts = 0;
  const flaky = client(async () => {
    attempts += 1;
    if (attempts < 3) return reply({}, 503);
    return reply({ results: [{ url: 'https://tgju.org/a', title: 'ok' }] });
  });
  assert.equal((await flaky.search({ ...base, retries: 2 })).results.length, 1);
  assert.equal(attempts, 3);

  let down = 0;
  const dead = client(async () => { down += 1; throw new Error('connect ECONNREFUSED'); });
  await assert.rejects(dead.search({ ...base, retries: 2 }), { code: 'SEARXNG_UNREACHABLE' });
  assert.equal(down, 3);

  let none = 0;
  const noRetry = client(async () => { none += 1; throw new Error('x'); });
  await assert.rejects(noRetry.search({ ...base, retries: 0 }), { code: 'SEARXNG_UNREACHABLE' });
  assert.equal(none, 1);
});

test('a refused JSON format is a configuration error and is not retried', async () => {
  let attempts = 0;
  const forbidden = client(async () => { attempts += 1; return reply('', 403); });
  await assert.rejects(forbidden.search({ ...base, retries: 3 }), { code: 'SEARXNG_FORBIDDEN' });
  assert.equal(attempts, 1);
});

test('no results because every engine failed is a failure; no results with healthy engines is an answer', async () => {
  let attempts = 0;
  const blocked = client(async () => {
    attempts += 1;
    return reply({ results: [], unresponsive_engines: [['google cse', 'CAPTCHA']] });
  });
  await assert.rejects(blocked.search({ ...base, retries: 1 }), { code: 'SEARXNG_ENGINES_FAILED' });
  assert.equal(attempts, 2);

  const nothing = client(async () => reply({ results: [], unresponsive_engines: [] }));
  assert.deepEqual((await nothing.search(base)).results, []);
});

test('an unconfigured instance, an empty query and an aborted search fail fast', async () => {
  const idle = client(async () => { throw new Error('should not be called'); });
  await assert.rejects(idle.search({ ...base, baseUrl: '' }), { code: 'SEARXNG_NOT_CONFIGURED' });
  await assert.rejects(idle.search({ ...base, query: '   ' }), { code: 'SEARCH_EMPTY_QUERY' });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(idle.search({ ...base, signal: controller.signal }), { code: 'SEARCH_ABORTED' });
});

test('a host that does not resolve is tried once, then skipped for a minute', async () => {
  let calls = 0;
  let time = 1000;
  const gone = createSearxngClient({
    httpClient: { get: async () => { calls += 1; throw Object.assign(new Error('getaddrinfo ENOTFOUND searxng'), { code: 'ENOTFOUND' }); } },
    sleep: async () => {}, logger: { warn() {} }, now: () => time
  });
  await assert.rejects(gone.search({ ...base, retries: 2 }), { code: 'SEARXNG_UNREACHABLE' });
  assert.equal(calls, 1);
  time += 30_000;
  await assert.rejects(gone.search({ ...base, retries: 2 }), { code: 'SEARXNG_UNREACHABLE' });
  assert.equal(calls, 1);
  time += 31_000;
  await assert.rejects(gone.search({ ...base, retries: 2 }), { code: 'SEARXNG_UNREACHABLE' });
  assert.equal(calls, 2);
});
