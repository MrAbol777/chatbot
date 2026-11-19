import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ImageStudio from './ImageStudio';
import { imageStudioKeyFor, setActiveStorageUser } from './accountScope';
import { stageImageStudioDraft } from './services/imageStudioHandoff';
import { readPendingImageStudioOperations } from './services/imageStudioOperation';

const api = vi.hoisted(() => ({ start: vi.fn(), edit: vi.fn(), fromImages: vi.fn(), list: vi.fn() }));
vi.mock('./services/imageGeneration', () => ({
  listGalleryImages: api.list, startImageGeneration: api.start, startImageEdit: api.edit,
  fetchProtectedImageBlobUrl: vi.fn(), getImageGenerationStatus: vi.fn(), deleteGalleryImage: vi.fn()
}));
vi.mock('./services/imageToImage', () => ({ listImageToImageJobs: vi.fn(async () => []), startImageToImage: api.fromImages, getImageToImageJob: vi.fn() }));
vi.mock('./noa/noa.service', () => ({ fetchNoaPublicConfig: vi.fn(async () => ({ pricingConfigs: [] })) }));
vi.mock('./ImageGenerationProgressModal', () => ({ default: () => null }));

beforeEach(() => {
  sessionStorage.clear();
  setActiveStorageUser('studio-test-user');
  vi.clearAllMocks();
  api.start.mockReset();
  api.fromImages.mockReset();
  api.list.mockResolvedValue({ items: [], nextCursor: null });
  stageImageStudioDraft({ version: 1, prompt: 'تصویر یک قلعه برفی در نور ملایم', mode: 'generate', referenceImageUrls: [], technical: false, sourceConversationId: 'conversation-1', sourceMessageId: 'message-1' });
});

