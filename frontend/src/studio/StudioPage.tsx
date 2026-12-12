import { useEffect, useState } from 'react';
import Icon, { type IconName } from '../components/Icon';
import { PUBLIC_ASSETS } from '../config/publicAssets';
import { formatNoaShort as formatBalance } from '../noa/decimal';
import { fetchProtectedImageBlobUrl, listGalleryImages } from '../services/imageGeneration';
import { stageImageStudioDraft } from '../services/imageStudioHandoff';
import { videoGenerationService } from '../video-generation/video-generation.service';
import { promptPreview } from '../video-generation/video-generation.utils';
import { listStoryWorkspaces } from '../story-maker/storyMaker.api';
import { getUserFacingPrompt } from '../utils/userFacingPrompt';
import StudioToolCard from './StudioToolCard';
import type { StudioTool } from './studio.types';
import './StudioPage.css';

const tools: readonly StudioTool[] = [
  { id: 'image', title: 'تصویر بساز', description: 'تصویر خیالی بساز یا عکس خودت رو ویرایش کن.', tag: 'ساخت و ویرایش' },
  { id: 'video', title: 'ویدیو بساز', description: 'ایده یا عکست رو به کلیپ کوتاهِ متحرک تبدیل کن.', tag: 'متن و عکس به ویدیو' },
  { id: 'story', title: 'داستان بنویس', description: 'برای قهرمانت یه کتاب قصه مصور و چندصفحه‌ای بساز.', tag: 'کتاب مصور' }
];

type StudioInspiration = {
  id: string;
  kind: 'image' | 'video' | 'story';
  label: string;
  kindLabel: string;
  prompt: string;
};

const STUDIO_INSPIRATIONS: readonly StudioInspiration[] = [
  {
    id: 'insp-cat',
    kind: 'image',
    label: 'گربه فضانورد روی ماه',
    kindLabel: 'تصویر',
    prompt: 'یک گربه بامزه با لباس فضانوردی روی سطح ماه، آسمان پرستاره بنفش و نور گرم، سبک انیمیشن سه‌بعدی'
  },
  {
    id: 'insp-penguin',
    kind: 'video',
    label: 'پنگوئن اسکیت‌سوار روی ابرها',
    kindLabel: 'ویدیو',
    prompt: 'یک پنگوئن کوچولو که روی ابرهای نرم اسکیت‌سواری می‌کند، نور طلایی غروب و حرکت آرام دوربین'
  },
  {
    id: 'insp-dragon',
    kind: 'story',
    label: 'اژدهای کوچولوی شجاع',
    kindLabel: 'داستان',
    prompt: 'یک اژدهای کوچولو و مهربان که از تاریکی می‌ترسد و با کمک یک کرم شب‌تاب شجاع می‌شود'
  },
  {
    id: 'insp-candy',
    kind: 'image',
    label: 'شهر آبنباتی زیر بارون رنگی',
    kindLabel: 'تصویر',
    prompt: 'یک شهر خیالی ساخته شده از آبنبات و کیک زیر باران رنگین‌کمانی، پر از نورهای جادویی، سبک کتاب قصه'
  }
];

type Props = {
  onBackToHome: () => void;
  onOpenAnimation: () => void;
  onOpenStory: () => void;
  onOpenCharacters: () => void;
  onOpenStoryboard: () => void;
  onOpenImage: () => void;
  onOpenVideo: () => void;
  onOpenDirectVideo: () => void;
  /** Available Noa balance, when signed in. */
  walletBalance?: string | null;
  onOpenWallet?: () => void;
  onOpenStoryWorkspace?: (id: string) => void;
  /** The child's name from the profile, for the greeting. */
  childName?: string | null;
};

type RecentItem = {
  kind: 'image' | 'video' | 'story';
  key: string;
  title: string;
  meta: string;
  thumbUrl?: string;
  running?: boolean;
  open: () => void;
};

const KIND_LABEL: Record<RecentItem['kind'], string> = { image: 'آخرین تصویر', video: 'آخرین ویدیو', story: 'آخرین داستان' };
const KIND_ICON: Record<RecentItem['kind'], IconName> = { image: 'studio-image', video: 'studio-video', story: 'book' };
const RUNNING_VIDEO = new Set(['queued', 'routing', 'submitting', 'submitted', 'processing', 'storing']);
const newest = <T,>(items: T[], date: (item: T) => string) => [...items].sort((a, b) => new Date(date(b)).getTime() - new Date(date(a)).getTime())[0];

