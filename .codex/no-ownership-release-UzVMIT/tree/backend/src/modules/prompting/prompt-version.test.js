'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  computePromptVersion,
  createPromptVersionResolver,
  hashPromptText
} = require('./prompt-version');

test('a version has the form architecture:mode:12 hex characters', () => {
  assert.match(computePromptVersion({ mode: 'legacy', staticText: 'تو دانوا هستی.' }), /^arch1:legacy:[0-9a-f]{12}$/);
  assert.match(computePromptVersion({ mode: 'composed', staticText: 'x' }), /^arch1:composed:[0-9a-f]{12}$/);
});

test('the same text always gives the same version, and an edit changes it', () => {
  const a = computePromptVersion({ staticText: 'تو دانوا هستی.' });
  assert.equal(computePromptVersion({ staticText: 'تو دانوا هستی.' }), a);
  assert.notEqual(computePromptVersion({ staticText: 'تو دانوا هستی!' }), a);
  assert.notEqual(computePromptVersion({ mode: 'composed', staticText: 'تو دانوا هستی.' }), a);
});

test('line endings and edge whitespace do not make a new version', () => {
  assert.equal(hashPromptText('یک\r\nدو\r\n'), hashPromptText('یک\nدو'));
  assert.equal(hashPromptText('  یک\n'), hashPromptText('یک'));
});

test('an unknown mode is recorded as legacy', () => {
  assert.match(computePromptVersion({ mode: 'mystery', staticText: 'x' }), /^arch1:legacy:/);
});

test('the version is the hash of the text and contains none of it', () => {
  const secret = 'متن-محرمانه-کاربر-۱۲۳';
  const version = computePromptVersion({ staticText: secret });
  assert.equal(version.includes('محرمانه'), false);
  assert.equal(version.endsWith(hashPromptText(secret)), true);
});

test('the resolver follows the text when it changes (an admin edit)', () => {
  const resolve = createPromptVersionResolver();
  const first = resolve({ staticText: 'نسخه یک' });
  assert.equal(resolve({ staticText: 'نسخه یک' }), first);
  const second = resolve({ staticText: 'نسخه دو' });
  assert.notEqual(second, first);
  assert.equal(resolve({ staticText: 'نسخه یک' }), first);
  assert.equal(first, computePromptVersion({ staticText: 'نسخه یک' }));
});
