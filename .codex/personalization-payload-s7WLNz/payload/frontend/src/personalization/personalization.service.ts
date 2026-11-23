export type PersonaId = 'friendly' | 'patient_teacher' | 'curious_coach';
export type ResponseLevel = 'simple' | 'normal' | 'deep';

export type PersonalizationMemory = { id: string; content: string; createdAt: string };

export type PersonalizationSettings = {
  nickname: string;
  grade: number | null;
  interests: string[];
  responseLevel: ResponseLevel;
  persona: PersonaId;
  aboutText: string;
  autoUpdateEnabled: boolean;
  memoryEnabled: boolean;
};

export type PersonalizationState = {
  enabled: boolean;
  policy: { freeText: boolean; memory: boolean; autoUpdate: boolean; minAge: number };
  settings: PersonalizationSettings;
  autoSummary: { text: string; updatedAt: string | null; canRestore: boolean };
  memories: PersonalizationMemory[];
  options: {
    personas: { id: PersonaId; label: string; description: string }[];
    levels: { id: ResponseLevel; label: string }[];
    interests: string[];
    limits: { nickname: number; about: number; summary: number; memoryItem: number; memoryCount: number; interestCount: number };
  };
};

export class PersonalizationError extends Error {
  readonly status: number | null;
  readonly code: string;
  constructor(message: string, status: number | null = null, code = 'UNKNOWN') {
    super(message);
    this.name = 'PersonalizationError';
    this.status = status;
    this.code = code;
  }
}

export const AUTH_EXPIRED_EVENT = 'danoa:auth-expired';
const GENERIC_ERROR = 'ذخیره انجام نشد. دوباره تلاش کن.';
const NETWORK_ERROR = 'اتصال برقرار نشد. اینترنتت را بررسی کن و دوباره تلاش کن.';

const isPersian = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 300 && /[؀-ۿ]/.test(value);

function authHeaders(): HeadersInit {
  try {
    const token = localStorage.getItem('chat_auth_token');
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...authHeaders(), ...(init.headers || {}) }
    });
  } catch {
    throw new PersonalizationError(NETWORK_ERROR);
  }
  const payload = (await response.json().catch(() => ({}))) as T & { message?: string; error?: string };
  if (!response.ok) {
    if (response.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT, { detail: { source: 'personalization' } }));
    }
    throw new PersonalizationError(isPersian(payload.message) ? payload.message : GENERIC_ERROR, response.status, String(payload.error || 'UNKNOWN'));
  }
  return payload;
}

const json = (body: unknown) => JSON.stringify(body);

export const getPersonalization = () => request<PersonalizationState>('/api/personalization');
export const savePersonalization = (settings: Partial<PersonalizationSettings>) =>
  request<PersonalizationState>('/api/personalization', { method: 'PUT', body: json(settings) });
export const addPersonalizationMemory = (content: string) =>
  request<{ memories: PersonalizationMemory[] }>('/api/personalization/memories', { method: 'POST', body: json({ content }) });
export const deletePersonalizationMemory = (id: string) =>
  request<{ memories: PersonalizationMemory[] }>(`/api/personalization/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const saveAutoSummary = (text: string) =>
  request<PersonalizationState>('/api/personalization/auto-summary', { method: 'PUT', body: json({ text }) });
export const deleteAutoSummary = () => request<PersonalizationState>('/api/personalization/auto-summary', { method: 'DELETE' });
export const restoreAutoSummary = () => request<PersonalizationState>('/api/personalization/auto-summary/restore', { method: 'POST', body: '{}' });
export const forgetEverythingLearned = () => request<PersonalizationState>('/api/personalization/learned', { method: 'DELETE' });

export const getPersonalizationErrorMessage = (error: unknown) =>
  error instanceof PersonalizationError ? error.message : GENERIC_ERROR;
