'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { redactText, redactFirstLine } = require('./redact');

test('redactText masks tokens, keys, emails, phones and long digit runs', () => {
  const input = [
    'Authorization: Bearer abc.def-123',
    'header Bearer xyz987token',
    'key sk-abcdef1234567890',
    'api_key=supersecret99',
    'mail user@example.com',
    'tel 09123456789 / +989123456789 / 00989123456789',
    'card 1234567890123456'
  ].join('\n');
  const out = redactText(input);
  for (const leak of ['abc.def', 'xyz987', 'sk-abcdef', 'supersecret99', 'user@example.com', '09123456789', '989123456789', '1234567890123456']) {
    assert.ok(!out.includes(leak), `leaked ${leak}`);
  }
  assert.match(out, /\[email\]/);
  assert.match(out, /\[phone\]/);
});

test('redactText keeps harmless text and short numbers, handles null and truncation', () => {
  assert.equal(redactText('Timeout after 30000 ms on /api/chat'), 'Timeout after 30000 ms on /api/chat');
  assert.equal(redactText(null), '');
  assert.equal(redactText('x'.repeat(5000), 2000).length, 2000);
});

test('redactFirstLine returns the first non-empty redacted line within limit', () => {
  assert.equal(redactFirstLine('\n  Boom for a@b.co\nstack...'), 'Boom for [email]');
  assert.equal(redactFirstLine('y'.repeat(500)).length, 200);
});
