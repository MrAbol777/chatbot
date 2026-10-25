'use strict';

const crypto = require('node:crypto');

// Only these types are too generic to group by type+route alone.
const MESSAGE_SENSITIVE_TYPES = new Set(['unknown', 'unhandled_exception']);

const normalizeMessage = (message) => String(message || '')
  .split('\n')[0]
  .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, '<id>')
  .replace(/\d+/g, '<n>')
  .trim()
  .toLowerCase()
  .slice(0, 160);

function createErrorFingerprint({ errorType, route, statusCode, message }) {
  const type = String(errorType || 'unknown');
  const parts = [type, String(route || ''), String(statusCode ?? '')];
  if (MESSAGE_SENSITIVE_TYPES.has(type)) parts.push(normalizeMessage(message));
  return crypto.createHash('sha1').update(parts.join('|')).digest('hex');
}

module.exports = { createErrorFingerprint, normalizeMessage };
