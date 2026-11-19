import { UserProfile } from './types';
import { createDefaultPersonality, normalizePersonality } from './services/chatStream';
import type { PersonalityProfile } from './types/chat.types';
import type { DanoaSessionResponse } from './auth/danoaSession';

export const PROFILE_KEY = 'chat_profile';
// A cached profile that could not be adopted (another account's, or one with no recorded owner) is kept here,
// once, for review. It is never read back by the application.
export const UNOWNED_PROFILE_BACKUP_KEY = 'chat_profile_unowned_backup';
const PERSONALITY_BASE = 'chat_personality';

export type AppProfile = UserProfile & {
  id?: number | string;
  authProvider?: 'otp' | 'viana';
};

export const loadProfile = (): AppProfile | null => {
  try {
    const rawProfile = localStorage.getItem(PROFILE_KEY);
    if (!rawProfile) return null;

    const parsed = JSON.parse(rawProfile) as Partial<AppProfile>;
    if (!parsed?.name || typeof parsed.name !== 'string' || !Number.isFinite(Number(parsed.age))) {
      return null;
    }

    return {
      ...parsed,
      name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : 'کاربر',
      age: Number(parsed.age),
      personality: normalizePersonality(parsed.personality)
    };
  } catch (error) {
    console.error('[profile] Failed to load profile:', error);
    return null;
  }
};

const idText = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');

// Whose personalization this cached profile holds: true only when its recorded id IS the server-verified id.
// No id, or another id, means "not this account's": untrusted.
export const cachedProfileBelongsTo = (cachedProfile: AppProfile | null, verifiedUserId: string | number): boolean => {
  const owner = idText(cachedProfile?.id);
  return owner !== '' && owner === idText(verifiedUserId);
};

// Personalization (interests, lastTopics, style, mood) is stored per verified account, apart from the shared
// "last signed-in profile". A value read here always belongs to the account named in the key.
export const loadScopedPersonality = (userId: string | number): PersonalityProfile | null => {
  const id = idText(userId);
  if (!id) return null;
  try {
    const raw = localStorage.getItem(`${PERSONALITY_BASE}:u:${encodeURIComponent(id)}`);
    return raw ? normalizePersonality(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
};
export const saveScopedPersonality = (userId: string | number, personality: PersonalityProfile): void => {
  const id = idText(userId);
  if (!id) return;
  try { localStorage.setItem(`${PERSONALITY_BASE}:u:${encodeURIComponent(id)}`, JSON.stringify(normalizePersonality(personality))); } catch { /* best effort */ }
};

// Keeps (once) a cached profile that cannot be adopted by the signed-in account, instead of silently losing it.
export const archiveUnownedProfile = (cachedProfile: AppProfile | null): void => {
  if (!cachedProfile) return;
  try {
    if (localStorage.getItem(UNOWNED_PROFILE_BACKUP_KEY)) return;
    localStorage.setItem(UNOWNED_PROFILE_BACKUP_KEY, JSON.stringify(cachedProfile));
  } catch { /* best effort */ }
};

export const resolveAuthenticatedProfile = (
  serverSession: DanoaSessionResponse,
  cachedProfile: AppProfile | null
): AppProfile | null => {
  if (!serverSession.authenticated || !serverSession.profile || !serverSession.userId) {
    return null;
  }

  // The identity is the server's. Cached personalization is merged only if its owner is that identity;
  // then the account's own stored personalization, else defaults. Nothing is copied across accounts.
  const verifiedId = idText(serverSession.userId);
  const personality = loadScopedPersonality(verifiedId)
    || (cachedProfileBelongsTo(cachedProfile, verifiedId) && cachedProfile?.personality ? normalizePersonality(cachedProfile.personality) : null)
    || createDefaultPersonality();
  return {
    ...serverSession.profile,
    id: serverSession.userId,
    authProvider: serverSession.provider,
    personality
  };
};
