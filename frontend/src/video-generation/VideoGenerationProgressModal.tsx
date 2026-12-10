import { useEffect, useRef } from 'react';
import Icon from '../components/Icon';
import GenerationStepper from '../components/generation/GenerationStepper';
import type { GenerationStepperState } from '../components/generation/GenerationStepper';
import { statusLabel } from './video-generation.constants';
import type { VideoGenerationDetail } from './video-generation.types';
import VideoGenerationStatus from './VideoGenerationStatus';
import { formatElapsed, normalizeVideoStatus } from './video-generation.utils';
import '../components/generation/GenerationProgressDialog.css';

const VIDEO_PROGRESS_STEPS = [
  { id: 'submitted', label: 'ثبت شد' },
  { id: 'queued', label: 'توی صف' },
  { id: 'processing', label: 'در حال ساخت' },
  { id: 'storing', label: 'آماده‌سازی' },
  { id: 'ready', label: 'آماده است' }
] as const;

type ProgressPresentation = {
  currentStep: number;
  state: GenerationStepperState;
  title: string;
  description: string;
};

export function getVideoProgressPresentation(status: string): ProgressPresentation {
  switch (normalizeVideoStatus(status)) {
    case 'succeeded':
      return { currentStep: 4, state: 'success', title: 'ویدیو آماده است', description: 'ویدیوت ساخته شد و آماده‌ی دیدنه.' };
    case 'storing':
      return { currentStep: 3, state: 'active', title: 'تقریباً آماده‌ست', description: 'ساخت تموم شده و داریم فایلش رو آماده می‌کنیم.' };
    case 'processing':
      return { currentStep: 2, state: 'active', title: 'داریم ویدیوت رو می‌سازیم', description: 'ساخت ویدیو چند دقیقه طول می‌کشه.' };
    case 'failed':
      return { currentStep: 2, state: 'error', title: 'ساخت ویدیو ناموفق بود', description: 'یه مشکلی پیش اومد. می‌تونی دوباره امتحان کنی.' };
    case 'cancelled':
      return { currentStep: 2, state: 'error', title: 'ساخت ویدیو لغو شد', description: 'این درخواست دیگه ادامه پیدا نمی‌کنه؛ می‌تونی دوباره بسازی.' };
    case 'expired':
      return { currentStep: 2, state: 'error', title: 'زمان ساخت تموم شد', description: 'ساخت بیشتر از حد معمول طول کشید. دوباره امتحان کن.' };
    case 'provider_status_unknown':
      return { currentStep: 2, state: 'warning', title: 'وضعیت ساخت در حال بررسیه', description: 'هنوز جواب قطعی نگرفتیم؛ چند لحظه بعد دوباره بررسی می‌شه.' };
    case 'unknown':
      return { currentStep: 1, state: 'warning', title: 'وضعیت ساخت در حال بررسیه', description: 'هنوز وضعیت دقیق درخواست مشخص نیست.' };
    case 'queued':
    case 'routing':
    case 'submitting':
    case 'submitted':
    default:
      return { currentStep: 1, state: 'active', title: 'درخواستت ثبت شد', description: 'توی صف ساخته و به‌زودی شروع می‌شه.' };
  }
}

type Props = {
  generation: VideoGenerationDetail;
  onClose: () => void;
  onView: () => void;
  onBackToForm: () => void;
};

function getGenerationError(generation: VideoGenerationDetail) {
  return generation.safe_error_message || generation.safeErrorMessage || '';
}

export default function VideoGenerationProgressModal({ generation, onClose, onView, onBackToForm }: Props) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const presentation = getVideoProgressPresentation(generation.status);
  const normalizedStatus = normalizeVideoStatus(generation.status);
  const terminal = ['succeeded', 'failed', 'cancelled', 'expired'].includes(normalizedStatus);
  const errorMessage = getGenerationError(generation);

  useEffect(() => {
    const previousActiveElement = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousActiveElement?.focus?.();
    };
  }, [onClose]);

  const icon = presentation.state === 'success' ? 'check-circle' : presentation.state === 'error' ? 'alert-triangle' : presentation.state === 'warning' ? 'info-circle' : 'spinner';
  const failed = ['failed', 'cancelled', 'expired'].includes(normalizedStatus);

  return <div className="generation-progress__backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={dialogRef} className={`generation-progress is-${presentation.state}`} role="dialog" aria-modal="true" aria-labelledby="video-progress-title" aria-describedby="video-progress-description" dir="rtl">
      <button ref={closeButtonRef} type="button" className="generation-progress__close" onClick={onClose} aria-label="بستن وضعیت ساخت" title="بستن">
        <Icon name="x-close" size={20} aria-hidden="true" />
      </button>

      <div className="generation-progress__hero">
        <span className="generation-progress__icon" aria-hidden="true"><Icon name={icon} size={30} className={icon === 'spinner' ? 'generation-progress__spin' : undefined} /></span>
        <h2 id="video-progress-title">{presentation.title}</h2>
        <p id="video-progress-description" aria-live="polite">{presentation.description}</p>
        <span className="generation-progress__chips">
          <VideoGenerationStatus status={generation.status} live />
          {!terminal ? <span className="generation-progress__elapsed"><Icon name="clock" size={14} aria-hidden="true" />{formatElapsed(generation.created_at)}</span> : null}
        </span>
      </div>

      <section className="generation-progress__steps" aria-label="روند ساخت ویدیو">
        <GenerationStepper compact steps={VIDEO_PROGRESS_STEPS} currentStep={presentation.currentStep} state={presentation.state} ariaLabel="مراحل واقعی ساخت ویدیو" className="generation-progress__stepper" />
      </section>

      {errorMessage ? <div className="generation-progress__error" role="alert"><Icon name="alert-triangle" size={18} aria-hidden="true" /><div><strong>{statusLabel[normalizedStatus] || 'خطای ساخت ویدیو'}</strong><span>{errorMessage}</span></div></div> : null}

      {!terminal && presentation.state !== 'warning' ? <p className="generation-progress__hint"><Icon name="info-circle" size={16} aria-hidden="true" />می‌تونی این پنجره رو ببندی؛ ساخت ادامه پیدا می‌کنه و نتیجه توی «ویدیوهای من» میاد.</p> : null}

      <footer className="generation-progress__actions">
        {normalizedStatus === 'succeeded' ? <button type="button" className="generation-progress__primary" onClick={onView}><Icon name="studio-video" size={18} aria-hidden="true" />مشاهده ویدیو</button> : null}
        {failed ? <button type="button" className="generation-progress__primary" onClick={onBackToForm}><Icon name="retry" size={18} aria-hidden="true" />دوباره بساز</button> : null}
        <button type="button" className={normalizedStatus === 'succeeded' || failed ? 'generation-progress__secondary' : 'generation-progress__primary'} onClick={onClose}>{normalizedStatus === 'succeeded' || failed ? 'بستن' : 'باشه'}</button>
      </footer>
    </div>
  </div>;
}
