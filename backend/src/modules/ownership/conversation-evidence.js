'use strict';
// Inventory, not a proof that an absent UUID is new. Keep owner-bearing and
// ownerless sources explicit; add discovered sources here and to the audit.
const CONVERSATION_SOURCES = Object.freeze([
  ['app_conversations', true], ['app_chat_messages', true], ['app_chat_turns', true],
  ['app_chat_feedback', true], ['input_optimizations', true], ['image_generations', true],
  ['app_image_draft_operations', true], ['conversation_documents', false], ['conversation_document_updates', false]
]);
module.exports = { CONVERSATION_SOURCES };
