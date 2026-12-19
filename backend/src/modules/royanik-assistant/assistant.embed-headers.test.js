'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const helmet = require('helmet');
const { createRoyanikEmbedHeaders, isBareOrigin } = require('./assistant.embed-headers');

async function headersFor(config, path) {
  const app = express();
  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
  app.use(createRoyanikEmbedHeaders(config, { warn() {} }));
  app.use((_req, res) => res.send('page'));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
    return response.headers;
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('only the assistant page may be framed, and only by the listed origins', async () => {
  const config = { enabled: true, embedAncestors: ['https://royanick.com', 'https://www.royanick.com'] };
  const embed = await headersFor(config, '/embed/royanik');
  assert.equal(embed.get('x-frame-options'), null);
  assert.equal(embed.get('content-security-policy'), "frame-ancestors 'self' https://royanick.com https://www.royanick.com");
  assert.equal(embed.get('referrer-policy'), 'no-referrer');
  assert.equal(embed.get('cache-control'), 'no-store');
  assert.equal(embed.get('cross-origin-resource-policy'), 'cross-origin');
  assert.equal((await headersFor(config, '/embed/royanik/')).get('x-frame-options'), null);

  // Everything else keeps helmet's default protection.
  for (const path of ['/', '/chat', '/embed/royanik-evil', '/embed']) {
    const headers = await headersFor(config, path);
    assert.equal(headers.get('x-frame-options'), 'SAMEORIGIN', path);
    assert.equal(headers.get('content-security-policy'), null, path);
    assert.equal(headers.get('cross-origin-resource-policy'), 'same-origin', path);
  }
});

test('nothing changes when disabled or when no ancestor is configured', async () => {
  assert.equal((await headersFor({ enabled: false, embedAncestors: ['https://royanick.com'] }, '/embed/royanik')).get('x-frame-options'), 'SAMEORIGIN');
  assert.equal((await headersFor({ enabled: true, embedAncestors: [] }, '/embed/royanik')).get('x-frame-options'), 'SAMEORIGIN');
});

test('invalid ancestors are ignored instead of widening the policy', async () => {
  const headers = await headersFor({ enabled: true, embedAncestors: ['*', 'http://royanick.com', 'https://royanick.com/path', "https://ok.test; script-src *"] }, '/embed/royanik');
  assert.equal(headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(isBareOrigin('https://royanick.com'), true);
  assert.equal(isBareOrigin('http://localhost:5173'), true);
  assert.equal(isBareOrigin('*'), false);
});
