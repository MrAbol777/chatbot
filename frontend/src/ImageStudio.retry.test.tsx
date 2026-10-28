import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ImageStudio from './ImageStudio';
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
  vi.clearAllMocks();
  api.start.mockReset();
  api.list.mockResolvedValue({ items: [], nextCursor: null });
  stageImageStudioDraft({ version: 1, prompt: 'تصویر یک قلعه برفی در نور ملایم', mode: 'generate', referenceImageUrls: [], technical: false, sourceConversationId: 'conversation-1', sourceMessageId: 'message-1' });
});

describe('image submission recovery', () => {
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
