'use strict';
// Evaluate BEFORE importing a driver, opening a socket or loading app code.
function validateDisposableTarget(env, argv) {
  if (!argv.includes('--execute')) throw new Error('EXECUTION_NOT_APPROVED: explicit --execute is required');
  const raw = env.OWNERSHIP_TEST_DATABASE_URL;
  if (!raw) throw new Error('OWNERSHIP_TEST_DATABASE_URL_REQUIRED');
  const url = new URL(raw);
  const name = url.pathname.slice(1);
  if (url.protocol !== 'mysql:' || url.search || url.hash || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || !/^danoa_ownership_test_[a-z0-9_]+$/.test(name) || env.OWNERSHIP_DISPOSABLE_DB_CONFIRM !== name) throw new Error('CONFIRMED_LOOPBACK_DISPOSABLE_DB_REQUIRED');
  return { raw, host: url.hostname, name };
}
module.exports = { validateDisposableTarget };
