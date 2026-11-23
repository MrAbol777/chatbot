'use strict';

// Persistence for who owns an uploaded image and who may use it.
//
//   uploaded_images       one row per image: the authenticated uploader is the owner
//   image_access_grants   one row per (image, recipient): can_view / can_use_in_chat
//
// Nothing here decides anything; image-authorization.service.js does. Every
// statement takes the user from the caller (the authenticated principal), never
// from a request body.

const GRANT_COLUMNS = 'grant_id, image_id, grantee_user_id, can_view, can_use_in_chat, granted_by_user_id, granted_at, updated_at, revoked_at';

const toFlag = (value) => (value ? 1 : 0);

class ImageOwnershipRepository {
  constructor(db, { now = () => new Date() } = {}) {
    this.db = db;
    this.now = now;
  }

  // All the rows of one upload, or none: a single multi-row INSERT is atomic in InnoDB.
  async registerUploads({ ownerUserId, files }) {
    const owner = String(ownerUserId ?? '').trim();
    const list = Array.isArray(files) ? files : [];
    if (!owner || list.length === 0) throw Object.assign(new Error('INVALID_UPLOAD_REGISTRATION'), { code: 'INVALID_UPLOAD_REGISTRATION' });
    await this.db.init();
    const stamp = this.now();
    const placeholders = list.map(() => "(?, ?, ?, ?, ?, 'active', ?, ?)").join(', ');
    const params = list.flatMap((file) => [file.imageId, owner, file.storageKey, file.mimeType, Number(file.sizeBytes) || 0, stamp, stamp]);
    await this.db.query(
      `INSERT INTO uploaded_images (image_id, owner_user_id, storage_key, mime_type, size_bytes, status, created_at, updated_at)
       VALUES ${placeholders}`,
      params
    );
  }

  async getImage(imageId) {
    await this.db.init();
    const [rows] = await this.db.query(
      'SELECT image_id, owner_user_id, storage_key, mime_type, size_bytes, status FROM uploaded_images WHERE image_id = ? LIMIT 1',
      [String(imageId)]
    );
    return rows[0] || null;
  }

  // The images and, for ONE user, that user's grant on each: one query for any number of ids.
  async getImagesWithGrantFor(imageIds, userId) {
    const ids = [...new Set((Array.isArray(imageIds) ? imageIds : []).map(String))];
    if (ids.length === 0) return [];
    await this.db.init();
    const [rows] = await this.db.query(
      `SELECT i.image_id, i.owner_user_id, i.storage_key, i.mime_type, i.size_bytes, i.status,
              g.grant_id, g.can_view, g.can_use_in_chat, g.revoked_at
         FROM uploaded_images i
         LEFT JOIN image_access_grants g ON g.image_id = i.image_id AND g.grantee_user_id = ?
        WHERE i.image_id IN (?)`,
      [String(userId ?? ''), ids]
    );
    return rows;
  }

  async getGrant(imageId, granteeUserId) {
    await this.db.init();
    const [rows] = await this.db.query(
      `SELECT ${GRANT_COLUMNS} FROM image_access_grants WHERE image_id = ? AND grantee_user_id = ? LIMIT 1`,
      [String(imageId), String(granteeUserId)]
    );
    return rows[0] || null;
  }

  // Creates the grant, or re-activates a revoked one with the new permissions.
  async upsertGrant({ imageId, granteeUserId, grantedByUserId, canView, canUseInChat }) {
    await this.db.init();
    const stamp = this.now();
    await this.db.query(
      `INSERT INTO image_access_grants (image_id, grantee_user_id, can_view, can_use_in_chat, granted_by_user_id, granted_at, updated_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
       ON DUPLICATE KEY UPDATE
         granted_at = IF(revoked_at IS NULL, granted_at, VALUES(granted_at)),
         can_view = VALUES(can_view),
         can_use_in_chat = VALUES(can_use_in_chat),
         granted_by_user_id = VALUES(granted_by_user_id),
         revoked_at = NULL,
         updated_at = VALUES(updated_at)`,
      [String(imageId), String(granteeUserId), toFlag(canView), toFlag(canUseInChat), String(grantedByUserId), stamp, stamp]
    );
    return this.getGrant(imageId, granteeUserId);
  }

  // Changes the permissions of a grant that is still active; false when there is none.
  async updateGrant({ imageId, granteeUserId, canView, canUseInChat }) {
    await this.db.init();
    const [result] = await this.db.query(
      'UPDATE image_access_grants SET can_view = ?, can_use_in_chat = ?, updated_at = ? WHERE image_id = ? AND grantee_user_id = ? AND revoked_at IS NULL',
      [toFlag(canView), toFlag(canUseInChat), this.now(), String(imageId), String(granteeUserId)]
    );
    return Number(result?.affectedRows || 0) === 1;
  }

  // Soft revoke: the row stays (audit), and from this moment it grants nothing.
  async revokeGrant({ imageId, granteeUserId }) {
    await this.db.init();
    const stamp = this.now();
    const [result] = await this.db.query(
      'UPDATE image_access_grants SET revoked_at = ?, updated_at = ? WHERE image_id = ? AND grantee_user_id = ? AND revoked_at IS NULL',
      [stamp, stamp, String(imageId), String(granteeUserId)]
    );
    return Number(result?.affectedRows || 0) === 1;
  }

  async listGrantsForImage(imageId) {
    await this.db.init();
    const [rows] = await this.db.query(
      `SELECT ${GRANT_COLUMNS} FROM image_access_grants WHERE image_id = ? ORDER BY granted_at DESC`,
      [String(imageId)]
    );
    return rows;
  }

  // Every grant on the images this user owns (the owner's overview), newest first.
  async listGrantsByOwner(ownerUserId, { limit = 100, offset = 0 } = {}) {
    await this.db.init();
    const [rows] = await this.db.query(
      `SELECT g.grant_id, g.image_id, g.grantee_user_id, g.can_view, g.can_use_in_chat, g.granted_by_user_id, g.granted_at, g.updated_at, g.revoked_at
         FROM image_access_grants g
         JOIN uploaded_images i ON i.image_id = g.image_id
        WHERE i.owner_user_id = ? AND i.status = 'active'
        ORDER BY g.granted_at DESC, g.grant_id DESC
        LIMIT ? OFFSET ?`,
      [String(ownerUserId), Math.max(1, Math.min(200, Number(limit) || 100)), Math.max(0, Number(offset) || 0)]
    );
    return rows;
  }

  async setImageStatus(imageId, status) {
    await this.db.init();
    await this.db.query('UPDATE uploaded_images SET status = ?, updated_at = ? WHERE image_id = ?', [status, this.now(), String(imageId)]);
  }
}

module.exports = { ImageOwnershipRepository };