/** Colour hint for a "continue" card's status pill (phones show it as a tag). */
function recentTone(item: { running?: boolean; meta: string }): 'running' | 'failed' | 'done' | 'draft' {
  if (item.running) return 'running';
  if (item.meta === 'ساخته نشد') return 'failed';
  if (item.meta === 'آماده‌ست' || item.meta === 'کامل') return 'done';
  return 'draft';
}

export default function StudioPage({ onBackToHome, onOpenAnimation, onOpenStory, onOpenCharacters, onOpenStoryboard, onOpenImage, onOpenVideo, onOpenDirectVideo, walletBalance = null, onOpenWallet, onOpenStoryWorkspace, childName }: Props) {
  // Only the first word keeps the greeting short ("سلام، سارا").
  const firstName = String(childName || '').trim().split(/\s+/)[0] || '';
  const openTool: Record<StudioTool['id'], () => void> = {
    image: onOpenImage,
    video: onOpenVideo,
    story: onOpenStory,
    animation: onOpenAnimation,
    characters: onOpenCharacters,
    storyboard: onOpenStoryboard,
    'direct-video': onOpenDirectVideo
  };
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const [thumb, setThumb] = useState('');

  // "Continue": the latest image, video and story. Each source is optional; a
  // failed or empty source simply leaves its card out (and no row when all are).
  useEffect(() => {
    let active = true;
    void Promise.allSettled([
      listGalleryImages(0),
      videoGenerationService.listVideoGenerations(),
      listStoryWorkspaces()
    ]).then(([images, videos, stories]) => {
      if (!active) return;
      const items: RecentItem[] = [];
      if (images.status === 'fulfilled') {
        const done = images.value.items.filter((item) => item.status === 'COMPLETED' && item.imageUrl);
        const latest = done.length ? newest(done, (item) => item.createdAt) : null;
        if (latest) items.push({ kind: 'image', key: `image-${latest.id}`, title: getUserFacingPrompt(latest.originalPrompt) || 'تصویر تو', meta: 'آماده‌ست', thumbUrl: latest.imageUrl || undefined, open: onOpenImage });
      }
      if (videos.status === 'fulfilled' && videos.value.items.length) {
        const latest = newest(videos.value.items, (item) => item.created_at);
        const running = RUNNING_VIDEO.has(String(latest.status));
        items.push({ kind: 'video', key: `video-${latest.id}`, title: promptPreview(latest.prompt), meta: running ? 'در حال ساخت' : latest.status === 'succeeded' ? 'آماده‌ست' : 'ساخته نشد', running, open: onOpenVideo });
      }
      if (stories.status === 'fulfilled' && stories.value.length) {
        const latest = newest(stories.value, (item) => item.updatedAt);
        items.push({ kind: 'story', key: `story-${latest.id}`, title: latest.title || 'داستان من', meta: latest.status === 'completed' ? 'کامل' : 'نیمه‌کاره؛ ادامه بده', open: () => (onOpenStoryWorkspace ? onOpenStoryWorkspace(latest.id) : onOpenStory()) });
      }
      setRecent(items);
    });
    return () => { active = false; };
    // Load once per visit to the hub.
  }, []);

  const imageThumbSource = recent.find((item) => item.kind === 'image')?.thumbUrl || '';
  useEffect(() => {
    if (!imageThumbSource) return undefined;
    let active = true; let created = '';
    fetchProtectedImageBlobUrl(imageThumbSource)
      .then((url) => { created = url; if (active) setThumb(url); else if (url.startsWith('blob:')) URL.revokeObjectURL(url); })
      .catch(() => { /* The card keeps its icon. */ });
    return () => { active = false; if (created.startsWith('blob:')) URL.revokeObjectURL(created); };
  }, [imageThumbSource]);

  const handleLaunchInspiration = (item: StudioInspiration) => {
    if (item.kind === 'image') {
      try {
        stageImageStudioDraft({
          version: 1,
          prompt: item.prompt,
          mode: 'generate',
          sourceConversationId: '',
          sourceMessageId: '',
          technical: false,
          manual: true,
          referenceImageUrls: []
        });
      } catch { /* Proceed cleanly into image studio even if draft storage is unavailable. */ }
      onOpenImage();
      return;
    }

    if (item.kind === 'video') {
      try {
        window.sessionStorage.setItem(
          'danoa:video-studio-state',
          JSON.stringify({
            styleKey: '',
            prompt: item.prompt,
            aspectRatio: '',
            duration: '',
            resolution: '',
            inputMedia: null,
            inputMediaFileName: ''
          })
        );
      } catch { /* Optional convenience seed only. */ }
      onOpenVideo();
      return;
    }

    try {
      window.sessionStorage.setItem('danoa:story-studio-seed', item.prompt);
    } catch { /* Optional convenience seed only. */ }
    onOpenStory();
  };

  return (
    <main className="studio-hub" dir="rtl" aria-label="استودیوی دانوآ">
      <header className="studio-hub__header">
        <button
          type="button"
          className="studio-hub__back"
          onClick={onBackToHome}
          aria-label="بازگشت به چت"
          title="بازگشت به چت"
        >
          <Icon name="chevron-right" size={18} aria-hidden="true" />
          <span className="studio-hub__back-label">بازگشت به چت</span>
        </button>
        <span className="studio-hub__brand" aria-hidden="true">
          <Icon name="sparkles" size={15} />
          <span>استودیو دانوآ</span>
        </span>
        {walletBalance !== null && walletBalance !== undefined ? <button type="button" className="studio-hub__wallet" onClick={onOpenWallet} aria-label={`موجودی ${formatBalance(walletBalance)} نوآ؛ رفتن به کیف پول`} title="کیف پول نوآ">
          <Icon name="wallet" size={18} aria-hidden="true" />
          <span className="studio-hub__wallet-amount">{formatBalance(walletBalance)}</span><small>نوآ</small>
        </button> : <span className="studio-hub__header-spacer" aria-hidden="true" />}
      </header>
      <div className="studio-hub__launcher">
        <h1 className="studio-hub__title">
          <span className="studio-hub__title-mark" aria-hidden="true">
            <img src={PUBLIC_ASSETS.danoaMark} width={40} height={40} alt="" />
          </span>
          {firstName ? (
            <span className="studio-hub__title-copy">
              <span className="studio-hub__title-greeting">
                سلام، <bdi dir="auto">{firstName}</bdi>
              </span>{' '}
              <span className="studio-hub__title-question">
                امروز چی <span className="studio-hub__title-accent">بسازیم</span>؟
              </span>
            </span>
          ) : (
            <span className="studio-hub__title-question">
              چی دوست داری <span className="studio-hub__title-accent">بسازی</span>؟
            </span>
          )}
        </h1>
        <ul className="studio-hub__tools" aria-label="ابزارهای استودیو">
          {tools.map((tool) => (
            <li key={tool.id}>
              <StudioToolCard tool={tool} onOpen={openTool[tool.id]} />
            </li>
          ))}
        </ul>
        <section className="studio-hub__ideas" aria-labelledby="studio-ideas-title">
          <h2 id="studio-ideas-title" className="studio-hub__ideas-heading">
            <Icon name="sparkles" size={15} aria-hidden="true" />
            <span>از یک ایده آماده شروع کن</span>
          </h2>
          <ul className="studio-hub__ideas-list">
            {STUDIO_INSPIRATIONS.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`studio-hub__idea-chip studio-hub__idea-chip--${item.kind}`}
                  onClick={() => handleLaunchInspiration(item)}
                >
                  <span className="studio-hub__idea-icon" aria-hidden="true">
                    <Icon name={KIND_ICON[item.kind]} size={16} />
                  </span>
                  <span className="studio-hub__idea-copy">
                    <small>{item.kindLabel}</small>
                    <strong>{item.label}</strong>
                  </span>
                  <Icon name="chevron-left" size={14} className="studio-hub__idea-arrow" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
        {recent.length ? <section className="studio-hub__recent" aria-labelledby="studio-recent-title">
          <h2 id="studio-recent-title">ادامه بده</h2>
          <ul className="studio-hub__recent-list">
            {recent.map((item) => <li key={item.key}>
              <button type="button" className={`studio-hub__recent-card studio-hub__recent-card--${item.kind}`} onClick={item.open}>
                <span className="studio-hub__recent-thumb" aria-hidden="true">
                  {item.kind === 'image' && thumb ? <img src={thumb} alt="" /> : <Icon name={item.running ? 'spinner' : KIND_ICON[item.kind]} size={20} className={item.running ? 'studio-hub__spin' : undefined} />}
                </span>
                <span className="studio-hub__recent-copy">
                  <small>{KIND_LABEL[item.kind]}</small>
                  <strong>{item.title}</strong>
                  <span className={item.running ? 'is-running' : undefined} data-tone={recentTone(item)}>{item.meta}</span>
                </span>
                <Icon name="chevron-left" size={18} className="studio-hub__recent-arrow" aria-hidden="true" />
              </button>
            </li>)}
          </ul>
        </section> : null}
      </div>
    </main>
  );
}
