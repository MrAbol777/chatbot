import { useEffect, useRef } from 'react';
import Icon from './components/Icon';
import GenerationStepper from './components/generation/GenerationStepper';
import type { GenerationStepperState } from './components/generation/GenerationStepper';
import type { GalleryImage, ImageTaskStatus } from './services/imageGeneration';
import './components/generation/GenerationProgressDialog.css';

const IMAGE_PROGRESS_STEPS = [
  { id: 'submitted', label: 'ثبت شد' },
  { id: 'queued', label: 'توی صف' },
  { id: 'processing', label: 'در حال کشیدن' },
  { id: 'ready', label: 'آماده است' }
] as const;

type ImageProgressPresentation = {
  currentStep: number;
  state: GenerationStepperState;
  title: string;
  description: string;
};

export function getImageProgressPresentation(status: ImageTaskStatus): ImageProgressPresentation {
  switch (status) {
    case 'COMPLETED':
      return { currentStep: 3, state: 'success', title: 'تصویر آماده است', description: 'تصویرت ساخته شد و آماده‌ی دیدنه.' };
    case 'ERROR':
      return { currentStep: 2, state: 'error', title: 'ساخت تصویر ناموفق بود', description: 'یه مشکلی پیش اومد. می‌تونی دوباره امتحان کنی.' };
    case 'RUNNING':
      return { currentStep: 2, state: 'active', title: 'دارم تصویرت رو می‌کشم...', description: 'چند لحظه صبر کن؛ داره جزئیاتش کامل می‌شه.' };
    case 'WAITING':
      return { currentStep: 1, state: 'active', title: 'توی صف ساختی...', description: 'درخواستت ثبت شده و به‌زودی ساختش شروع می‌شه.' };
    case 'QUEUE':
    default:
      return { currentStep: 1, state: 'active', title: 'دارم ایده‌ات رو آماده می‌کنم...', description: 'درخواستت ثبت شد؛ الان شروع می‌کنیم.' };
  }
}

function formatImageElapsed(createdAt: string) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 1000));
  return seconds < 60 ? 'کمتر از یک دقیقه' : `${Math.floor(seconds / 60).toLocaleString('fa-IR')} دقیقه`;
}

type Props = {
  item: GalleryImage;
  onClose: () => void;
  onView: () => void;
  onRetry: () => void;
};

export default function ImageGenerationProgressModal({ item, onClose, onView, onRetry }: Props) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const presentation = getImageProgressPresentation(item.status);
  const terminal = item.status === 'COMPLETED' || item.status === 'ERROR';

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

  const icon = presentation.state === 'success' ? 'check-circle' : presentation.state === 'error' ? 'alert-triangle' : 'spinner';

  return <div className="generation-progress__backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={dialogRef} className={`generation-progress is-${presentation.state}`} role="dialog" aria-modal="true" aria-labelledby="image-progress-title" aria-describedby="image-progress-description" dir="rtl">
      <button ref={closeButtonRef} type="button" className="generation-progress__close" onClick={onClose} aria-label="بستن وضعیت ساخت" title="بستن">
        <Icon name="x-close" size={20} aria-hidden="true" />
      </button>

      <div className="generation-progress__hero">
        <span className="generation-progress__icon" aria-hidden="true"><Icon name={icon} size={30} className={icon === 'spinner' ? 'generation-progress__spin' : undefined} /></span>
        <h2 id="image-progress-title">{presentation.title}</h2>
        <p id="image-progress-description" aria-live="polite">{presentation.description}</p>
        {!terminal ? <span className="generation-progress__chips"><span className="generation-progress__elapsed"><Icon name="clock" size={14} aria-hidden="true" />{formatImageElapsed(item.createdAt)}</span></span> : null}
      </div>

      <section className="generation-progress__steps" aria-label="روند ساخت تصویر">
        <GenerationStepper compact steps={IMAGE_PROGRESS_STEPS} currentStep={presentation.currentStep} state={presentation.state} ariaLabel="مراحل واقعی ساخت تصویر" />
      </section>

      {item.error ? <div className="generation-progress__error" role="alert"><Icon name="alert-triangle" size={18} aria-hidden="true" /><div><strong>چی شد؟</strong><span>{item.error}</span></div></div> : null}
      {!terminal ? <p className="generation-progress__hint"><Icon name="info-circle" size={16} aria-hidden="true" />می‌تونی این پنجره رو ببندی؛ ساخت ادامه پیدا می‌کنه و تصویر توی «تصاویر من» میاد.</p> : null}

      <footer className="generation-progress__actions">
        {item.status === 'COMPLETED' ? <button type="button" className="generation-progress__primary" onClick={onView}><Icon name="zoom-in" size={18} aria-hidden="true" />مشاهده تصویر</button> : null}
        {item.status === 'ERROR' ? <button type="button" className="generation-progress__primary" onClick={onRetry}><Icon name="retry" size={18} aria-hidden="true" />تلاش دوباره</button> : null}
        <button type="button" className={terminal ? 'generation-progress__secondary' : 'generation-progress__primary'} onClick={onClose}>{terminal ? 'بستن' : 'باشه'}</button>
      </footer>
    </div>
  </div>;
}
