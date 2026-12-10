import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { videoOptions } from '../test/fixtures/video-generation';
import VideoGenerationForm from './VideoGenerationForm';

const capability = { allowedAspectRatios:['9:16','16:9','1:1'],allowedDurations:Array.from({length:10},(_,index)=>String(index+6)),allowedQualities:[],allowedResolutions:['480p'],maxPromptLength:40 };
const props = (overrides: Partial<React.ComponentProps<typeof VideoGenerationForm>> = {}): React.ComponentProps<typeof VideoGenerationForm> => ({
  capability, profiles: videoOptions.promptProfiles, styleKey:'cinematic', setStyleKey:vi.fn(), featureEnabled:true, loading:false, error:'', onRetry:vi.fn(),
  prompt:'', setPrompt:vi.fn(), aspectRatio:'9:16', setAspectRatio:vi.fn(), duration:'6', setDuration:vi.fn(),
  inputMedia:null, inputMediaFileName:'', inputMediaPreviewUrl:'', imageInputAvailable:true, mediaUploading:false, mediaError:'', onMediaSelect:vi.fn(), onMediaRemove:vi.fn(),
  submitting:false, totalPriceLabel:'', onOpenIdeas:vi.fn(), onReview:vi.fn(), ...overrides
});

describe('VideoGenerationForm', () => {
  it('renders loading, retry, and unavailable states', () => {
    const retry = vi.fn();
    const { rerender } = render(<VideoGenerationForm {...props({ loading:true, onRetry:retry })} />);
    expect(screen.getByRole('status')).toHaveTextContent('تنظیمات معتبر');
    rerender(<VideoGenerationForm {...props({ error:'خطای امن', onRetry:retry })} />);
    fireEvent.click(screen.getByRole('button', { name:'دریافت دوباره' }));
    expect(retry).toHaveBeenCalledOnce();
    rerender(<VideoGenerationForm {...props({ capability:null })} />);
    expect(screen.getByText(/ساخت ویدیو از متن فعلاً/)).toBeInTheDocument();
  });

  it('opens the review only for a valid idea and shows the total price on the button', async () => {
    const user = userEvent.setup(); const onReview = vi.fn();
    const { rerender } = render(<VideoGenerationForm {...props({ onReview })} />);
    expect(screen.getByRole('button', { name:'ساخت ویدیو' })).toBeDisabled();
    rerender(<VideoGenerationForm {...props({ onReview, prompt:'یک روباه در جنگل', totalPriceLabel:'۴٫۸ نوآ' })} />);
    expect(screen.getByText('۴٫۸ نوآ')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name:'ساخت ویدیو' }));
    expect(onReview).toHaveBeenCalledOnce();
    rerender(<VideoGenerationForm {...props({ onReview, prompt:'x'.repeat(41) })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('خیلی بلنده');
    expect(screen.getByRole('button', { name:'ساخت ویدیو' })).toBeDisabled();
  });

  it('offers the two public styles, ratios and a 6-to-15 second duration without model names', () => {
    const setStyleKey = vi.fn(); const setAspectRatio = vi.fn(); const setDuration = vi.fn();
    render(<VideoGenerationForm {...props({ setStyleKey, setAspectRatio, setDuration, prompt:'ایده معتبر' })} />);
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    fireEvent.click(screen.getByRole('radio', { name:/انیمیشنی/ }));
    expect(setStyleKey).toHaveBeenCalledWith('animation');
    fireEvent.click(screen.getByRole('button', { name:'نسبت افقی 16:9' }));
    expect(setAspectRatio).toHaveBeenCalledWith('16:9');
    const slider = screen.getByRole('slider', { name:'مدت ویدیو به ثانیه' });
    expect(slider).toHaveAttribute('min', '6'); expect(slider).toHaveAttribute('max', '15');
    fireEvent.change(slider, { target:{ value:'9' } });
    expect(setDuration).toHaveBeenCalledWith('9');
    expect(screen.queryByText(/bananaai|metis|grok|model|مدل/i)).not.toBeInTheDocument();
  });

  it('opens the idea builder', async () => {
    const user = userEvent.setup(); const onOpenIdeas = vi.fn();
    render(<VideoGenerationForm {...props({ onOpenIdeas })} />);
    await user.click(screen.getByRole('button', { name:'ایده بده' }));
    expect(onOpenIdeas).toHaveBeenCalledOnce();
  });

  it('passes an accepted image to the upload handler and shows it as the start frame', async () => {
    const user = userEvent.setup(); const onMediaSelect = vi.fn(); const onMediaRemove = vi.fn();
    const { rerender } = render(<VideoGenerationForm {...props({ prompt:'ایده معتبر', onMediaSelect })} />);
    expect(screen.getByRole('button', { name:'افزودن تصویر مرجع' })).toBeInTheDocument();
    const file = new File(['image'], 'start.png', { type:'image/png' });
    await user.upload(screen.getByLabelText('انتخاب تصویر مرجع برای ساخت ویدیو'), file);
    expect(onMediaSelect).toHaveBeenCalledWith(file);
    rerender(<VideoGenerationForm {...props({ prompt:'ایده معتبر', onMediaRemove, inputMedia:{ mediaId:'media-1', mimeType:'image/png', sizeBytes:5 }, inputMediaFileName:'start.png', inputMediaPreviewUrl:'blob:preview' })} />);
    expect(screen.getByText('تصویر مرجع آماده است')).toBeInTheDocument();
    expect(screen.getByRole('img', { name:'تصویر شروع ویدیو' })).toHaveAttribute('src', 'blob:preview');
    await user.click(screen.getByRole('button', { name:'حذف تصویر مرجع' }));
    expect(onMediaRemove).toHaveBeenCalledOnce();
    rerender(<VideoGenerationForm {...props({ imageInputAvailable:false })} />);
    expect(screen.getByRole('button', { name:'افزودن تصویر مرجع' })).toBeDisabled();
  });
});
