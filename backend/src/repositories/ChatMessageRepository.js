const normalizeContent = (value) => (typeof value === 'string' ? value.trim() : '');
const normalizeNullableString = (value) => {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  return text || null;
};

class ChatMessageRepository {
  constructor(db) {
    this.db = db;
  }

  async logMessage({
    userId,
    conversationId,
    turnId = null,
    role,
    content,
    model = null,
    responseTimeMs = null,
    tokenUsage = null,
    errorCode = null,
    createdAt = new Date()
  }, { connection = null } = {}) {
    if (!connection) await this.db.init();

    const normalizedUserId = normalizeNullableString(userId);
    const storedContent = normalizeContent(content);
    const storedRole = role === 'assistant' ? 'assistant' : 'user';

    if (!storedContent || !normalizedUserId) {
      return null;
    }

    const [result] = await (connection || this.db).query(
      `INSERT INTO app_chat_messages
       (user_id, user_type, conversation_id, turn_id, role, content, model, response_time_ms, token_usage, error_code, created_at)
       VALUES (?, 'registered', ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE message_id = LAST_INSERT_ID(message_id)`,
      [
        normalizedUserId,
        normalizeNullableString(conversationId) || 'default',
        normalizeNullableString(turnId),
        storedRole,
        storedContent,
        normalizeNullableString(model),
        Number.isFinite(Number(responseTimeMs)) ? Math.max(0, Math.round(Number(responseTimeMs))) : null,
        tokenUsage ? JSON.stringify(tokenUsage) : null,
        normalizeNullableString(errorCode),
        createdAt
      ]
    );

    return result?.insertId || null;
  }

  async logSuccessfulTurn({
    userId,
    conversationId,
    userMessage,
    assistantResponse,
    model,
    responseTimeMs,
    tokenUsage,
    userCreatedAt,
    assistantCreatedAt,
    turnId = null
  }, options = {}) {
    const common = { userId, conversationId, turnId, model, errorCode: null };
    const userMessageId = await this.logMessage({
      ...common,
      role: 'user',
      content: userMessage,
      responseTimeMs: null,
      tokenUsage: null,
      createdAt: userCreatedAt || new Date()
    }, options);

    const assistantMessageId = await this.logMessage({
      ...common,
      role: 'assistant',
      content: assistantResponse,
      responseTimeMs,
      tokenUsage,
      createdAt: assistantCreatedAt || new Date()
    }, options);

    return { userMessageId, assistantMessageId };
  }

  async listConversationMessages({ conversationId, userId = null, limit = 200 }) {
    await this.db.init();
    const normalizedConversationId = normalizeNullableString(conversationId) || 'default';
    const safeLimit = Math.min(500, Math.max(1, Number.parseInt(String(limit), 10) || 200));
    const params = userId
      ? [normalizedConversationId, normalizeNullableString(userId), safeLimit]
      : [normalizedConversationId, safeLimit];
    const sql = userId
      ? `SELECT message_id, role, content, created_at
         FROM app_chat_messages
         WHERE conversation_id = ? AND user_id = ?
         ORDER BY created_at ASC, message_id ASC
         LIMIT ?`
      : `SELECT message_id, role, content, created_at
         FROM app_chat_messages
         WHERE conversation_id = ?
         ORDER BY created_at ASC, message_id ASC
         LIMIT ?`;
    const actualParams = params;
    const [rows] = await this.db.query(sql, actualParams);
    return rows.map((row) => ({
      id: row.message_id,
      role: row.role,
      content: row.content,
      timestamp: row.created_at
    }));
  }

  // The newest successful messages of one user's conversation, oldest first.
  // This table is written only by the server (a user row and an assistant row per
  // successful turn), so unlike the conversation copy the browser syncs it cannot
  // carry forged assistant turns. Error rows are left out.
  async listRecentMessages({ userId, conversationId, limit = 60 }) {
    await this.db.init();
    const owner = normalizeNullableString(userId);
    if (!owner) return [];
    const safeLimit = Math.min(200, Math.max(1, Number.parseInt(String(limit), 10) || 60));
    const [rows] = await this.db.query(
      `SELECT message_id, role, content, turn_id
         FROM app_chat_messages
        WHERE user_id = ? AND conversation_id = ? AND error_code IS NULL
        ORDER BY message_id DESC
        LIMIT ?`,
      [owner, normalizeNullableString(conversationId) || 'default', safeLimit]
    );
    return rows.reverse().map((row) => ({
      messageId: Number(row.message_id),
      role: row.role,
      content: row.content,
      turnId: row.turn_id || null
    }));
  }
}

module.exports = { ChatMessageRepository };
