import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ImageStudio from './ImageStudio';
import { setActiveStorageUser } from './accountScope';
import { stageImageStudioDraft } from './services/imageStudioHandoff';
import type { ImageStudioHandoff } from './types';

const api = vi.hoisted(() => ({
  start: vi.fn(), edit: vi.fn(), fromImages: vi.fn(), list: vi.fn(), refs: vi.fn()
}));
vi.mock('./services/imageGeneration', () => ({
  listGalleryImages: api.list, startImageGeneration: api.start, startImageEdit: api.edit,
  fetchProtectedImageBlobUrl: api.refs, getImageGenerationStatus: vi.fn(), deleteGalleryImage: vi.fn()
}));
vi.mock('./services/imageToImage', () => ({ listImageToImageJobs: vi.fn(async () => []), startImageToImage: api.fromImages, getImageToImageJob: vi.fn() }));
vi.mock('./noa/noa.service', () => ({ fetchNoaPublicConfig: vi.fn(async () => ({ pricingConfigs: [] })) }));
vi.mock('./ImageGenerationProgressModal', () => ({ default: () => null }));

const draft: ImageStudioHandoff = {
  version: 1, prompt: 'تصویر شماتیک مدار سنسور تشخیص خط برای ربات مسیریاب', mode: 'generate',
  referenceImageUrls: [], technical: true, sourceConversationId: 'robot-conversation', sourceMessageId: 'robot-message'
};

beforeEach(() => {
  sessionStorage.clear();
  setActiveStorageUser('studio-test-user');
  vi.clearAllMocks();
  api.list.mockResolvedValue({ items: [], nextCursor: null });
});

describe('chat to Image Studio draft', () => {
  it('opens manual fallback without an invented subject and waits for the user to write a request', async () => {
    stageImageStudioDraft({ ...draft, prompt: '', manual: true });
    render(<ImageStudio onBack={vi.fn()} />);
    expect(screen.getByText('درخواست تصویرت را کامل بنویس')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /چی توی ذهنت داری/ })).toHaveValue('');
    expect(screen.getByRole('button', { name: 'ساخت تصویر' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: /چی توی ذهنت داری/ }), { target: { value: 'تصویر یک قلعهٔ برفی' } });
    expect(screen.getByRole('button', { name: 'ساخت تصویر' })).toBeEnabled();
    expect(api.start).not.toHaveBeenCalled();
  });
  it('opens an editable draft without any generation; submits only after the explicit action', async () => {
    stageImageStudioDraft(draft);
    const user = userEvent.setup();
    const view = render(<ImageStudio onBack={vi.fn()} />);
    const input = screen.getByRole('textbox', { name: /چی توی ذهنت داری/ });
    expect(input).toHaveValue(draft.prompt);
    expect(input).toHaveFocus();
    expect(screen.getByRole('region', { name: 'درخواست منتقل‌شده از گفتگو' })).toBeInTheDocument();
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    expect(api.start).not.toHaveBeenCalled();
    expect(api.edit).not.toHaveBeenCalled();
    expect(api.fromImages).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: `${draft.prompt}، پس‌زمینه سفید` } });
    api.start.mockRejectedValue(new Error('test: stop before provider'));
    await user.click(screen.getByRole('button', { name: 'ساخت تصویر' }));
    expect(api.start).toHaveBeenCalledWith(`${draft.prompt}، پس‌زمینه سفید`, expect.objectContaining({ conversationId: 'robot-conversation' }));
    await screen.findByText('test: stop before provider');
    view.unmount();
    render(<ImageStudio onBack={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: /چی توی ذهنت داری/ })).toHaveValue(`${draft.prompt}، پس‌زمینه سفید`);
    expect(api.start).toHaveBeenCalledTimes(1);
  });

  it('never generates a new image when an edit reference fails to load', async () => {
    api.refs.mockRejectedValue(new Error('reference unavailable'));
    stageImageStudioDraft({ ...draft, mode: 'edit', referenceImageUrls: ['/api/images/serve/121'] });
    const { container } = render(<ImageStudio onBack={vi.fn()} />);
    await screen.findByText(/تصویر مرجع از گفتگو بارگذاری نشد/);
    const submit = screen.getByRole('button', { name: 'ساخت تصویر' });
    expect(submit).toBeDisabled();
    fireEvent.submit(container.querySelector('form')!);
    expect(api.start).not.toHaveBeenCalled();
    expect(api.edit).not.toHaveBeenCalled();
    expect(api.fromImages).not.toHaveBeenCalled();
  });
});
