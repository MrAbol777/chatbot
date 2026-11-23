'use strict';

// Sharing an uploaded image with specific, registered Danoa accounts.
//
// Mounted under /api/uploads (next to GET /images/:imageId), behind the same
// authentication. Every operation is the OWNER's: anybody else, a recipient
// included, gets the same 404 as for an image that does not exist. A recipient
// cannot grant, change or revoke anything, cannot transfer ownership, and cannot
// change or delete the image. There are no public links and no anonymous access.
//
//   POST   /images/:imageId/grants                    body { granteeUserId, canView?, canUseInChat? }
//   GET    /images/:imageId/grants                    the grants of one of my images
//   PATCH  /images/:imageId/grants/:granteeUserId     body { canView?, canUseInChat? }
//   DELETE /images/:imageId/grants/:granteeUserId     revoke
//   GET    /grants?limit=&offset=                     every grant on every image I own
//
// The recipient is a Danoa account id that must exist on the server; a phone number
// or any other client-supplied identity is not accepted. The contract is written down
// in docs/image-sharing-api.md.

const express = require('express');
const { validate: isUuid } = require('uuid');

const notFound = (res, error = 'IMAGE_NOT_FOUND') => res.status(404).json({ success: false, error });
const bad = (res, error) => res.status(400).json({ success: false, error });

const publicGrant = (row) => ({
  imageId: String(row.image_id),
  granteeUserId: String(row.grantee_user_id),
  canView: Boolean(Number(row.can_view)),
  canUseInChat: Boolean(Number(row.can_use_in_chat)),
  grantedAt: row.granted_at ? new Date(row.granted_at).toISOString() : null,
  updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null
});

const isFlag = (value) => typeof value === 'boolean';

function createImageSharingRouter({ requireAuthenticated, imageRepository, usersRepository, logger = console }) {
  if (typeof requireAuthenticated !== 'function') throw new Error('requireAuthenticated is required');
  if (!imageRepository || !usersRepository) throw new Error('imageRepository and usersRepository are required');
  const router = express.Router();

  // The image, only if it is active and belongs to the authenticated user.
  const ownImage = async (req, res) => {
    const imageId = String(req.params.imageId || '').trim();
    const userId = String(req.user?.id || '').trim();
    if (!userId || !isUuid(imageId)) { notFound(res); return null; }
    const image = await imageRepository.getImage(imageId);
    if (!image || image.status !== 'active' || String(image.owner_user_id) !== userId) { notFound(res); return null; }
    return { image, imageId, userId };
  };

  const resolveGrantee = async (granteeUserId, ownerId) => {
    const id = typeof granteeUserId === 'string' ? granteeUserId.trim() : '';
    if (!id || id.length > 191) return { error: 'INVALID_GRANTEE' };
    if (id === ownerId) return { error: 'CANNOT_SHARE_WITH_OWNER' };
    const user = await usersRepository.findUserById(id);
    if (!user || user.is_banned) return { error: 'GRANTEE_NOT_FOUND', status: 404 };
    return { id: String(user.user_id ?? id) };
  };

  router.post('/images/:imageId/grants', requireAuthenticated, async (req, res, next) => {
    try {
      const owned = await ownImage(req, res);
      if (!owned) return undefined;
      const { granteeUserId, canView = false, canUseInChat = false } = req.body || {};
      if (!isFlag(canView) || !isFlag(canUseInChat)) return bad(res, 'INVALID_PERMISSIONS');
      if (!canView && !canUseInChat) return bad(res, 'NO_PERMISSION_REQUESTED');
      const grantee = await resolveGrantee(granteeUserId, owned.userId);
      if (grantee.error) return grantee.status === 404 ? notFound(res, grantee.error) : bad(res, grantee.error);
      const grant = await imageRepository.upsertGrant({
        imageId: owned.imageId, granteeUserId: grantee.id, grantedByUserId: owned.userId, canView, canUseInChat
      });
      logger.log?.('[image-sharing] grant saved', { canView, canUseInChat });
      return res.status(201).json({ success: true, grant: publicGrant(grant) });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/images/:imageId/grants', requireAuthenticated, async (req, res, next) => {
    try {
      const owned = await ownImage(req, res);
      if (!owned) return undefined;
      const rows = await imageRepository.listGrantsForImage(owned.imageId);
      return res.json({ success: true, grants: rows.map(publicGrant) });
    } catch (error) {
      return next(error);
    }
  });

  router.patch('/images/:imageId/grants/:granteeUserId', requireAuthenticated, async (req, res, next) => {
    try {
      const owned = await ownImage(req, res);
      if (!owned) return undefined;
      const current = await imageRepository.getGrant(owned.imageId, String(req.params.granteeUserId || ''));
      if (!current || current.revoked_at) return notFound(res, 'GRANT_NOT_FOUND');
      const body = req.body || {};
      if ((body.canView !== undefined && !isFlag(body.canView)) || (body.canUseInChat !== undefined && !isFlag(body.canUseInChat))) return bad(res, 'INVALID_PERMISSIONS');
      if (body.canView === undefined && body.canUseInChat === undefined) return bad(res, 'NO_PERMISSION_REQUESTED');
      const canView = body.canView === undefined ? Boolean(Number(current.can_view)) : body.canView;
      const canUseInChat = body.canUseInChat === undefined ? Boolean(Number(current.can_use_in_chat)) : body.canUseInChat;
      // Taking everything away is a revoke, and is asked for as one.
      if (!canView && !canUseInChat) return bad(res, 'USE_REVOKE_TO_REMOVE_ALL_PERMISSIONS');
      const changed = await imageRepository.updateGrant({ imageId: owned.imageId, granteeUserId: current.grantee_user_id, canView, canUseInChat });
      if (!changed) return notFound(res, 'GRANT_NOT_FOUND');
      const grant = await imageRepository.getGrant(owned.imageId, current.grantee_user_id);
      return res.json({ success: true, grant: publicGrant(grant) });
    } catch (error) {
      return next(error);
    }
  });

  router.delete('/images/:imageId/grants/:granteeUserId', requireAuthenticated, async (req, res, next) => {
    try {
      const owned = await ownImage(req, res);
      if (!owned) return undefined;
      const revoked = await imageRepository.revokeGrant({ imageId: owned.imageId, granteeUserId: String(req.params.granteeUserId || '') });
      if (!revoked) return notFound(res, 'GRANT_NOT_FOUND');
      logger.log?.('[image-sharing] grant revoked');
      return res.json({ success: true, revoked: true });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/grants', requireAuthenticated, async (req, res, next) => {
    try {
      const userId = String(req.user?.id || '').trim();
      if (!userId) return res.status(401).json({ success: false, error: 'AUTHENTICATION_REQUIRED' });
      const rows = await imageRepository.listGrantsByOwner(userId, { limit: req.query.limit, offset: req.query.offset });
      return res.json({ success: true, grants: rows.map(publicGrant) });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = { createImageSharingRouter, publicGrant };
