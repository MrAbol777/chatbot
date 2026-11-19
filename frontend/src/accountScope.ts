// Per-account partitioning of the browser's local state.
//
// Everything that belongs to ONE account (the cached conversation list, the active conversation id,
// chat drafts) is stored under a key that contains the account's id. The id comes only from the
// server-verified session (the `userId` of /api/auth/session or of a completed login), never from a
// phone number, a display name or a profile the user can edit. Keys written before this partitioning
// ("chat_conversations", "danoa:chat-draft:*") have no reliable owner: they are never read, shown or
// synchronised by the application, and they are not deleted either (kept for explicit recovery).

// Same literal as PROFILE_KEY in appSession.ts (kept here so this module has no imports).
export const PROFILE_STORAGE_KEY = 'chat_profile';
export const LEGACY_CONVERSATIONS_KEY = 'chat_conversations';
export const LEGACY_ACTIVE_CONVERSATION_KEY = 'chat_active_conversation_id';

const CONVERSATIONS_BASE = 'chat_conversations';
const ACTIVE_CONVERSATION_BASE = 'chat_active_conversation_id';
const DRAFT_BASE = 'danoa:chat-draft';

let activeStorageUserId = '';

// Called with the verified user id (or '' when nobody is authenticated).
export const setActiveStorageUser = (userId: string | number | null | undefined) => {
  activeStorageUserId = userId === null || userId === undefined ? '' : String(userId).trim();
};
export const getActiveStorageUser = () => activeStorageUserId;

const part = (userId: string) => encodeURIComponent(userId);

export const conversationsKeyFor = (userId: string) => `${CONVERSATIONS_BASE}:u:${part(userId)}`;
export const activeConversationKeyFor = (userId: string) => `${ACTIVE_CONVERSATION_BASE}:u:${part(userId)}`;

// Image Studio state (prompt, ratio, edit source, handoff from chat with its reference-image URLs) and its
// pending-operation journal belong to the verified account too. '' when nobody is verified: nothing is read
// or written. The old shared keys ('danoa:image-studio-state', 'danoa:image-studio-pending-operations:v1')
// have no reliable owner: never read or shown, and not deleted.
export const imageStudioKeyFor = (userId: string) => (userId ? `danoa:image-studio-state:u:${part(userId)}` : '');
export const imageStudioOperationsKeyFor = (userId: string) => (userId ? `danoa:image-studio-pending-operations:v1:u:${part(userId)}` : '');

// '' when no account is verified: the caller then neither reads nor writes a draft.
export const draftKeyFor = (userId: string, conversationId: string) =>
  userId ? `${DRAFT_BASE}:u:${part(userId)}:${conversationId ? part(conversationId) : 'new'}` : '';

// The id of the profile another tab (or this one) last stored as signed in. Used to refuse an automatic
// request when the browser's signed-in account is no longer the one this tab's screen belongs to.
export const storedProfileUserId = (profileKey: string): string => {
  try {
    const raw = localStorage.getItem(profileKey);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { id?: string | number };
    return parsed?.id === undefined || parsed?.id === null ? '' : String(parsed.id).trim();
  } catch {
    return '';
  }
};
