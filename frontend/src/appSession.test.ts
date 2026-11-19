import { beforeEach, describe, expect, it } from 'vitest';
import { archiveUnownedProfile, loadScopedPersonality, PROFILE_KEY, resolveAuthenticatedProfile, saveScopedPersonality, UNOWNED_PROFILE_BACKUP_KEY, type AppProfile } from './appSession';
import type { DanoaSessionResponse } from './auth/danoaSession';

// Personalization (interests, lastTopics, style, mood) belongs to ONE verified account. It is merged into a
// signed-in profile only when its recorded owner is the server-verified user id; anything else (another
// account, no owner) is untrusted: not adopted, but kept for review.

const A_PERSONALITY = { interests: ['فضانوردی', 'نقاشی'], preferredStyle: 'playful' as const, emotionState: 'happy' as const, messageCount: 42, lastTopics: ['موشک', 'ماه'] };
const session = (userId: string): DanoaSessionResponse => ({ authenticated: true, provider: 'otp', authMethods: ['bearer'], userId, profile: { id: userId, name: `کاربر ${userId}`, age: 12 } } as DanoaSessionResponse);
const cached = (id: string | number | undefined, personality = A_PERSONALITY): AppProfile => ({ ...(id === undefined ? {} : { id }), name: 'قدیمی', age: 12, personality });
const blank = { interests: [], preferredStyle: 'casual', emotionState: 'neutral', messageCount: 0, lastTopics: [] };

beforeEach(() => localStorage.clear());

describe('resolveAuthenticatedProfile', () => {
  it('B does not inherit A\'s personalization (cached profile belongs to A)', () => {
    const profile = resolveAuthenticatedProfile(session('user-B'), cached('user-A'));
    expect(profile?.id).toBe('user-B');
    expect(profile?.personality).toEqual(blank);
    expect(JSON.stringify(profile)).not.toContain('فضانوردی');
    expect(JSON.stringify(profile)).not.toContain('موشک');
  });

  it('same account keeps its preferences', () => {
    expect(resolveAuthenticatedProfile(session('user-A'), cached('user-A'))?.personality).toEqual(A_PERSONALITY);
  });

  it('numeric and string forms of the same verified id are the same account', () => {
    expect(resolveAuthenticatedProfile(session('7'), cached(7))?.personality).toEqual(A_PERSONALITY);
  });

  it('a cached profile with no id is untrusted', () => {
    expect(resolveAuthenticatedProfile(session('user-A'), cached(undefined))?.personality).toEqual(blank);
    expect(resolveAuthenticatedProfile(session('user-A'), cached(''))?.personality).toEqual(blank);
    expect(resolveAuthenticatedProfile(session('user-A'), cached(null as unknown as string))?.personality).toEqual(blank);
  });

  it('no cached profile, or a server answer without an identity, gives defaults / nothing', () => {
    expect(resolveAuthenticatedProfile(session('user-A'), null)?.personality).toEqual(blank);
    expect(resolveAuthenticatedProfile({ authenticated: true, profile: { id: 'user-A', name: 'x', age: 1 } } as DanoaSessionResponse, cached('user-A'))).toBeNull();
    expect(resolveAuthenticatedProfile({ authenticated: false } as DanoaSessionResponse, cached('user-A'))).toBeNull();
  });

  it('the identity comes from the server answer even if the cached profile claims another', () => {
    const profile = resolveAuthenticatedProfile(session('user-B'), { ...cached('user-A'), name: 'A' });
    expect(profile?.id).toBe('user-B');
    expect(profile?.name).toBe('کاربر user-B');
  });

  it('a profile id that differs only by case or whitespace is NOT the same account', () => {
    expect(resolveAuthenticatedProfile(session('user-A'), cached('USER-A'))?.personality).toEqual(blank);
    expect(resolveAuthenticatedProfile(session('user-A'), cached(' user-A '))?.personality).toEqual(A_PERSONALITY);
  });
});

describe('per-account personalization store', () => {
  it('each account reads only its own, and an unowned/legacy value is never returned', () => {
    saveScopedPersonality('user-A', A_PERSONALITY);
    expect(loadScopedPersonality('user-A')).toEqual(A_PERSONALITY);
    expect(loadScopedPersonality('user-B')).toBeNull();
    expect(loadScopedPersonality('')).toBeNull();
    localStorage.setItem('chat_personality', JSON.stringify(A_PERSONALITY)); // an unowned legacy-style key
    expect(loadScopedPersonality('user-B')).toBeNull();
  });

  it('B\'s updates never touch A\'s stored personalization', () => {
    saveScopedPersonality('user-A', A_PERSONALITY);
    saveScopedPersonality('user-B', { ...blank, interests: ['لگو'], preferredStyle: 'casual', emotionState: 'neutral', messageCount: 1, lastTopics: [] });
    expect(loadScopedPersonality('user-A')).toEqual(A_PERSONALITY);
    expect(loadScopedPersonality('user-B')?.interests).toEqual(['لگو']);
  });

  it('a corrupted stored value reads as nothing', () => {
    localStorage.setItem('chat_personality:u:user-A', '{broken');
    expect(loadScopedPersonality('user-A')).toBeNull();
  });
});

describe('unowned profile backup', () => {
  it('keeps a cached profile that cannot be adopted, once, without overwriting an earlier backup', () => {
    archiveUnownedProfile(cached('user-A'));
    const first = localStorage.getItem(UNOWNED_PROFILE_BACKUP_KEY);
    expect(first).toContain('فضانوردی');
    archiveUnownedProfile(cached('user-C', { ...A_PERSONALITY, interests: ['دیگر'] }));
    expect(localStorage.getItem(UNOWNED_PROFILE_BACKUP_KEY)).toBe(first);
    expect(localStorage.getItem(PROFILE_KEY)).toBeNull();
  });
});
