import Icon from '../components/Icon';
import type { VideoGenerationListItem } from './video-generation.types';
import { formatVideoDate, isTerminalVideoStatus, promptPreview } from './video-generation.utils';
import VideoGenerationStatus from './VideoGenerationStatus';
import { videoRatioLabel } from './VideoGenerationForm';

type Props = {
  error: string;
  items: VideoGenerationListItem[];
  loading: boolean;
  onRetry: () => void;
  onSelect: (id: string) => void;
  onCreate: () => void;
};

const faNumber = (value: number | string) => Number(value).toLocaleString('fa-IR');
const FAILED = new Set(['failed', 'cancelled', 'expired', 'provider_status_unknown']);
// Prompts from the storyboard tool can start with Markdown ("# Title", "**…**").
const cleanTitle = (text: string | undefined) => promptPreview(text).replace(/^[#>*\-\s]+/, '').replace(/\*\*|__|`/g, '').trim() || promptPreview(text);

export default function VideoGenerationGallery({ error, items, loading, onRetry, onSelect, onCreate }: Props) {
  const readyCount = items.filter((item) => item.status === 'succeeded').length;
  return <section className="video-gallery" aria-labelledby="video-gallery-title">
    <header className="video-gallery__head">
      <div className="video-gallery__title"><h2 id="video-gallery-title">ویدیوهای من</h2>{readyCount > 0 && <span className="video-gallery__count">{faNumber(readyCount)} ویدیو</span>}</div>
      <button type="button" className="video-gallery__refresh" onClick={onRetry} disabled={loading} aria-label="دریافت دوباره" title="دریافت دوباره">
        <Icon name="retry" size={18} className={loading ? 'video-studio__spin' : undefined} aria-hidden="true" />
      </button>
    </header>
    {error ? <div className="video-gallery__error" role="alert">
      <Icon name="alert-triangle" size={18} aria-hidden="true" /><p>{error}</p>
      <button type="button" onClick={onRetry}>تلاش دوباره</button>
    </div> : loading && !items.length ? <div className="video-gallery__grid" aria-label="در حال دریافت ویدیوها" role="status">
      {Array.from({ length: 6 }).map((_, index) => <div className="video-card is-skeleton" key={index} aria-hidden="true"><span className="video-card__visual" /><span className="video-card__line" /><span className="video-card__line is-short" /></div>)}
    </div> : items.length ? <div className="video-gallery__grid">
      {items.map((item) => {
        const running = !isTerminalVideoStatus(item.status);
        const failed = FAILED.has(String(item.status));
        const meta = [item.duration ? `${faNumber(item.duration)} ثانیه` : '', item.aspect_ratio ? videoRatioLabel(item.aspect_ratio) : ''].filter(Boolean).join(' · ');
        return <button key={item.id} type="button" className={`video-card${running ? ' is-running' : ''}${failed ? ' is-failed' : ''}`} onClick={() => onSelect(item.id)}>
          <span className="video-card__visual" aria-hidden="true">
            <span className="video-card__play"><Icon name={running ? 'spinner' : failed ? 'alert-triangle' : 'studio-video'} size={22} className={running ? 'video-studio__spin' : undefined} /></span>
          </span>
          <span className="video-card__body">
            <strong className="video-card__prompt">{cleanTitle(item.prompt)}</strong>
            <span className="video-card__meta"><VideoGenerationStatus status={item.status} /></span>
            <span className="video-card__meta">{meta}{meta ? ' · ' : ''}<time dateTime={item.created_at}>{formatVideoDate(item.created_at)}</time></span>
          </span>
        </button>;
      })}
    </div> : <div className="video-gallery__empty">
      <span className="video-gallery__empty-icon" aria-hidden="true"><Icon name="studio-video" size={28} /></span>
      <strong>هنوز ویدیویی نساختی</strong>
      <p>اولین ایده‌ات رو بنویس تا ویدیوش اینجا بیاد.</p>
      <button type="button" className="video-studio__submit" onClick={onCreate}><span className="video-studio__submit-main"><Icon name="sparkle" size={18} aria-hidden="true" /><span>اولین ویدیوت رو بساز</span></span></button>
    </div>}
  </section>;
}
