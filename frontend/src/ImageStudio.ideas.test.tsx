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

  it('toggles quick style presets cleanly in the prompt without auto-submitting', async () => {
    const user = userEvent.setup();
    render(<ImageStudio onBack={vi.fn()} />);
    const textbox = screen.getByRole('textbox', { name: /چی توی ذهنت داری/ });
    await user.type(textbox, 'یک فیل صورتی');

    const watercolor = screen.getByRole('button', { name: 'آبرنگی' });
    const clay = screen.getByRole('button', { name: 'خمیری' });

    await user.click(watercolor);
    expect(watercolor).toHaveAttribute('aria-pressed', 'true');
    expect(textbox).toHaveValue('یک فیل صورتی، با رنگ‌های آبرنگی لطیف');

    await user.click(clay);
    expect(watercolor).toHaveAttribute('aria-pressed', 'false');
    expect(clay).toHaveAttribute('aria-pressed', 'true');
    expect(textbox).toHaveValue('یک فیل صورتی، شبیه عروسک خمیری دست‌ساز');

    await user.click(clay);
    expect(clay).toHaveAttribute('aria-pressed', 'false');
    expect(textbox).toHaveValue('یک فیل صورتی');
    expect(api.start).not.toHaveBeenCalled();
  });

  it('requires a subject when only a style chip is chosen, and clears the prompt with one tap', async () => {
    const user = userEvent.setup();
    render(<ImageStudio onBack={vi.fn()} />);

    const submit = screen.getByRole('button', { name: 'ساخت تصویر' });
    const watercolor = screen.getByRole('button', { name: 'آبرنگی' });
    const textbox = screen.getByRole('textbox', { name: /چی توی ذهنت داری/ });

    await user.click(watercolor);
    expect(watercolor).toHaveAttribute('aria-pressed', 'true');
    expect(submit).toBeDisabled();
    expect(screen.getByText('حالا موضوع تصویرت رو هم بنویس تا با این سبک بسازیم.')).toBeInTheDocument();

    await user.type(textbox, 'یک خانه جنگلی کوچک');
    expect(submit).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'پاک کردن متن' }));
    expect(textbox).toHaveValue('');
    expect(submit).toBeDisabled();
  });

  it('fills the prompt when tapping a visual inspiration card without auto-submitting', async () => {
    const user = userEvent.setup();
    render(<ImageStudio onBack={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /روباه و بالن شبانه/ }));
    expect(screen.getByRole('textbox', { name: /چی توی ذهنت داری/ })).toHaveValue(
      'یک روباه کوچولوی مهربان روی تپه سبز که به یک بالن بنفش درخشان در آسمان پرستاره نگاه می‌کند، به سبک انیمیشن سه‌بعدی براق'
    );
    expect(screen.getByRole('button', { name: 'ساخت تصویر' })).toBeEnabled();
    expect(api.start).not.toHaveBeenCalled();
  });
});