describe('image submission recovery', () => {
  it('requires lost local references after refresh and recovers the same identity from their bytes', async () => {
    const NativeURL = URL;
    vi.stubGlobal('URL', class extends NativeURL {
      static createObjectURL() { return 'blob:test-reference'; }
      static revokeObjectURL() {}
    });
    api.fromImages.mockRejectedValue(new Error('network response lost'));
    let view = render(<ImageStudio onBack={vi.fn()} />);
    fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [new File(['same-image-bytes'], 'first.png', { type: 'image/png', lastModified: 1 })] } });
    fireEvent.submit(view.container.querySelector('form')!);
    await screen.findByText('network response lost');
    const key = api.fromImages.mock.calls[0][0].idempotencyKey;
    view.unmount();
    view = render(<ImageStudio onBack={vi.fn()} />);
    expect(screen.getByText('تصاویر مرجع را دوباره انتخاب کن')).toBeInTheDocument();
    fireEvent.submit(view.container.querySelector('form')!);
    expect(api.start).not.toHaveBeenCalled();
    expect(api.fromImages).toHaveBeenCalledTimes(1);
    fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [new File(['same-image-bytes'], 'restored.png', { type: 'image/png', lastModified: 500 })] } });
    const resume = await screen.findByRole('button', { name: 'بررسی و ادامهٔ همین درخواست' });
    await userEvent.setup().click(resume);
    await waitFor(() => expect(api.fromImages).toHaveBeenCalledTimes(2));
    expect(api.fromImages.mock.calls[1][0].idempotencyKey).toBe(key);
    expect(api.start).not.toHaveBeenCalled();
  });

  it('cannot submit a restored edit as generation before its source finishes loading', async () => {
    sessionStorage.setItem(imageStudioKeyFor('studio-test-user'), JSON.stringify({ tab: 'create', prompt: 'پس‌زمینه تصویر را روشن‌تر کن', ratio: '1:1', editSourceId: 'original-image' }));
    let resolve!: (value: unknown) => void;
    api.list.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const { container } = render(<ImageStudio onBack={vi.fn()} />);
    expect(screen.getByText('در حال بازیابی تصویر مبدا ویرایش…')).toBeInTheDocument();
    fireEvent.submit(container.querySelector('form')!);
    expect(api.start).not.toHaveBeenCalled();
    expect(api.edit).not.toHaveBeenCalled();
    await act(async () => resolve({ items: [{ id: 'original-image', taskId: 'original-image', status: 'COMPLETED', operation: 'generate', originalPrompt: 'تصویر اصلی', refinedPrompt: 'تصویر اصلی', aspectRatio: '1:1', createdAt: '2026-10-28', updatedAt: '2026-10-28', imageUrl: null }], nextCursor: null }));
    api.edit.mockRejectedValueOnce(new Error('network response lost'));
    await userEvent.setup().click(screen.getByRole('button', { name: 'ویرایش با تصویر' }));
    await screen.findByText('network response lost');
    expect(api.edit).toHaveBeenCalledWith('original-image', 'پس‌زمینه تصویر را روشن‌تر کن', '1:1', expect.any(String));
    expect(api.start).not.toHaveBeenCalled();
  });

  it('blocks a missing restored edit source until the user explicitly starts a fresh request', async () => {
    sessionStorage.setItem(imageStudioKeyFor('studio-test-user'), JSON.stringify({ tab: 'create', prompt: 'پس‌زمینه تصویر را روشن‌تر کن', ratio: '1:1', editSourceId: 'missing-image' }));
    const { container } = render(<ImageStudio onBack={vi.fn()} />);
    await screen.findByText('تصویر مبدا ویرایش در دسترس نیست');
    fireEvent.submit(container.querySelector('form')!);
    expect(api.start).not.toHaveBeenCalled();
    expect(api.edit).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'ساخت تصویر' })).toBeDisabled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'شروع درخواست تازه' }));
    expect(screen.getByRole('textbox', { name: /چی توی ذهنت داری/ })).toHaveValue('');
    expect(api.start).not.toHaveBeenCalled();
  });

  it('requires the reference again when explicitly retrying a failed edit instead of changing to generation', async () => {
    sessionStorage.setItem(imageStudioKeyFor('studio-test-user'), JSON.stringify({ tab: 'gallery', prompt: '', ratio: '1:1', editSourceId: null }));
    api.list.mockResolvedValue({ items: [{ id: 'failed-edit', taskId: 'failed-edit', status: 'ERROR', operation: 'edit', originalPrompt: 'پس‌زمینه تصویر را روشن‌تر کن', refinedPrompt: 'پس‌زمینه تصویر را روشن‌تر کن', aspectRatio: '1:1', createdAt: '2026-10-28', updatedAt: '2026-10-28' }], nextCursor: null });
    const { container } = render(<ImageStudio onBack={vi.fn()} />);
    const retry = await screen.findByRole('button', { name: /آماده‌سازی درخواست تازه/ });
    retry.focus();
    await userEvent.setup().keyboard('{Enter}');
    expect(screen.getByText('برای درخواست تازهٔ ویرایش، تصویر مرجع را دوباره انتخاب کن.')).toBeInTheDocument();
    fireEvent.submit(container.querySelector('form')!);
    expect(api.start).not.toHaveBeenCalled();
    expect(api.edit).not.toHaveBeenCalled();
    expect(api.fromImages).not.toHaveBeenCalled();
  });

  it('replays a lost acknowledgement with the same key after refresh and shows the returned terminal job', async () => {
    const user = userEvent.setup();
    api.start.mockRejectedValueOnce(new Error('network response lost'));
    let view = render(<ImageStudio onBack={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'ساخت تصویر' }));
    await screen.findByText('network response lost');
    const firstKey = api.start.mock.calls[0][1].idempotencyKey;
    expect(readPendingImageStudioOperations()[0].key).toBe(firstKey);
    view.unmount();
    view = render(<ImageStudio onBack={vi.fn()} />);
    expect(api.start).toHaveBeenCalledTimes(1);
    await screen.findByRole('button', { name: 'بررسی و ادامهٔ همین درخواست' });
    api.start.mockResolvedValueOnce({ taskId: 'already-created-job', status: 'ERROR', reused: true, error: 'provider failed' });
    await user.click(screen.getByRole('button', { name: 'بررسی و ادامهٔ همین درخواست' }));
    await screen.findByText('ساخت تصویر ناموفق بود');
    expect(api.start.mock.calls[1][1].idempotencyKey).toBe(firstKey);
    expect(readPendingImageStudioOperations()).toEqual([]);
    expect(api.start).toHaveBeenCalledTimes(2);
    expect(view.container.querySelector('.image-card.error')).not.toBeNull();
  });

  it('creates a new identity only for a changed payload and retains the unknown original operation', async () => {
    api.start.mockRejectedValue(new Error('network response lost'));
    const user = userEvent.setup();
    render(<ImageStudio onBack={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'ساخت تصویر' }));
    await screen.findByText('network response lost');
    const firstKey = api.start.mock.calls[0][1].idempotencyKey;
    fireEvent.change(screen.getByRole('textbox', { name: /چی توی ذهنت داری/ }), { target: { value: 'تصویر یک شهر جنگلی در نور ملایم' } });
    await screen.findByRole('button', { name: 'ساخت تصویر' });
    await user.click(screen.getByRole('button', { name: 'ساخت تصویر' }));
    await waitFor(() => expect(api.start).toHaveBeenCalledTimes(2));
    expect(api.start.mock.calls[1][1].idempotencyKey).not.toBe(firstKey);
    expect(readPendingImageStudioOperations()).toHaveLength(2);
  });

  it('prevents overlapping clicks before asynchronous fingerprinting and network acknowledgement finish', async () => {
    let reject!: (error: Error) => void;
    api.start.mockImplementation(() => new Promise((_resolve, fail) => { reject = fail; }));
    const { container } = render(<ImageStudio onBack={vi.fn()} />);
    const form = container.querySelector('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(api.start).toHaveBeenCalledTimes(1));
    reject(new Error('network response lost'));
    await screen.findByText('network response lost');
    expect(readPendingImageStudioOperations()).toHaveLength(1);
  });
});
