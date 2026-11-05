'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { assertPublicHttpUrl, isBlockedAddress, safeGet } = require('./ssrf-guard');

// A scripted transport: no sockets, but it still runs the guard's own `lookup`,
// exactly as a real connection would, before it answers.
function transport(routes) {
  const seen = [];
  const requestImpl = (url, options, onResponse) => {
    seen.push(String(url));
    const request = new EventEmitter();
    request.destroy = () => {};
    request.end = () => {
      options.lookup(url.hostname, { all: true }, (error) => {
        if (error) return request.emit('error', error);
        const route = routes[String(url)];
        if (!route) return request.emit('error', new Error(`no route for ${url}`));
        const response = new EventEmitter();
        response.statusCode = route.status ?? 200;
        response.headers = route.headers ?? { 'content-type': 'text/html; charset=utf-8' };
        response.resume = () => {};
        response.destroy = () => response.emit('close');
        onResponse(response);
        queueMicrotask(() => {
          for (const chunk of route.chunks ?? []) response.emit('data', Buffer.from(chunk));
          response.emit('end');
        });
      });
    };
    return request;
  };
  return { requestImpl, seen };
}

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

test('private, loopback, link-local and metadata addresses are blocked, public ones are not', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'not-an-ip']) {
    assert.equal(isBlockedAddress(address), true, address);
  }
  for (const address of ['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111']) {
    assert.equal(isBlockedAddress(address), false, address);
  }
});

test('only plain public http(s) URLs pass', () => {
  for (const bad of [
    'file:///etc/passwd', 'ftp://example.com/', 'javascript:alert(1)', 'http://localhost/', 'http://127.0.0.1/', 'http://[::1]/',
    'http://2130706433/', 'http://0x7f.0.0.1/', 'http://user:pass@example.com/', 'https://example.com:8443/', 'http://intranet/',
    'http://printer.local/', 'http://metadata.internal/', 'http://169.254.169.254/latest/meta-data/', 'not a url'
  ]) {
    assert.throws(() => assertPublicHttpUrl(bad), (error) => String(error.code).startsWith('SSRF_'), bad);
  }
  assert.equal(assertPublicHttpUrl('https://fa.wikipedia.org/wiki/x').hostname, 'fa.wikipedia.org');
  assert.equal(assertPublicHttpUrl('http://example.com:80/a').port, '');
});

test('a page is read once the host resolves to public addresses only', async () => {
  const { requestImpl } = transport({ 'https://example.com/a': { chunks: ['<html>سلام</html>'] } });
  const page = await safeGet('https://example.com/a', { lookup: publicLookup, requestImpl });
  assert.equal(page.status, 200);
  assert.equal(page.body, '<html>سلام</html>');
});

test('a host that resolves to a private address is refused at connect time (DNS rebinding)', async () => {
  const { requestImpl } = transport({ 'https://evil.example/': { chunks: ['x'] } });
  const lookup = async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }];
  await assert.rejects(safeGet('https://evil.example/', { lookup, requestImpl }), { code: 'SSRF_BLOCKED_ADDRESS' });
});

test('every redirect is checked again and the chain is short', async () => {
  const toInternal = transport({
    'https://example.com/a': { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } }
  });
  await assert.rejects(safeGet('https://example.com/a', { lookup: publicLookup, requestImpl: toInternal.requestImpl }), { code: 'SSRF_BLOCKED_ADDRESS' });
  assert.deepEqual(toInternal.seen, ['https://example.com/a']);

  const loop = transport({
    'https://example.com/a': { status: 301, headers: { location: '/b' } },
    'https://example.com/b': { status: 301, headers: { location: '/a' } }
  });
  await assert.rejects(safeGet('https://example.com/a', { lookup: publicLookup, requestImpl: loop.requestImpl }), { code: 'FETCH_TOO_MANY_REDIRECTS' });

  const ok = transport({
    'https://example.com/a': { status: 301, headers: { location: '/b' } },
    'https://example.com/b': { chunks: ['final'] }
  });
  const page = await safeGet('https://example.com/a', { lookup: publicLookup, requestImpl: ok.requestImpl });
  assert.equal(page.url, 'https://example.com/b');
  assert.equal(page.body, 'final');
});

test('only text pages within the size limit are read', async () => {
  const pdf = transport({ 'https://example.com/f': { headers: { 'content-type': 'application/pdf' } } });
  await assert.rejects(safeGet('https://example.com/f', { lookup: publicLookup, requestImpl: pdf.requestImpl }), { code: 'FETCH_BAD_CONTENT_TYPE' });

  const declared = transport({ 'https://example.com/f': { headers: { 'content-type': 'text/html', 'content-length': '9999999' } } });
  await assert.rejects(safeGet('https://example.com/f', { lookup: publicLookup, requestImpl: declared.requestImpl, maxBytes: 1000 }), { code: 'FETCH_TOO_LARGE' });

  const streamed = transport({ 'https://example.com/f': { chunks: ['a'.repeat(600), 'b'.repeat(600)] } });
  await assert.rejects(safeGet('https://example.com/f', { lookup: publicLookup, requestImpl: streamed.requestImpl, maxBytes: 1000 }), { code: 'FETCH_TOO_LARGE' });

  const missing = transport({ 'https://example.com/f': { status: 404 } });
  await assert.rejects(safeGet('https://example.com/f', { lookup: publicLookup, requestImpl: missing.requestImpl }), { code: 'FETCH_BAD_STATUS' });
});

test('a page in a Persian legacy encoding is decoded from its declared charset', async () => {
  const bytes = Buffer.from([0xC7, 0xCF]); // windows-1256: ا د
  const { requestImpl } = transport({ 'https://example.com/a': { headers: { 'content-type': 'text/html; charset=windows-1256' }, chunks: [bytes] } });
  const page = await safeGet('https://example.com/a', { lookup: publicLookup, requestImpl });
  assert.equal(page.body, 'اد');
});
