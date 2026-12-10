import { useEffect, useRef, type ChangeEvent, type CSSProperties, type FormEvent } from 'react';
import { Button, InlineMessage } from '../design-system/components';
import Icon from '../components/Icon';
import type { VideoCapabilityOption, VideoInputMedia, VideoPromptProfile } from './video-generation.types';

type Props = {
  capability: VideoCapabilityOption | null;
  profiles: VideoPromptProfile[];
  styleKey: string;
  setStyleKey: (value: string) => void;
  featureEnabled?: boolean;
  loading: boolean;
  error: string;
  onRetry: () => void;
  prompt: string;
  setPrompt: (value: string) => void;
  aspectRatio: string;
  setAspectRatio: (value: string) => void;
  duration: string;
  setDuration: (value: string) => void;
  inputMedia: VideoInputMedia | null;
  inputMediaFileName: string;
  inputMediaPreviewUrl: string;
  imageInputAvailable: boolean;
  mediaUploading: boolean;
  mediaError: string;
  onMediaSelect: (file: File) => void;
  onMediaRemove: () => void;
  submitting: boolean;
  totalPriceLabel: string;
  onOpenIdeas: () => void;
  onReview: () => void;
};

const STYLE_HINTS: Record<string, string> = {
  cinematic: 'حرکت طبیعی و نور واقعی، مثل فیلم',
  animation: 'رنگی و پرانرژی، مثل کارتون'
};
export const videoRatioLabel = (ratio: string) => ratio === '16:9' ? 'افقی' : ratio === '9:16' ? 'عمودی' : 'مربع';
const faNumber = (value: number | string) => Number(value).toLocaleString('fa-IR');

