'use strict';

// Fetching a page a search engine returned is fetching a URL somebody else
// chose. This module is the only place such a URL is requested, and it makes
// sure the request can reach the public internet and nothing else:
//   - only http(s) on the default ports, no credentials in the URL;
//   - the host is resolved here and every address must be public; the socket
//     is then opened to that very address (no second DNS lookup to race);
//   - every redirect is checked again, and there are few of them;
//   - the body is capped in size and time, and only text types are read.

const dns = require('node:dns');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');

const ALLOWED_PORTS = new Set([80, 443]);
const MAX_REDIRECTS = 3;
const TEXT_TYPES = /^(?:text\/html|application\/xhtml\+xml|text\/plain)\b/i;
const USER_AGENT = 'Mozilla/5.0 (compatible; DanoaSearchBot/1.0)';

const blocked = new net.BlockList();
[
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
].forEach(([address, prefix]) => blocked.addSubnet(address, prefix, 'ipv4'));
// IPv4-mapped IPv6 (::ffff:a.b.c.d) is not listed here: BlockList maps every
// IPv4 address onto that range, so listing it would block the whole internet.
// Mapped addresses are unwrapped and judged as the IPv4 address they carry.
[
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001::', 32],
  ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]
].forEach(([address, prefix]) => blocked.addSubnet(address, prefix, 'ipv6'));

const guardError = (code, message) => Object.assign(new Error(message || code), { code });

function unwrapMappedIPv4(address) {
  let canonical;
  try {
    canonical = new URL(`http://[${address}]/`).hostname; // "[::ffff:7f00:1]"
  } catch (_error) {
    return null;
  }
  const match = /^\[::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]$/.exec(canonical);
  if (!match) return null;
  const high = parseInt(match[1], 16);
  const low = parseInt(match[2], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

function isBlockedAddress(address) {
  const family = net.isIP(address);
  if (!family) return true;
  if (family === 6) {
    const mapped = unwrapMappedIPv4(address);
    if (mapped) return blocked.check(mapped, 'ipv4');
    if (/^(?:0{0,4}:){0,5}:?ffff:/i.test(address)) return true; // mapped but unreadable: refuse
    return blocked.check(address, 'ipv6');
  }
  return blocked.check(address, 'ipv4');
}

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.corp', '.intranet'];

// Throws a guard error unless `value` is a public-looking http(s) URL.
// DNS is not consulted here; resolveAndCheck does that at connect time.
function assertPublicHttpUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch (_error) {
    throw guardError('SSRF_INVALID_URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw guardError('SSRF_BAD_PROTOCOL');
  if (url.username || url.password) throw guardError('SSRF_CREDENTIALS');
  const port = url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80);
  if (!ALLOWED_PORTS.has(port)) throw guardError('SSRF_BAD_PORT');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) throw guardError('SSRF_INVALID_URL');
  if (net.isIP(host)) {
    if (isBlockedAddress(host)) throw guardError('SSRF_BLOCKED_ADDRESS');
  } else if (host === 'localhost' || !host.includes('.') || BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw guardError('SSRF_BLOCKED_HOST');
  }
  return url;
}

// Resolves a host and refuses it unless every address is public.
async function resolveAndCheck(hostname, lookup = dns.promises.lookup) {
  const addresses = await lookup(hostname, { all: true, verbatim: true });
  const list = Array.isArray(addresses) ? addresses : [addresses];
  if (list.length === 0) throw guardError('SSRF_NO_ADDRESS');
  if (list.some((entry) => isBlockedAddress(entry.address))) throw guardError('SSRF_BLOCKED_ADDRESS');
  return list;
}

function pinnedLookup(lookup) {
  return (hostname, options, callback) => {
    const done = typeof options === 'function' ? options : callback;
    const wantsAll = typeof options === 'object' && options?.all;
    resolveAndCheck(hostname, lookup).then((list) => {
      if (wantsAll) done(null, list);
      else done(null, list[0].address, list[0].family);
    }, (error) => done(error));
  };
}

function detectCharset(contentType, head) {
  const header = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType || '');
  if (header) return header[1].toLowerCase();
  const meta = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head || '');
  return meta ? meta[1].toLowerCase() : 'utf-8';
}

function decodeBody(buffer, contentType) {
  const charset = detectCharset(contentType, buffer.subarray(0, 2048).toString('latin1'));
  try {
    return new TextDecoder(charset === 'utf8' ? 'utf-8' : charset, { fatal: false }).decode(buffer);
  } catch (_error) {
    return buffer.toString('utf8');
  }
}

function requestOnce(url, { timeoutMs, maxBytes, lookup, requestImpl }) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const issue = requestImpl || transport.request.bind(transport);
    let finished = false;
    const settle = (fn, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      fn(value);
    };
    const request = issue(url, {
      method: 'GET',
      lookup: pinnedLookup(lookup),
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8',
        'Accept-Language': 'fa-IR,fa;q=0.9,en;q=0.5',
        // No compression: nothing to inflate, so no decompression bomb.
        'Accept-Encoding': 'identity'
      }
    }, (response) => {
      const status = response.statusCode || 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        settle(resolve, { redirect: String(response.headers.location) });
        return;
      }
      const contentType = String(response.headers['content-type'] || '');
      if (status < 200 || status >= 300) {
        response.resume();
        settle(reject, guardError('FETCH_BAD_STATUS', `HTTP ${status}`));
        return;
      }
      if (!TEXT_TYPES.test(contentType)) {
        response.destroy();
        settle(reject, guardError('FETCH_BAD_CONTENT_TYPE'));
        return;
      }
      const declared = Number(response.headers['content-length']);
      if (Number.isFinite(declared) && declared > maxBytes) {
        response.destroy();
        settle(reject, guardError('FETCH_TOO_LARGE'));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) {
          response.destroy();
          settle(reject, guardError('FETCH_TOO_LARGE'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => settle(resolve, { status, contentType, body: decodeBody(Buffer.concat(chunks), contentType) }));
      response.on('error', (error) => settle(reject, error));
      response.on('aborted', () => settle(reject, guardError('FETCH_ABORTED')));
    });
    const deadline = setTimeout(() => {
      request.destroy?.();
      settle(reject, guardError('FETCH_TIMEOUT'));
    }, timeoutMs);
    deadline.unref?.();
    request.on('error', (error) => settle(reject, error));
    request.end();
  });
}

// Fetches a page of text safely. Resolves { url, status, contentType, body }.
async function safeGet(value, {
  timeoutMs = 5000,
  maxBytes = 1_000_000,
  maxRedirects = MAX_REDIRECTS,
  lookup = dns.promises.lookup,
  requestImpl = null
} = {}) {
  let current = assertPublicHttpUrl(value);
  const startedAt = Date.now();
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const remaining = timeoutMs - (Date.now() - startedAt);
    if (remaining <= 0) throw guardError('FETCH_TIMEOUT');
    const result = await requestOnce(current, { timeoutMs: remaining, maxBytes, lookup, requestImpl });
    if (!result.redirect) return { url: current.toString(), status: result.status, contentType: result.contentType, body: result.body };
    let next;
    try {
      next = new URL(result.redirect, current);
    } catch (_error) {
      throw guardError('SSRF_INVALID_URL');
    }
    current = assertPublicHttpUrl(next.toString());
  }
  throw guardError('FETCH_TOO_MANY_REDIRECTS');
}

module.exports = {
  assertPublicHttpUrl,
  isBlockedAddress,
  pinnedLookup,
  resolveAndCheck,
  safeGet
};
