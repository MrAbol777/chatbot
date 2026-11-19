'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assertUploadedImageStatusSchema } = require('./ownership-schema');
for (const values of ["'pending','active','quarantined','deleted','owner_deleted'", "'active','quarantined','deleted','owner_deleted','pending'"]) test('fresh and upgraded ENUM layouts are accepted: ' + values, async () => {
  await assertUploadedImageStatusSchema({ query: async () => [[{ column_type: 'enum(' + values + ')' }]] });
});
for (const type of ['', "enum('active','quarantined','deleted','owner_deleted')", "enum('pending','active','quarantined','deleted','owner_deleted','custom')"]) test('startup rejects missing, old or unknown ENUM: ' + type, async () => {
  await assert.rejects(assertUploadedImageStatusSchema({ query: async () => [[{ column_type: type }]] }), { code: 'OWNERSHIP_SCHEMA_UPGRADE_REQUIRED' });
});