export default function VideoGenerationForm(props: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const maxPromptLength = props.capability?.maxPromptLength;
  const trimmed = props.prompt.trim();
  const tooLong = maxPromptLength !== null && maxPromptLength !== undefined && props.prompt.length > maxPromptLength;
  const promptReady = trimmed.length >= 3 && !tooLong;
  const durationValues = [...new Set((props.capability?.allowedDurations || []).map(Number).filter(Number.isInteger))].sort((a, b) => a - b);
  const durationMin = durationValues[0] ?? 1;
  const durationMax = durationValues[durationValues.length - 1] ?? 15;
  const selectedDuration = Number(props.duration) || durationMin;
  const setDuration = (rawValue: string) => {
    const numericValue = Math.max(durationMin, Math.min(durationMax, Math.round(Number(rawValue))));
    if (durationValues.includes(numericValue)) props.setDuration(String(numericValue));
  };
  const selectMedia = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.currentTarget.value = '';
    if (file) props.onMediaSelect(file);
  };
  const submit = (event: FormEvent) => { event.preventDefault(); if (promptReady && !props.mediaUploading && !props.submitting) props.onReview(); };
  const hasImage = Boolean(props.inputMedia || props.mediaUploading || props.inputMediaPreviewUrl);

  useEffect(() => {
    const input = promptRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(Math.max(input.scrollHeight, 96), 240)}px`;
  }, [props.prompt]);

  if (props.loading) return <p className="video-studio__status" role="status"><Icon name="spinner" size={16} className="video-studio__spin" aria-hidden="true" />در حال دریافت تنظیمات معتبر…</p>;
  if (props.error) return <div className="video-studio__state"><p className="video-studio__error" role="alert">{props.error}</p><Button type="button" variant="secondary" onClick={props.onRetry}>دریافت دوباره</Button></div>;
  if (props.featureEnabled === false || !props.capability) return <InlineMessage variant="help" text="ساخت ویدیو از متن فعلاً توسط مدیر سامانه فعال نشده است." />;

  return <form className="video-studio__create" onSubmit={submit} noValidate aria-busy={props.submitting || props.mediaUploading}>
    <input ref={fileInputRef} className="video-studio__file-input" type="file" accept="image/jpeg,image/png,image/webp" onChange={selectMedia} disabled={!props.imageInputAvailable || props.mediaUploading || props.submitting} tabIndex={-1} aria-label="انتخاب تصویر مرجع برای ساخت ویدیو" />

    <div className="video-studio__composer">
      {hasImage && <div className="video-studio__refs">
        <figure className={`video-studio__ref${props.mediaUploading ? ' is-uploading' : ''}`}>
          {props.inputMediaPreviewUrl ? <img src={props.inputMediaPreviewUrl} alt="تصویر شروع ویدیو" /> : <Icon name="attach-image" size={22} aria-hidden="true" />}
          {props.mediaUploading ? <span className="video-studio__ref-loading" role="status" aria-label="در حال آپلود تصویر"><Icon name="spinner" size={18} className="video-studio__spin" aria-hidden="true" /></span> : <figcaption>شروع</figcaption>}
          <button type="button" onClick={props.onMediaRemove} aria-label="حذف تصویر مرجع" disabled={props.submitting}><Icon name="x-close" size={14} aria-hidden="true" /></button>
        </figure>
        <div className="video-studio__ref-copy">
          <strong>{props.mediaUploading ? 'در حال آماده‌سازی تصویر…' : 'تصویر مرجع آماده است'}</strong>
          <small title={props.inputMediaFileName}>ویدیو از همین قاب شروع می‌شه</small>
        </div>
      </div>}
      <label htmlFor="video-prompt" className="video-studio__sr-only">ایدهٔ ویدیو</label>
      <textarea ref={promptRef} id="video-prompt" value={props.prompt} onChange={(event) => props.setPrompt(event.target.value)} rows={3} disabled={props.submitting}
        placeholder={hasImage ? 'مثلاً: دوربین آروم نزدیک می‌شه و برگ‌ها توی باد تکون می‌خورن' : 'مثلاً: یه روباه کوچولو توی جنگل مه‌آلود قدم می‌زنه و دوربین آروم دنبالش می‌کنه'} />
      <div className="video-studio__composer-bar">
        <button type="button" className="video-studio__icon-btn" onClick={() => fileInputRef.current?.click()} disabled={!props.imageInputAvailable || props.mediaUploading || props.submitting} aria-label={hasImage ? 'تغییر تصویر مرجع' : 'افزودن تصویر مرجع'} title={props.imageInputAvailable ? 'افزودن عکس برای قاب اول' : 'ساخت ویدیو از عکس فعلاً در دسترس نیست'}>
          <Icon name="attach-image" size={20} aria-hidden="true" />
        </button>
        <button type="button" className="video-studio__idea-btn" onClick={props.onOpenIdeas} disabled={props.submitting} aria-haspopup="dialog" aria-label="ایده بده" title="ایده بده">
          <Icon name="lightbulb" size={20} aria-hidden="true" />
        </button>
        <div className="video-studio__segmented" role="group" aria-label="قاب ویدیو">
          {props.capability.allowedAspectRatios.map((ratio) => <button key={ratio} type="button" aria-pressed={props.aspectRatio === ratio} onClick={() => props.setAspectRatio(ratio)} aria-label={`نسبت ${videoRatioLabel(ratio)} ${ratio}`} title={videoRatioLabel(ratio)} disabled={props.submitting}>
            <i className={`video-studio__ratio-shape video-studio__ratio-shape--${ratio.replace(':', '-')}`} aria-hidden="true" />
            <span className="video-studio__segment-label" aria-hidden="true">{videoRatioLabel(ratio)}</span>
          </button>)}
        </div>
        <button type="submit" className="video-studio__submit" disabled={!promptReady || props.mediaUploading || props.submitting} aria-describedby={props.totalPriceLabel ? 'video-studio-price' : undefined}>
          <span className="video-studio__submit-main"><Icon name="sparkle" size={18} aria-hidden="true" /><span>ساخت ویدیو</span></span>
          {props.totalPriceLabel ? <small className="video-studio__submit-price" aria-hidden="true">{props.totalPriceLabel}</small> : null}
        </button>
        {props.totalPriceLabel ? <span id="video-studio-price" className="video-studio__sr-only">هزینه {props.totalPriceLabel}</span> : null}
      </div>
    </div>
    {tooLong ? <p className="video-studio__hint is-error" role="alert">متن خیلی بلنده؛ حداکثر {faNumber(maxPromptLength!)} حرف.</p>
      : props.mediaError ? <p className="video-studio__hint is-error" role="alert">{props.mediaError}</p>
        : hasImage ? <p className="video-studio__hint">بنویس توی ویدیو چه حرکتی اتفاق بیفته.</p>
          : trimmed.length > 0 && trimmed.length < 3 ? <p className="video-studio__hint">یه کم بیشتر توضیح بده.</p> : null}

    <div className="video-studio__options">
      <div className="video-studio__option">
        <span className="video-studio__option-label" id="video-style-label">سبک</span>
        <div className="video-studio__segmented video-studio__segmented--style" role="radiogroup" aria-labelledby="video-style-label">
          {props.profiles.map((profile) => <button key={profile.profileKey} type="button" role="radio" aria-checked={props.styleKey === profile.profileKey} onClick={() => props.setStyleKey(profile.profileKey)} title={STYLE_HINTS[profile.profileKey] || profile.publicDescription} disabled={props.submitting}>
            <Icon name={profile.profileKey === 'animation' ? 'sparkles' : 'studio-video'} size={16} aria-hidden="true" />{profile.displayName}
          </button>)}
        </div>
      </div>
      <div className="video-studio__option video-studio__option--duration">
        <label className="video-studio__option-label" htmlFor="video-duration-range">مدت</label>
        <input id="video-duration-range" type="range" min={durationMin} max={durationMax} step={1} value={selectedDuration} onChange={(event) => setDuration(event.target.value)} aria-label="مدت ویدیو به ثانیه" aria-valuetext={`${faNumber(selectedDuration)} ثانیه`} disabled={props.submitting} style={{ '--range-fill': `${durationMax > durationMin ? ((selectedDuration - durationMin) / (durationMax - durationMin)) * 100 : 100}%` } as CSSProperties} />
        <output htmlFor="video-duration-range" className="video-studio__duration-value">{faNumber(selectedDuration)} ثانیه</output>
      </div>
    </div>
  </form>;
}
