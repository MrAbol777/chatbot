// The identity-transition boundary of the browser.
//
// A request that carries one account's data must never be authenticated with another account's credentials.
// Credentials (localStorage token, cookie) and the screen's account marker are separate stores that change in
// separate steps (and another tab can change them at any moment), so no code may assume they change together.
//
// What this module provides:
//   * an AUTH SNAPSHOT: the account the screen belongs to and the token that is valid for it, read in ONE
//     synchronous step. A request is built entirely from that snapshot; nothing re-reads storage afterwards.
//   * an EPOCH that changes whenever the active account changes or a transition starts. A snapshot from an
//     earlier epoch is stale and every continuation that holds it must stop (no state change, no cache write,
//     no further authenticated request).
//   * SUSPENSION: while an authentication transition is in progress (login, logout, another tab changing the
//     account) account-specific sync and writes are refused (captureAuthSnapshot returns null).
// The account id comes from the server-verified session (see accountScope.ts); the token's `sub` is only used
// to notice that the token already belongs to somebody else, never to pick the account.

import { getActiveStorageUser, PROFILE_STORAGE_KEY as PROFILE_KEY, setActiveStorageUser, storedProfileUserId } from './accountScope';

export const AUTH_TOKEN_KEY = 'chat_auth_token';

export class StaleAccountError extends Error {
  readonly code = 'STALE_ACCOUNT';
  constructor() {
    super('STALE_ACCOUNT');
    this.name = 'StaleAccountError';
  }
}
export const isStaleAccountError = (error: unknown): error is StaleAccountError =>
  error instanceof StaleAccountError || (typeof error === 'object' && error !== null && (error as { code?: string }).code === 'STALE_ACCOUNT');

export type AuthSnapshot = { readonly epoch: number; readonly userId: string; readonly token: string };

let epoch = 0;
let suspended = false;
let lastSeenUser = '';

const readToken = (): string => {
  try { return localStorage.getItem(AUTH_TOKEN_KEY) || ''; } catch { return ''; }
};

// The `sub` claim of a JWT-shaped token, or '' when it has none or is not JWT-shaped (cookie sessions have no token).
export const tokenSubject = (token: string): string => {
  const parts = token.split('.');
  if (parts.length !== 3) return '';
  try {
    const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(parts[1].length / 4) * 4, '=');
    const claims = JSON.parse(atob(padded)) as { sub?: unknown };
    return typeof claims.sub === 'string' || typeof claims.sub === 'number' ? String(claims.sub).trim() : '';
  } catch {
    return '';
  }
};

// The active account changed since we last looked (for any reason): everything captured before is stale.
const noticeAccountChange = () => {
  const now = getActiveStorageUser();
  if (now !== lastSeenUser) { lastSeenUser = now; epoch += 1; }
};

export const suspendAccountActivity = (): void => {
  noticeAccountChange();
  suspended = true;
  epoch += 1;
};

// The transition is over: `userId` ('' for nobody) is the verified account from now on.
export const resumeAccountActivity = (userId: string | number | null | undefined): void => {
  setActiveStorageUser(userId);
  lastSeenUser = getActiveStorageUser();
  suspended = false;
  epoch += 1;
};

export const isAccountActivitySuspended = (): boolean => suspended;

// One synchronous read of (account, token), refused unless they agree with each other and with the browser's
// stored signed-in profile. A token that already belongs to another account suspends activity (another tab is
// mid-switch); a stored profile of another account does the same. Same-account token rotation is accepted.
export const captureAuthSnapshot = (): AuthSnapshot | null => {
  noticeAccountChange();
  if (suspended) return null;
  const userId = getActiveStorageUser();
  if (!userId) return null;
  const token = readToken();
  const subject = token ? tokenSubject(token) : '';
  const stored = storedProfileUserId(PROFILE_KEY);
  if ((subject && subject !== userId) || (stored && stored !== userId)) {
    suspendAccountActivity();
    return null;
  }
  return { epoch, userId, token };
};

// True only if nothing about the account changed since the snapshot was taken.
export const isAuthSnapshotCurrent = (snapshot: AuthSnapshot | null): boolean => {
  if (!snapshot) return false;
  const now = captureAuthSnapshot();
  return now !== null && now.epoch === snapshot.epoch && now.userId === snapshot.userId;
};

export const authHeadersFor = (snapshot: AuthSnapshot): Record<string, string> =>
  snapshot.token ? { Authorization: `Bearer ${snapshot.token}` } : {};

// Writes the stored signed-in profile only while the browser still belongs to the same account (another tab
// may have switched it): a stale tab must not overwrite the new account's profile.
export const writeProfileIfSameAccount = (profile: { id?: string | number }, json: string): boolean => {
  const stored = storedProfileUserId(PROFILE_KEY);
  const mine = profile.id === undefined || profile.id === null ? '' : String(profile.id).trim();
  if (stored && mine && stored !== mine) return false;
  try { localStorage.setItem(PROFILE_KEY, json); return true; } catch { return false; }
};
