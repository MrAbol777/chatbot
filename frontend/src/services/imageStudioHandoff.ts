import type { ImageStudioHandoff } from '../types';
import { getActiveStorageUser, imageStudioKeyFor } from '../accountScope';

// The studio state of the verified account ('' while nobody is verified: nothing is read or written).
export const currentImageStudioKey = (): string => imageStudioKeyFor(getActiveStorageUser());

export function normalizeImageStudioHandoff(value: unknown): ImageStudioHandoff | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const draft = value as Partial<ImageStudioHandoff>;
  if (draft.version !== 1 || typeof draft.prompt !== 'string' || (!draft.prompt.trim() && draft.manual !== true) || draft.prompt.length > 4000) return undefined;
  return {
    version: 1,
    prompt: draft.prompt,
    mode: draft.mode === 'edit' ? 'edit' : 'generate',
    sourceConversationId: typeof draft.sourceConversationId === 'string' ? draft.sourceConversationId : '',
    sourceMessageId: typeof draft.sourceMessageId === 'string' ? draft.sourceMessageId : '',
    technical: draft.technical === true,
    ...(draft.manual === true ? { manual: true } : {}),
    referenceImageUrls: Array.isArray(draft.referenceImageUrls)
      ? draft.referenceImageUrls.filter((url) => typeof url === 'string' && /^\/api\/(?:images\/(?:serve|result)|uploads\/images)\/[\w-]+$/.test(url)).slice(0, 4) : []
  };
}

export function stageImageStudioDraft(value: ImageStudioHandoff): void {
  const handoff = normalizeImageStudioHandoff(value);
  if (!handoff) throw new Error('درخواست تصویر معتبر نیست. دوباره از گفتگو وارد شو.');
  const key = currentImageStudioKey();
  if (!key) throw new Error('برای انتقال به استودیو باید وارد حساب باشی.');
  // Same-tab storage keeps conversation text out of URLs and survives a page refresh.
  sessionStorage.setItem(key, JSON.stringify({ tab: 'create', prompt: handoff.prompt, ratio: '1:1', editSourceId: null, handoff }));
}

export function clearImageStudioHandoff(): void {
  try {
    const key = currentImageStudioKey();
    if (!key) return;
    const state = JSON.parse(sessionStorage.getItem(key) || '{}');
    delete state.handoff;
    sessionStorage.setItem(key, JSON.stringify(state));
  } catch { /* Normal studio navigation does not require draft storage. */ }
}
