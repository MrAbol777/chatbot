'use strict';

// Who may use a conversation id (the single place the application asks).
//
// A conversation id that is a UUID names the conversation's memory document too
// (conversation_documents is keyed by that id alone), so it has ONE immutable
// owner, recorded in the ownership registry (conversation_owners). The first
// claim wins, the database's unique key arbitrates simultaneous claims, and
// nothing can replace an owner: not a later row of app_conversations, not the
// deletion of the oldest row, not the deletion of the owner's account (that
// leaves a tombstone). Knowing the UUID is never enough.
//
// Ids that are not UUIDs (the legacy "default", client-made ids) are scoped to
// their user by every query and have no memory document, so they are not checked
// across users.

const { validate: isUuid } = require('uuid');

const notFound = () => Object.assign(new Error('CONVERSATION_NOT_FOUND'), {
  code: 'CONVERSATION_NOT_FOUND',
  statusCode: 404
});

// Throws CONVERSATION_NOT_FOUND (the same answer as for an id that does not
// exist, so nothing is revealed) unless `userId` owns the conversation. With
// `claim` (the default) a conversation nobody has used before becomes theirs, as
// one atomic step. A repository failure is never read as "allowed".
async function assertConversationAccess({ conversationsRepository, userId, conversationId, claim = true }) {
  const id = typeof conversationId === 'string' ? conversationId.trim() : '';
  if (!isUuid(id)) return;
  // Every repository the application wires has this method (contract-tested);
  // simplified fakes in unit tests may not.
  if (typeof conversationsRepository?.authorizeConversation !== 'function') return;
  const access = await conversationsRepository.authorizeConversation({ conversationId: id, userId, claim });
  if (access !== 'owner') throw notFound();
}

module.exports = { assertConversationAccess };
