'use strict';
const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
const planSha256 = plan => hash(plan);
function verifyManifestApproval({ approval, publicKey, sha256, now = new Date() }) {
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  if (!approval?.payload || !approval.signature || !publicKey) fail('SIGNED_HUMAN_APPROVAL_REQUIRED');
  const p = approval.payload;
  // Exact payload bytes are JSON.stringify(payload), in the order in the approval
  // file. The trusted Ed25519 public key must be installed out of band by an operator.
  let valid = false;
  try {
    const key = publicKey?.type === 'public' ? publicKey : crypto.createPublicKey(publicKey);
    valid = key.asymmetricKeyType === 'ed25519' && crypto.verify(null, Buffer.from(JSON.stringify(p)), key, Buffer.from(approval.signature, 'base64'));
  } catch (_error) { /* fail closed */ }
  if (!valid || p.manifestSha256 !== sha256 || !/^[0-9a-f]{64}$/.test(p.planSha256 || '')) fail('INVALID_MANIFEST_APPROVAL');
  if (![p.approvedBy, p.changeTicket, p.maintenanceWindow].every(v => typeof v === 'string' && v.trim().length >= 3)) fail('APPROVAL_EVIDENCE_REQUIRED');
  const time = new Date(now).getTime(), approved = Date.parse(p.approvedAt), expires = Date.parse(p.expiresAt);
  if (!Number.isFinite(approved) || !Number.isFinite(expires) || approved > time || expires <= time || expires - approved > 24 * 60 * 60 * 1000) fail('APPROVAL_EXPIRED');
  return { ...p, runId: hash(approval) };
}
module.exports = { hash, planSha256, verifyManifestApproval };
