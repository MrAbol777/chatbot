'use strict';
// Unit/regression-only preload. NODE_ENV is not isolation: block dotenv, real
// SQL connection creation and all external network I/O before app imports.
const Module = require('node:module');
const originalLoad = Module._load;
Module._load = function(request) {
  if (request === 'dotenv') return { config() { return {}; } };
  if (request === 'dotenv/config') return {};
  if (request === 'mysql2' || request === 'mysql2/promise') return new Proxy({}, {
    get(_target, key) { if (key === 'then') return undefined; return () => { throw new Error('REAL_DB_DISABLED_FOR_OFFLINE_TESTS'); }; }
  });
  return originalLoad.apply(this, arguments);
};
for (const key of Object.keys(process.env)) if (/DATABASE|API_KEY|JWT_SECRET|ACCESS_TOKEN|SMS|PAYMENT/i.test(key)) delete process.env[key];
process.env.NODE_ENV = 'test';
require('../modules/video-generation/tests/test-network-guard.js');
