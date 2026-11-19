'use strict';

// The one place that decides who may use an uploaded image.
//
//   authorizeImageAccess(imageId, authenticatedUserId, action)
//     action "view"         may the user retrieve the image?
//     action "use_in_chat"  may the user attach it to a conversation and send it for
//                           AI processing (the image may reach an external AI provider)?
//
// Allowed only when the image is registered and active AND the user is
//   - its owner (always both permissions), or
//   - a recipient whose grant is not revoked and carries the permission.
// Everything else is denied: unknown id, malformed id, unregistered (historical) image,
// quarantined, deleted or owner-deleted image, no grant, revoked grant, unknown action,
// no user. The UUID is never a credential.
//
// Callers answer a denial exactly like a missing image (IMAGE_NOT_FOUND, 404), so
// nobody can tell which ids exist.

const { validate: isUuid } = require('uuid');

const ACTIONS = Object.freeze({ view: 'view', useInChat: 'use_in_chat' });
const PERMISSION_COLUMN = Object.freeze({ view: 'can_view', use_in_chat: 'can_use_in_chat' });

const imageNotFound = () => Object.assign(new Error('IMAGE_NOT_FOUND'), { code: 'IMAGE_NOT_FOUND', statusCode: 404 });

// Pure: one row of "image + this user's grant" in, a decision out.
function evaluateImageAccess(row, userId, action) {
  const user = String(userId ?? '').trim();
  const column = PERMISSION_COLUMN[action];
  if (!row) return { allowed: false, reason: 'not_found' };
  if (!user) return { allowed: false, reason: 'no_user' };
  if (!column) return { allowed: false, reason: 'unknown_action' };
  if (row.status !== 'active') return { allowed: false, reason: row.status || 'inactive' };
  if (!row.owner_user_id) return { allowed: false, reason: 'unknown_owner' };
  if (String(row.owner_user_id) === user) return { allowed: true, reason: 'owner', role: 'owner' };
  if (row.grant_id === null || row.grant_id === undefined) return { allowed: false, reason: 'no_grant' };
  if (row.revoked_at) return { allowed: false, reason: 'revoked' };
  if (!Number(row[column])) return { allowed: false, reason: 'permission_missing' };
  return { allowed: true, reason: 'grant', role: 'grantee' };
}

function createImageAuthorizationService({ imageRepository }) {
  if (!imageRepository) throw new Error('imageRepository is required');

  // Every id at once (one query). All or nothing: if even one id is denied, nothing is allowed.
  const authorizeImages = async (imageIds, userId, action) => {
    const ids = [...new Set((Array.isArray(imageIds) ? imageIds : []).map((id) => String(id ?? '').trim()))];
    if (ids.length === 0) return { allowed: true, images: [], reasons: [] };
    if (ids.some((id) => !isUuid(id))) return { allowed: false, images: [], reasons: ['malformed_id'] };
    const rows = await imageRepository.getImagesWithGrantFor(ids, userId);
    // The query joins only THIS user's grant. Defense in depth: if a result ever carries another recipient's
    // grant (the join predicate lost, a replica returning extra rows), that grant is not this user's and
    // counts as "no grant"; one image may then appear in several rows and only the user's own is used.
    const user = String(userId ?? '').trim();
    const grouped = new Map();
    for (const row of rows) {
      const key = String(row.image_id).toLowerCase();
      grouped.set(key, [...(grouped.get(key) || []), row]);
    }
    const byId = new Map();
    for (const [key, list] of grouped) {
      const own = list.find((row) => row.grant_id !== null && row.grant_id !== undefined && String(row.grantee_user_id ?? '') === user);
      byId.set(key, own || { ...list[0], grant_id: null, can_view: null, can_use_in_chat: null, revoked_at: null });
    }
    const decisions = ids.map((id) => ({ id, row: byId.get(id.toLowerCase()) || null }))
      .map(({ id, row }) => ({ id, row, ...evaluateImageAccess(row, userId, action) }));
    const denied = decisions.filter((decision) => !decision.allowed);
    if (denied.length > 0) return { allowed: false, images: [], reasons: denied.map((decision) => decision.reason) };
    return { allowed: true, images: decisions.map((decision) => decision.row), reasons: decisions.map((decision) => decision.reason) };
  };

  const authorizeImageAccess = async (imageId, authenticatedUserId, action) => {
    const outcome = await authorizeImages([imageId], authenticatedUserId, action);
    return {
      allowed: outcome.allowed,
      image: outcome.allowed ? outcome.images[0] : null,
      reason: outcome.reasons[0] || 'not_found'
    };
  };

  // Throws IMAGE_NOT_FOUND unless every image is allowed; returns the registered rows.
  const requireImages = async (imageIds, userId, action) => {
    const outcome = await authorizeImages(imageIds, userId, action);
    if (!outcome.allowed) throw imageNotFound();
    return outcome.images;
  };

  return { authorizeImageAccess, authorizeImages, requireImages };
}

module.exports = { ACTIONS, createImageAuthorizationService, evaluateImageAccess, imageNotFound };
