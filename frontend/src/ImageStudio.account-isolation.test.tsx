import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ImageStudio from './ImageStudio';
import { imageStudioKeyFor, setActiveStorageUser } from './accountScope';
import { stageImageStudioDraft } from './services/imageStudioHandoff';
import { readPendingImageStudioOperations } from './services/imageStudioOperation';
import type { ImageStudioHandoff } from './types';

// Image Studio drafts belong to the verified account. REAL: the ImageStudio component and its storage code.
// FAKE: the network services. Synthetic accounts only. The old shared key 'danoa:image-studio-state' has no
// owner: it is never shown, never adopted and never deleted.

const api = vi.hoisted(() => ({ start: vi.fn(), edit: vi.fn(), fromImages: vi.fn(), list: vi.fn(), refs: vi.fn() }));
vi.mock('./services/imageGeneration', () => ({
  listGalleryImages: api.list, startImageGeneration: api.start, startImageEdit: api.edit,
  fetchProtectedImageBlobUrl: api.refs, getImageGenerationStatus: vi.fn(), deleteGalleryImage: vi.fn()
}));
vi.mock('./services/imageToImage', () => ({ listImageToImageJobs: vi.fn(async () => []), startImageToImage: api.fromImages, getImageToImageJob: vi.fn() }));
vi.mock('./noa/noa.service', () => ({ fetchNoaPublicConfig: vi.fn(async () => ({ pricingConfigs: [] })) }));
vi.mock('./ImageGenerationProgressModal', () => ({ default: () => null }));

const A_PROMPT = 'تصویر محرمانه حساب الف: یک قلعه برفی';
const B_PROMPT = 'درخواست جداگانه حساب ب: یک کشتی فضایی';
const draft = (prompt: string): ImageStudioHandoff => ({ version: 1, prompt, mode: 'generate', referenceImageUrls: [], technical: false, sourceConversationId: 'conv', sourceMessageId: 'msg' });
const promptBox = () => screen.getByRole('textbox', { name: /چی توی ذهنت داری/ }) as HTMLTextAreaElement;
const LEGACY_KEY = 'danoa:image-studio-state';

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  api.list.mockResolvedValue({ items: [], nextCursor: null });
  setActiveStorageUser('user-A');
});
afterEach(() => { cleanup(); setActiveStorageUser(''); });

