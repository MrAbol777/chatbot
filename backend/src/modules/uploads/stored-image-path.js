'use strict';

// Checks that an uploaded image's REGISTERED storage_key really names a regular file inside the uploads
// root. READ-ONLY (lstat/realpath only): nothing is created, changed or removed, and a symbolic link is
// never followed. Used by the historical audit; the serving path has its own checks.
//
// Result codes:
//   ok                    a regular, non-empty file at <root>/<storage_key>, and storage_key names this image
//   invalid_path          not a server-made "<uuid><allowed ext>" name: a separator, "..", an absolute path,
//                         a NUL byte, a wrong extension, a path that resolves outside the root, or a symlink
//   inconsistent_metadata the storage_key is well formed but names a different image id (or the file is empty)
//   missing_file          nothing is at that path (ENOENT/ENOTDIR)
//   not_regular_file      a directory, device, socket ...
//   inaccessible          the file system refused (EACCES/EPERM/EIO ...) or the root cannot be resolved
//
// The file system semantics of a real Linux server (symlink handling, permissions) are NOT proven by tests
// that run on Windows or with mocks; see docs/ownership-integration-testing.md.

const path = require('node:path');

const KEY = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(jpe?g|png|webp)$/i;

async function resolveRoot(uploadsDir, fsApi) {
  try {
    return path.resolve(typeof fsApi.realpath === 'function' ? await fsApi.realpath(uploadsDir) : uploadsDir);
  } catch (_error) {
    return null;
  }
}

async function inspectStoredImage({ root, storageKey, imageId, fsApi }) {
  if (!root) return 'inaccessible';
  const key = typeof storageKey === 'string' ? storageKey : '';
  const match = KEY.exec(key);
  if (!match || key.includes('\0') || path.basename(key) !== key) return 'invalid_path';
  if (match[1].toLowerCase() !== String(imageId || '').toLowerCase()) return 'inconsistent_metadata';
  const full = path.join(root, key);
  if (path.dirname(full) !== root) return 'invalid_path';
  let stat;
  try {
    stat = await fsApi.lstat(full);
  } catch (error) {
    return error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? 'missing_file' : 'inaccessible';
  }
  if (stat.isSymbolicLink()) return 'invalid_path';
  if (!stat.isFile()) return 'not_regular_file';
  if (!(stat.size > 0)) return 'inconsistent_metadata';
  return 'ok';
}

module.exports = { inspectStoredImage, resolveRoot, STORED_IMAGE_KEY: KEY };
