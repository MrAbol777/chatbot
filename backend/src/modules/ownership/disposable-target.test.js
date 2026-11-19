'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { validateDisposableTarget } = require('../../../scripts/ownership/disposable-target');
test('integration runner refuses implicit, non-loopback, unconfirmed and non-disposable targets before any DB import', () => {
  for (const [env, argv] of [[{}, []], [{ DATABASE_URL: 'mysql://synthetic@localhost/production' }, ['--execute']], [{ OWNERSHIP_TEST_DATABASE_URL: 'mysql://synthetic@external.invalid/danoa_ownership_test_x', OWNERSHIP_DISPOSABLE_DB_CONFIRM: 'danoa_ownership_test_x' }, ['--execute']], [{ OWNERSHIP_TEST_DATABASE_URL: 'mysql://synthetic@localhost/production', OWNERSHIP_DISPOSABLE_DB_CONFIRM: 'production' }, ['--execute']]]) assert.throws(() => validateDisposableTarget(env, argv));
  assert.equal(validateDisposableTarget({ OWNERSHIP_TEST_DATABASE_URL: 'mysql://synthetic@127.0.0.1/danoa_ownership_test_x', OWNERSHIP_DISPOSABLE_DB_CONFIRM: 'danoa_ownership_test_x' }, ['--execute']).name, 'danoa_ownership_test_x');
  for (const suffix of ['?host=external.invalid', '?socketPath=/unsafe', '#ignored']) assert.throws(() => validateDisposableTarget({ OWNERSHIP_TEST_DATABASE_URL: 'mysql://synthetic@127.0.0.1/danoa_ownership_test_x' + suffix, OWNERSHIP_DISPOSABLE_DB_CONFIRM: 'danoa_ownership_test_x' }, ['--execute']));
});
