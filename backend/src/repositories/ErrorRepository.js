const { getRequestContext } = require('../modules/monitoring/request-context');
const { createErrorFingerprint } = require('../modules/monitoring/error-fingerprint');

class ErrorRepository {
  constructor(db) {
    this.db = db;
  }

  // `context` is optional: requestId/userId are picked up from the current
  // request automatically, so existing call sites keep working unchanged.
  async logError(errorType, endpoint, statusCode, details, context = {}) {
    await this.db.init();

    const requestContext = { ...(getRequestContext() || {}), ...context };
    const type = errorType ? String(errorType) : 'unknown';
    const route = endpoint ? String(endpoint) : null;
    const status = Number.isInteger(statusCode) ? statusCode : null;
    const text = typeof details === 'string' ? details.slice(0, 3000) : JSON.stringify(details || {});
    const createdAt = new Date();

    const fingerprint = createErrorFingerprint({
      errorType: type,
      route: route || requestContext.route,
      statusCode: status,
      message: text
    });

    try {
      await this.db.query(
        `INSERT INTO app_app_errors
         (error_type, endpoint, status_code, details, created_at, user_id, request_id, fingerprint)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [type, route, status, text, createdAt, requestContext.userId || null, requestContext.requestId || null, fingerprint]
      );
    } catch (error) {
      if (error?.code !== 'ER_BAD_FIELD_ERROR') throw error;
      await this.db.query(
        'INSERT INTO app_app_errors (error_type, endpoint, status_code, details, created_at) VALUES (?, ?, ?, ?, ?)',
        [type, route, status, text, createdAt]
      );
    }
  }
}

module.exports = { ErrorRepository };
