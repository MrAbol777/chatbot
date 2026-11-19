'use strict';

// Who may use a conversation id (the single place the application asks).
//
// UUID ownership is established only by server-side creation or a separately
// approved manifest. Unknown ids remain denied, regardless of historical source
// availability. Non-UUID ids remain user-local and never identify memory files.

const { validate: isUuid } = require('uuid');

const notFound = () => Object.assign(new Error('CONVERSATION_NOT_FOUND'), {
  code: 'CONVERSATION_NOT_FOUND',
  statusCode: 404
});

// Unknown, foreign, quarantined and tombstoned UUIDs all return not found.
// The legacy `claim` argument is retained for callers but cannot create an owner.
async function assertConversationAccess({ conversationsRepository, userId, conversationId, claim = true }) {
  const id = typeof conversationId === 'string' ? conversationId.trim() : '';
  if (!isUuid(id)) return;
  // Every repository the application wires has this method (contract-tested);
  // simplified fakes in unit tests may not.
  if (typeof conversationsRepository?.authorizeConversation !== 'function') throw notFound();
  const access = await conversationsRepository.authorizeConversation({ conversationId: id, userId, claim });
  if (access !== 'owner') throw notFound();
}

// A stored turn's user_id and idempotency key are not conversation authorization.
// Use this before cache lookup, replay, retry, feedback or model input.
async function assertStoredTurnAccess({ turn, userId, conversationsRepository, conversationId }) {
  const denied = () => Object.assign(new Error('TURN_NOT_FOUND'), { code: 'TURN_NOT_FOUND', statusCode: 404 });
  if (!turn || String(turn.user_id) !== String(userId) || !String(turn.conversation_id || '').trim()) throw denied();
  try {
    await assertConversationAccess({ conversationsRepository, userId, conversationId: turn.conversation_id, claim: false });
  } catch (error) {
    if (error?.code === 'CONVERSATION_NOT_FOUND') throw denied();
    throw error;
  }
  const normalize = value => isUuid(String(value || '').trim()) ? String(value).trim().toLowerCase() : String(value || '').trim();
  if (conversationId !== undefined && normalize(conversationId) !== normalize(turn.conversation_id)) throw denied();
}

module.exports = { assertConversationAccess, assertStoredTurnAccess };
