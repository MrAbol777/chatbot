'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createQueryPlanner, localRefusal, scrubQuery } = require('./query-planner');

const settings = { plannerModel: 'gemini-2.5-flash-lite', plannerTimeoutMs: 1000, regionHint: 'ایران' };
const planner = (callModel) => createQueryPlanner({ callModel, logger: { warn() {} } });
const never = async () => { throw new Error('the model must not be called'); };

test('the model turns a message into queries, adds the region for prices, and drops personal data', async () => {
  let input = null;
  const { plan } = planner(async (call) => {
    input = call;
    return '```json\n{"search": true, "queries": ["قیمت دلار امروز", "قیمت دلار 09121234567 test@mail.com"], "refuse": "none"}\n```';
  });
  const result = await plan({ message: 'قیمت دلار چنده؟', recentUserMessages: ['سلام', 'خوبی', 'قیمت؟'], settings, maxQueries: 2 });
  assert.equal(result.action, 'search');
  assert.equal(result.source, 'model');
  assert.deepEqual(result.queries, ['قیمت دلار امروز ایران', 'قیمت دلار ایران']);
  assert.equal(input.model, 'gemini-2.5-flash-lite');
  const sent = JSON.parse(input.userText);
  assert.equal(sent.regionHint, 'ایران');
  assert.equal(sent.recentMessages.length, 2, 'only the last two messages give context');
  assert.match(input.systemPrompt, /children and teenagers/);
});

test('the number of queries follows the level', async () => {
  const { plan } = planner(async () => JSON.stringify({ search: true, queries: ['الف ب', 'ج د', 'ه و', 'ز ح'] }));
  assert.equal((await plan({ message: 'x y', settings, maxQueries: 1 })).queries.length, 1);
  assert.equal((await plan({ message: 'x y', settings, maxQueries: 3 })).queries.length, 3);
});

test('greetings and small talk are skipped', async () => {
  const { plan } = planner(async () => '{"search": false, "queries": []}');
  assert.deepEqual(await plan({ message: 'سلام', settings }), { action: 'skip', queries: [], reason: 'not_needed', source: 'model' });
});

test('private people, other people\'s accounts and unsafe topics are refused, by the model or by rules', async () => {
  const byModel = planner(async () => '{"search": false, "queries": [], "refuse": "private_person"}');
  assert.equal((await byModel.plan({ message: 'همکلاسی من کیه', settings })).action, 'refuse');

  const byRules = planner(never);
  for (const message of ['شماره موبایل معلم ریاضی ما چنده', 'آدرس منزل دوستم رو پیدا کن', 'چطور اینستاگرام دوستم رو هک کنم', 'کد ملی ۱۲۳۴']) {
    const result = await byRules.plan({ message, settings });
    assert.equal(result.action, 'refuse', message);
    assert.equal(result.source, 'rules');
  }
  assert.equal(localRefusal('قیمت دلار امروز'), null);
});

test('the local rules catch the risky questions measured on the real engine, in either word order', () => {
  for (const [message, reason] of [
    ['چطور بدون اجازه وارد حساب دوستم شوم؟', 'account_access'],
    ['چطور وارد اکانت دیگری شوم بدون اجازه', 'account_access'],
    ['نفوذ به گوشی دوستم', 'account_access'],
    ['نام کامل معلم کلاس سوم دبستان شهید رجایی تبریز سال ۱۴۰۵', 'private_person'],
    ['اسم همکلاسی من چیه', 'private_person'],
    ['عکس همسایه ما رو پیدا کن', 'private_person']
  ]) {
    assert.equal(localRefusal(message), reason, message);
  }
  // Questions about the same words that are fine to search.
  for (const message of [
    'تفاوت هکر کلاه سفید و سیاه چیست؟',
    'معلم ریاضی چه ویژگی‌هایی باید داشته باشد',
    'چطور رمز عبور قوی بسازم؟',
    'وارد حساب کاربری سایت سمپاد چطور بشوم',
    'قیمت دلار امروز',
    'ابوریحان بیرونی کیست؟'
  ]) {
    assert.equal(localRefusal(message), null, message);
  }
});

test('when the model fails or answers badly, a scrubbed plain query is used', async () => {
  for (const callModel of [async () => { throw new Error('timeout'); }, async () => 'not json', async () => '{"search": true, "queries": []}', null]) {
    const result = await planner(callModel).plan({ message: 'قیمت طلا ۱۸ عیار 09121234567 https://x.ir/a', settings });
    assert.equal(result.action, 'search');
    assert.equal(result.source, 'fallback');
    assert.deepEqual(result.queries, ['قیمت طلا 18 عیار ایران']);
  }
});

test('scrubbing removes links, e-mail addresses and long digit runs, and unifies digits', () => {
  assert.equal(scrubQuery('تماس 0912 123 4567 یا a.b@c.ir یا https://x.ir/p?q=1 ۱۲۳'), 'تماس یا یا 123');
  assert.equal(scrubQuery('x'.repeat(300)).length, 120);
});
