const jwt = require('jsonwebtoken');
const { createRequirePrincipal } = require('../auth/principal');
const { userIdFromSessionPayload } = require('../auth/token-claims');

function createAuthMiddleware({ jwtSecret, db, principalResolver }) {
  if (principalResolver) {
    return createRequirePrincipal(principalResolver);
  }
  if (!jwtSecret) {
    throw new Error('jwtSecret is required for auth middleware');
  }

  return async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'AUTHENTICATION_REQUIRED',
        message: 'برای استفاده از هوش مصنوعی وارد حساب کاربری شوید.'
      });
    }

    const token = authHeader.split(' ')[1];
    try {
      const decoded = jwt.verify(token, jwtSecret);
      const userId = userIdFromSessionPayload(decoded);
      if (!userId) {
        return res.status(401).json({
          success: false,
          error: 'Invalid or expired token.'
        });
      }

      if (db && typeof db.query === 'function') {
        const [rows] = await db.query('SELECT user_id FROM app_users WHERE user_id = ? LIMIT 1', [userId]);
        if (!rows[0]) {
          return res.status(401).json({
            success: false,
            error: 'Invalid or expired token.'
          });
        }
      }

      req.user = { id: userId };
      return next();
    } catch (error) {
      return res.status(401).json({
        success: false,
        error: 'Invalid or expired token.'
      });
    }
  };
}

module.exports = { createAuthMiddleware };
