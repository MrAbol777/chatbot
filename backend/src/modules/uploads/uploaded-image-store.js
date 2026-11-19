'use strict';

// Uploaded chat images: registration at upload time and authorized reading.
//
// Files live in one directory under a name the SERVER makes (<uuid><ext>); a client
// never names a path. A registry row (uploaded_images) makes the authenticated
// uploader the owner. No image is read, and none reaches an AI provider, before
// image-authorization.service.js has said yes for the authenticated user.

const path = require('node:path');
const { validate: isUuid } = require('uuid');
const { imageNotFound } = require('./image-authorization.service');

const uploadFailed = (code = 'UPLOAD_REGISTRATION_FAILED') => Object.assign(new Error(code), { code, statusCode: 500 });

function createUploadedImageStore({
  uploadsDir,
  imageRepository,
  authorization,
  fsApi,
  getUploadSettings,
  allowedExtensions,
  logger = console
}) {
  if (!uploadsDir || !imageRepository || !authorization || !fsApi) throw new Error('uploadsDir, imageRepository, authorization and fsApi are required');
  const root = path.resolve(uploadsDir);
  const extensions = new Set(allowedExtensions);

  // "<uuid>.<ext>" and nothing else: no separators, no traversal, only a known extension.
  const parseStorageKey = (storageKey, imageId) => {
    const key = String(storageKey || '');
    const ext = path.extname(key).toLowerCase();
    if (!extensions.has(ext) || key !== `${imageId}${path.extname(key)}` || path.basename(key) !== key) return null;
    const full = path.resolve(root, key);
    return path.dirname(full) === root ? full : null;
  };

  const removeQuietly = async (filePaths) => {
    for (const filePath of filePaths) {
      try {
        if (filePath && path.dirname(path.resolve(filePath)) === root) await fsApi.remove(filePath);
      } catch (_error) {
        // An orphan that cannot be removed is still unusable: it has no registry row.
      }
    }
  };

  // Called after the files were written. The uploader becomes the owner of every file, or the
  // whole upload is undone: a failure leaves no usable record and no usable file.
  const registerUploads = async ({ userId, files }) => {
    const owner = String(userId ?? '').trim();
    const list = Array.isArray(files) ? files : [];
    const filePaths = list.map((file) => file?.path).filter(Boolean);
    let stage = 'validate';
    let imageIds = [];
    try {
      if (!owner || list.length === 0) throw uploadFailed('INVALID_UPLOAD_REGISTRATION');
      const rows = [];
      for (const file of list) {
        const ext = path.extname(String(file.filename || '')).toLowerCase();
        const imageId = path.basename(String(file.filename || ''), path.extname(String(file.filename || '')));
        if (!isUuid(imageId) || !extensions.has(ext) || !parseStorageKey(file.filename, imageId)) throw uploadFailed('INVALID_UPLOAD_FILE');
        const full = path.join(root, file.filename);
        let stat = null;
        try { stat = await fsApi.stat(full); } catch (_error) { stat = null; }
        if (!stat || !stat.isFile() || stat.size <= 0) throw uploadFailed('UPLOAD_FILE_MISSING');
        rows.push({ imageId, storageKey: file.filename, mimeType: String(file.mimetype || ''), sizeBytes: stat.size });
      }
      imageIds = rows.map((row) => row.imageId);
      // Two steps, so a lost acknowledgment can never leave a usable image without its file:
      //   1. the rows are written 'pending' (unusable by anybody);
      //   2. only when the whole upload is in place are they made 'active'.
      stage = 'insert';
      await imageRepository.registerUploads({ ownerUserId: owner, files: rows });
      stage = 'activate';
      const activated = await imageRepository.activateUploads({ ownerUserId: owner, imageIds });
      if (activated !== rows.length) throw uploadFailed('UPLOAD_ACTIVATION_INCOMPLETE');
      return rows.map((row) => ({ imageId: row.imageId, mimeType: row.mimeType, size: row.sizeBytes }));
    } catch (error) {
      // Files are removed only when no record can still point at them as a USABLE image.
      //   validate / insert failed: the rows are absent or 'pending' (unusable): remove the files.
      //   activate failed (even with a lost acknowledgment the rows may be active): first make the rows
      //   unusable ('deleted'); remove the files only if that is confirmed. If it cannot be confirmed the
      //   files stay, so an image that may be active never loses its file; nothing destructive is guessed.
      let safeToRemove = true;
      if (stage === 'activate') {
        try {
          await imageRepository.markUploadsDeleted({ ownerUserId: owner, imageIds });
        } catch (_markError) {
          safeToRemove = false;
        }
      }
      if (safeToRemove) {
        await removeQuietly(filePaths);
        logger.warn?.('[uploads] registration failed; files removed', { code: error?.code || 'UNKNOWN', stage });
      } else {
        logger.warn?.('[uploads] registration failed; files kept (state could not be confirmed)', { code: error?.code || 'UNKNOWN', stage });
      }
      throw error;
    }
  };

  // For an upload that failed before registration (the files exist, nothing owns them).
  const discardUnregistered = (files) => removeQuietly((Array.isArray(files) ? files : []).map((file) => file?.path));

  const readImage = async (row) => {
    const filePath = parseStorageKey(row.storage_key, String(row.image_id));
    if (!filePath || !(await fsApi.pathExists(filePath))) return null;
    const settings = await getUploadSettings();
    const stat = await fsApi.stat(filePath);
    if (!stat.isFile() || stat.size > settings.maxSizeBytes) return null;
    const buffer = await fsApi.readFile(filePath);
    return { imageId: String(row.image_id), mimeType: row.mime_type, base64: buffer.toString('base64') };
  };

  // One image for one user and one action, or null (not found, not allowed, unreadable).
  const getImageForUser = async (imageId, userId, action) => {
    const decision = await authorization.authorizeImageAccess(imageId, userId, action);
    return decision.allowed ? readImage(decision.image) : null;
  };

  // Every id or an error: IMAGE_NOT_FOUND when even one is not allowed for this user.
  // Authorization comes first for all of them; only then is a file read.
  const getByIds = async (imageIds, { userId, action = 'use_in_chat' } = {}) => {
    const rows = await authorization.requireImages(imageIds, userId, action);
    const images = [];
    for (const row of rows) {
      const image = await readImage(row);
      if (!image) throw imageNotFound();
      images.push(image);
    }
    return images;
  };

  // The same check without reading anything (used before money is reserved).
  const assertAccess = async (imageIds, userId, action = 'use_in_chat') => {
    await authorization.requireImages(imageIds, userId, action);
  };

  return { registerUploads, discardUnregistered, getImageForUser, getByIds, assertAccess };
}

module.exports = { createUploadedImageStore };
