'use strict';
const { MANIFEST_AUDIT_DDL } = require('./ownership-manifest.schema');
const REQUIRED = ['pending', 'active', 'quarantined', 'deleted', 'owner_deleted'];
async function assertUploadedImageStatusSchema(db) {
  const [rows] = await db.query("SELECT COLUMN_TYPE AS column_type FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_images' AND COLUMN_NAME = 'status'");
  const type = String(rows[0]?.column_type || '');
  const values = [...type.matchAll(/'([^']+)'/g)].map(m => m[1]);
  if (!/^enum\(/i.test(type) || values.length !== REQUIRED.length || REQUIRED.some(v => !values.includes(v))) {
    throw Object.assign(new Error('OWNERSHIP_SCHEMA_UPGRADE_REQUIRED: review migration 063 before starting this release'), { code: 'OWNERSHIP_SCHEMA_UPGRADE_REQUIRED' });
  }
}
async function ensureOwnershipManifestSchema(db) { await db.query(MANIFEST_AUDIT_DDL); }
module.exports = { assertUploadedImageStatusSchema, ensureOwnershipManifestSchema };
