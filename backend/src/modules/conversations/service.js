const { validate: isUuid } = require('uuid');
function createConversationsService({
  usersRepository,
  conversationsRepository,
  errorsRepository,
  conversationMemoryService = null,
  now = () => new Date().toISOString()
}) {
  const normalizeManualTitle = (value) => {
    const title = String(value || '')
      .replace(/[\r\n]+/g, ' ')
      .replace(/^\s*(?:عنوان|title)\s*[:：\-]\s*/i, '')
      .replace(/["'«»“”]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!title) {
      const error = new Error('TITLE_REQUIRED');
      error.code = 'TITLE_REQUIRED';
      throw error;
    }
    if (title.length > 40) {
      const error = new Error('TITLE_TOO_LONG');
      error.code = 'TITLE_TOO_LONG';
      throw error;
    }
    return title;
  };
  // The owner comes from the authenticated principal. The request's profile never decides
  // who the user is, and no user is created or looked up from a phone number here.
  const resolveUserId = async (userId) => {
    const explicit = typeof userId === 'string' || typeof userId === 'number' ? String(userId).trim() : '';
    if (!explicit) {
      throw Object.assign(new Error('AUTHENTICATED_USER_REQUIRED'), { code: 'AUTHENTICATED_USER_REQUIRED' });
    }
    return explicit;
  };

  const createConversation = async ({ userId: ownerUserId, profile }) => {
    const safeProfile = profile || {};
    const userId = await resolveUserId(ownerUserId, safeProfile);
    const conversationId = await conversationsRepository.createNewConversation(userId);

    if (conversationMemoryService && typeof conversationMemoryService.createInitialForConversation === 'function') {
      await conversationMemoryService.createInitialForConversation(conversationId, { userId });
    }

    return {
      success: true,
      userId,
      conversationId,
      item: {
        conversation_id: conversationId,
        title: null,
        pinned: false,
        created_at: now(),
        updated_at: now(),
        messages: []
      }
    };
  };

  const loadConversations = async ({ userId: ownerUserId, profile }) => {
    const safeProfile = profile || {};
    const userId = await resolveUserId(ownerUserId, safeProfile);
    const items = await conversationsRepository.getUserConversations(userId);

    return {
      success: true,
      userId,
      items
    };
  };

  const syncConversations = async ({ userId: ownerUserId, profile, items }) => {
    const safeProfile = profile || {};
    const rawItems = Array.isArray(items) ? items : [];
    const userId = await resolveUserId(ownerUserId, safeProfile);

    const normalizedItems = rawItems.map((item) => ({
      conversation_id: typeof item?.id === 'string' ? item.id : String(item?.id || 'default'),
      title: typeof item?.title === 'string' ? item.title : '',
      pinned: Boolean(item?.pinned),
      created_at: item?.createdAt || now(),
      updated_at: item?.updatedAt || item?.createdAt || now(),
      messages: Array.isArray(item?.messages)
        ? item.messages.map((msg) => ({
            id: typeof msg?.id === 'string' ? msg.id : undefined,
            role: msg?.role,
            type: typeof msg?.type === 'string' ? msg.type : undefined,
            intent: typeof msg?.intent === 'string' ? msg.intent : undefined,
            content: msg?.content,
            timestamp: msg?.timestamp,
            taskId: typeof msg?.taskId === 'string' || typeof msg?.taskId === 'number' ? String(msg.taskId) : undefined,
            status: typeof msg?.status === 'string' ? msg.status : undefined,
            images: Array.isArray(msg?.images)
              ? msg.images
                  .filter((image) => image && typeof image.url === 'string' && image.url.trim())
                  .slice(0, 5)
                  .map((image) => ({
                    url: image.url.trim(),
                    alt: typeof image.alt === 'string' ? image.alt.trim() : ''
                  }))
              : undefined,
            documents: Array.isArray(msg?.documents) ? msg.documents.slice(0, 3).map((document) => ({
              documentId: document?.documentId,
              name: document?.name,
              pageCount: document?.pageCount
            })) : undefined
          }))
        : []
    }));

    // Conversations this user does not own (somebody else's UUID, a quarantined one) are
    // skipped, not written, and counted.
    const rejected = [];
    const savedCount = await conversationsRepository.replaceUserConversations(userId, normalizedItems, { rejected });
    return { success: true, savedCount, rejectedCount: rejected.length };
  };

  const logLoadError = async (error) => {
    await errorsRepository.logError(
      'load_conversations_failed',
      '/api/conversations/load',
      500,
      error instanceof Error ? error.message : 'unknown'
    );
  };

  const logSyncError = async (error) => {
    await errorsRepository.logError(
      'sync_conversations_failed',
      '/api/conversations/sync',
      500,
      error instanceof Error ? error.message : 'unknown'
    );
  };

  const updateManualTitle = async ({ userId, conversationId, title }) => {
    const normalizedTitle = normalizeManualTitle(title);
    const changed = await conversationsRepository.setManualTitle(userId, conversationId, normalizedTitle);
    if (!changed) {
      // For a UUID the answer is always "not found": whether somebody else's (or a quarantined) conversation
      // exists is not something to reveal. User-local ids keep the previous answer.
      if (!isUuid(String(conversationId || '').trim()) && await conversationsRepository.conversationExists(conversationId)) {
        const error = new Error('CONVERSATION_FORBIDDEN');
        error.code = 'CONVERSATION_FORBIDDEN';
        throw error;
      }
      const error = new Error('CONVERSATION_NOT_FOUND');
      error.code = 'CONVERSATION_NOT_FOUND';
      throw error;
    }
    return { success: true, title: normalizedTitle, titleSource: 'manual' };
  };

  return {
    createConversation,
    loadConversations,
    syncConversations,
    updateManualTitle,
    logLoadError,
    logSyncError
  };
}

module.exports = { createConversationsService };