describe('Image Studio draft ownership', () => {
  it('A creates a draft, B signs in and cannot see it, B makes a separate draft, A returns and sees A\'s own', async () => {
    stageImageStudioDraft(draft(A_PROMPT));
    let view = render(<ImageStudio onBack={vi.fn()} />);
    expect(promptBox().value).toBe(A_PROMPT);
    view.unmount();

    setActiveStorageUser('user-B');
    view = render(<ImageStudio onBack={vi.fn()} />);
    expect(promptBox().value).toBe('');
    expect(document.body.textContent).not.toContain(A_PROMPT);
    expect(screen.queryByRole('region', { name: 'درخواست منتقل‌شده از گفتگو' })).toBeNull();
    stageImageStudioDraft(draft(B_PROMPT));
    view.unmount();
    view = render(<ImageStudio onBack={vi.fn()} />);
    expect(promptBox().value).toBe(B_PROMPT);
    view.unmount();

    setActiveStorageUser('user-A');
    view = render(<ImageStudio onBack={vi.fn()} />);
    expect(promptBox().value).toBe(A_PROMPT);
    expect(document.body.textContent).not.toContain(B_PROMPT);
  });

  it('the old shared key is never shown to anyone and is not deleted', async () => {
    const legacy = JSON.stringify({ tab: 'create', prompt: A_PROMPT, ratio: '1:1', editSourceId: null });
    for (const user of ['user-A', 'user-B']) {
      sessionStorage.setItem(LEGACY_KEY, legacy);
      setActiveStorageUser(user);
      const view = render(<ImageStudio onBack={vi.fn()} />);
      expect(promptBox().value, user).toBe('');
      fireEvent.change(promptBox(), { target: { value: 'متن تازه' } });
      view.unmount();
    }
    expect(sessionStorage.getItem(LEGACY_KEY)).toBe(legacy);
  });

  it('A to B without a reload: a stale studio instance never writes A\'s state under B, and a remounted studio starts clean', async () => {
    stageImageStudioDraft(draft(A_PROMPT));
    const view = render(<ImageStudio key="user-A" onBack={vi.fn()} />);
    expect(promptBox().value).toBe(A_PROMPT);
    setActiveStorageUser('user-B'); // the account changed; this instance still holds A's state for a moment
    fireEvent.change(promptBox(), { target: { value: `${A_PROMPT} (تغییر دیررس)` } });
    expect(sessionStorage.getItem(imageStudioKeyFor('user-B'))).toBeNull();
    expect(sessionStorage.getItem(imageStudioKeyFor('user-A'))).not.toContain('تغییر دیررس');
    view.rerender(<ImageStudio key="user-B" onBack={vi.fn()} />); // the App keys the studio by account
    expect(promptBox().value).toBe('');
    expect(document.body.textContent).not.toContain(A_PROMPT);
  });

  it('two tabs, two accounts in one storage: each reads only its own key', async () => {
    sessionStorage.setItem(imageStudioKeyFor('user-A'), JSON.stringify({ tab: 'create', prompt: A_PROMPT, ratio: '1:1', editSourceId: null }));
    sessionStorage.setItem(imageStudioKeyFor('user-B'), JSON.stringify({ tab: 'create', prompt: B_PROMPT, ratio: '9:16', editSourceId: null }));
    for (const [user, expected, other] of [['user-A', A_PROMPT, B_PROMPT], ['user-B', B_PROMPT, A_PROMPT]] as const) {
      setActiveStorageUser(user);
      const view = render(<ImageStudio onBack={vi.fn()} />);
      expect(promptBox().value).toBe(expected);
      expect(document.body.textContent).not.toContain(other);
      view.unmount();
    }
  });

  it('delayed restoration of chat reference images for A never reaches B', async () => {
    let release!: (url: string) => void;
    api.refs.mockImplementation(() => new Promise<string>((resolve) => { release = resolve; }));
    stageImageStudioDraft({ ...draft(A_PROMPT), referenceImageUrls: ['/api/uploads/images/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] });
    const view = render(<ImageStudio key="user-A" onBack={vi.fn()} />);
    setActiveStorageUser('user-B');
    view.rerender(<ImageStudio key="user-B" onBack={vi.fn()} />);
    await act(async () => { release('data:image/png;base64,AAAA'); await new Promise((r) => setTimeout(r, 50)); });
    expect(promptBox().value).toBe('');
    expect(document.body.textContent).not.toContain(A_PROMPT);
    expect(sessionStorage.getItem(imageStudioKeyFor('user-B')) || '').not.toContain('aaaaaaaa-aaaa-4aaa');
  });

  it('a valid same-account handoff from chat still opens an editable draft with its source, and survives a refresh', async () => {
    stageImageStudioDraft(draft(A_PROMPT));
    let view = render(<ImageStudio onBack={vi.fn()} />);
    expect(screen.getByRole('region', { name: 'درخواست منتقل‌شده از گفتگو' })).toBeInTheDocument();
    expect(promptBox().value).toBe(A_PROMPT);
    view.unmount();
    view = render(<ImageStudio onBack={vi.fn()} />); // refresh
    expect(promptBox().value).toBe(A_PROMPT);
    expect(api.start).not.toHaveBeenCalled();
  });

  it('with no verified account nothing is read, written or staged, and a paid request has no journal', async () => {
    setActiveStorageUser('');
    expect(() => stageImageStudioDraft(draft(A_PROMPT))).toThrow();
    const view = render(<ImageStudio onBack={vi.fn()} />);
    expect(promptBox().value).toBe('');
    fireEvent.change(promptBox(), { target: { value: 'متن' } });
    expect(Object.keys(sessionStorage).filter((key) => key.startsWith('danoa:image-studio'))).toEqual([]);
    expect(readPendingImageStudioOperations()).toEqual([]);
    view.unmount();
  });
});
