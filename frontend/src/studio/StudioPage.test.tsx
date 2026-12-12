import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StudioPage from './StudioPage';

const api = vi.hoisted(() => ({ images: vi.fn(), blob: vi.fn(), videos: vi.fn(), stories: vi.fn() }));
vi.mock('../services/imageGeneration', () => ({ listGalleryImages: api.images, fetchProtectedImageBlobUrl: api.blob }));
vi.mock('../video-generation/video-generation.service', () => ({ videoGenerationService: { listVideoGenerations: api.videos } }));
vi.mock('../story-maker/storyMaker.api', () => ({ listStoryWorkspaces: api.stories }));

const handlers = () => ({
  onBackToHome: vi.fn(), onOpenAnimation: vi.fn(), onOpenStory: vi.fn(), onOpenCharacters: vi.fn(), onOpenStoryboard: vi.fn(),
  onOpenImage: vi.fn(), onOpenVideo: vi.fn(), onOpenDirectVideo: vi.fn(), onOpenWallet: vi.fn(), onOpenStoryWorkspace: vi.fn()
});

beforeEach(() => {
  vi.clearAllMocks();
  api.images.mockResolvedValue({ items: [], nextCursor: null });
  api.videos.mockResolvedValue({ items: [] });
  api.stories.mockResolvedValue([]);
  api.blob.mockResolvedValue('blob:thumb');
});

describe('StudioPage', () => {
  it('opens each tool and shows the Noa balance that leads to the wallet', async () => {
    const user = userEvent.setup(); const props = handlers();
    render(<StudioPage {...props} walletBalance="12.5" />);
    await user.click(screen.getByRole('button', { name: 'تصویر بساز' }));
    await user.click(screen.getByRole('button', { name: 'ویدیو بساز' }));
    await user.click(screen.getByRole('button', { name: 'داستان بنویس' }));
    expect(props.onOpenImage).toHaveBeenCalledOnce();
    expect(props.onOpenVideo).toHaveBeenCalledOnce();
    expect(props.onOpenStory).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: /موجودی .* نوآ؛ رفتن به کیف پول/ }));
    expect(props.onOpenWallet).toHaveBeenCalledOnce();
  });

  it('hides the balance when there is none and the continue row when nothing was made yet', async () => {
    render(<StudioPage {...handlers()} />);
    await vi.waitFor(() => expect(api.stories).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /کیف پول/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'ادامه بده' })).not.toBeInTheDocument();
  });

  it('continues the latest image, video and story', async () => {
    const user = userEvent.setup(); const props = handlers();
    api.images.mockResolvedValue({ items: [
      { id: 'old', status: 'COMPLETED', imageUrl: '/api/images/old', originalPrompt: 'تصویر قدیمی', createdAt: '2026-12-01T10:00:00Z' },
      { id: 'new', status: 'COMPLETED', imageUrl: '/api/images/new', originalPrompt: 'گربه‌ی فضانورد', createdAt: '2026-12-09T10:00:00Z' }
    ], nextCursor: null });
    api.videos.mockResolvedValue({ items: [{ id: 'video-1', status: 'processing', prompt: 'روباه در جنگل', created_at: '2026-12-09T09:00:00Z' }] });
    api.stories.mockResolvedValue([{ id: 'story-1', title: 'روباه و ماه', idea: 'روباه', status: 'preview', createdAt: '2026-12-08T10:00:00Z', updatedAt: '2026-12-08T10:00:00Z' }]);
    render(<StudioPage {...props} />);

    const row = (await screen.findByRole('heading', { name: 'ادامه بده' })).parentElement!;
    expect(within(row).getByText('گربه‌ی فضانورد')).toBeInTheDocument();
    expect(within(row).getByText('در حال ساخت')).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: /روباه و ماه/ }));
    expect(props.onOpenStoryWorkspace).toHaveBeenCalledWith('story-1');
    await user.click(within(row).getByRole('button', { name: /گربه‌ی فضانورد/ }));
    expect(props.onOpenImage).toHaveBeenCalledOnce();
  });

  it('greets the child by first name, or asks the plain question without a name', () => {
    const { rerender } = render(<StudioPage {...handlers()} childName="  سارا  محمدی " />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('سلام، سارا امروز چی بسازیم؟');
    rerender(<StudioPage {...handlers()} childName="" />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('چی دوست داری بسازی؟');
    rerender(<StudioPage {...handlers()} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('چی دوست داری بسازی؟');
  });

  it('keeps the other cards when one source fails', async () => {
    api.images.mockRejectedValue(new Error('offline'));
    api.stories.mockResolvedValue([{ id: 'story-1', title: 'روباه و ماه', idea: 'روباه', status: 'completed', createdAt: '2026-12-08T10:00:00Z', updatedAt: '2026-12-08T10:00:00Z' }]);
    render(<StudioPage {...handlers()} />);
    const row = (await screen.findByRole('heading', { name: 'ادامه بده' })).parentElement!;
    expect(within(row).getAllByRole('button')).toHaveLength(1);
    expect(within(row).getByText('کامل')).toBeInTheDocument();
  });

  it('launches quick-start inspiration chips into the matching studio with seeded drafts', async () => {
    window.sessionStorage.clear();
    const user = userEvent.setup();
    const props = handlers();
    render(<StudioPage {...props} />);

    await user.click(screen.getByRole('button', { name: /گربه فضانورد روی ماه/ }));
    expect(props.onOpenImage).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: /پنگوئن اسکیت‌سوار روی ابرها/ }));
    expect(props.onOpenVideo).toHaveBeenCalledOnce();
    expect(window.sessionStorage.getItem('danoa:video-studio-state')).toContain('پنگوئن کوچولو');

    await user.click(screen.getByRole('button', { name: /اژدهای کوچولوی شجاع/ }));
    expect(props.onOpenStory).toHaveBeenCalledOnce();
    expect(window.sessionStorage.getItem('danoa:story-studio-seed')).toContain('اژدهای کوچولو');
  });
});
