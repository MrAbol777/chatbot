import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ImageStudio from './ImageStudio';
import { setActiveStorageUser } from './accountScope';

const api = vi.hoisted(() => ({ start: vi.fn(), list: vi.fn() }));
vi.mock('./services/imageGeneration', () => ({
  listGalleryImages: api.list, startImageGeneration: api.start, startImageEdit: vi.fn(),
  fetchProtectedImageBlobUrl: vi.fn(), getImageGenerationStatus: vi.fn(), deleteGalleryImage: vi.fn()
}));
vi.mock('./services/imageToImage', () => ({ listImageToImageJobs: vi.fn(async () => []), startImageToImage: vi.fn(), getImageToImageJob: vi.fn() }));
vi.mock('./noa/noa.service', () => ({ fetchNoaPublicConfig: vi.fn(async () => ({ pricingConfigs: [] })) }));
vi.mock('./ImageGenerationProgressModal', () => ({ default: () => null }));

beforeEach(() => {
  sessionStorage.clear();
  setActiveStorageUser('studio-test-user');
  vi.clearAllMocks();
  api.list.mockResolvedValue({ items: [], nextCursor: null });
});

describe('Image Studio idea builder', () => {
  it('builds an idea from the chosen pieces and writes it into the prompt without submitting', async () => {
    const user = userEvent.setup();
    render(<ImageStudio onBack={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'ایده بده' }));
    const dialog = screen.getByRole('dialog', { name: 'ایده‌ساز' });
    expect(dialog).toBeInTheDocument();

    // Each choice fills its blank and moves on to the next one.
    await user.click(screen.getByRole('button', { name: 'یه ربات بامزه' }));
    await user.click(screen.getByRole('button', { name: 'داره گل می‌کاره' }));
    await user.click(screen.getByRole('button', { name: 'روی ماه' }));
    await user.click(screen.getByRole('button', { name: 'به سبک کارتونی' }));
    // Tapping a blank in the sentence reopens its options.
    await user.click(screen.getByRole('button', { name: 'کجاست؟ روی ماه' }));
    await user.click(screen.getByRole('button', { name: 'کنار دریا' }));
    await user.click(screen.getByRole('button', { name: 'همینو بنویس' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /چی توی ذهنت داری/ })).toHaveValue('یه ربات بامزه که داره گل می‌کاره، کنار دریا، به سبک کارتونی');
    expect(api.start).not.toHaveBeenCalled();
  });

  it('closes without touching what the child already wrote', async () => {
    const user = userEvent.setup();
    render(<ImageStudio onBack={vi.fn()} />);
    const textbox = screen.getByRole('textbox', { name: /چی توی ذهنت داری/ });
    await user.type(textbox, 'یه درخت بزرگ پر از سیب');

    await user.click(screen.getByRole('button', { name: 'ایده بده' }));
    await user.click(screen.getByRole('button', { name: 'بستن ایده‌ساز' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(textbox).toHaveValue('یه درخت بزرگ پر از سیب');
  });
});
