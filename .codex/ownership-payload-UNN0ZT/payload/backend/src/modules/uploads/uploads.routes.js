const express = require('express');

/**
 * Serves a chat upload only to a user who is allowed to view it: the authenticated
 * owner, or a recipient whose "view" grant is active. An upload identifier is never
 * a credential. An image the user may not view, an unknown id and an unregistered
 * (historical) image all get the same 404, and nothing is read from storage before
 * the decision (see image-authorization.service.js).
 */
function createUploadsReadRouter({ requireAuthenticated, getImageForUser }) {
  if (typeof requireAuthenticated !== 'function') {
    throw new Error('requireAuthenticated is required');
  }
  if (typeof getImageForUser !== 'function') {
    throw new Error('getImageForUser is required');
  }

  const router = express.Router();
  router.get('/images/:imageId', requireAuthenticated, async (req, res, next) => {
    try {
      const image = await getImageForUser(String(req.params.imageId || ''), String(req.user?.id || ''), 'view');
      if (!image) {
        return res.status(404).json({ error: 'تصویر پیدا نشد.', code: 'UPLOAD_NOT_FOUND' });
      }

      res.setHeader('Content-Type', image.mimeType);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.send(Buffer.from(image.base64, 'base64'));
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = { createUploadsReadRouter };
