import { useEffect, useState } from 'react';
import { Button } from '../design-system/components';
import Icon, { type IconName } from '../components/Icon';
import { PUBLIC_ASSETS } from '../config/publicAssets';
import { formatNoaShort as formatBalance } from '../noa/decimal';
import { fetchProtectedImageBlobUrl, listGalleryImages } from '../services/imageGeneration';
import { videoGenerationService } from '../video-generation/video-generation.service';
import { promptPreview } from '../video-generation/video-generation.utils';
import { listStoryWorkspaces } from '../story-maker/storyMaker.api';
import { getUserFacingPrompt } from '../utils/userFacingPrompt';
import StudioToolCard from './StudioToolCard';
import type { StudioTool } from './studio.types';
import './StudioPage.css';

const tools: readonly StudioTool[] = [
  { id: 'image', title: 'تصویر بساز', description: 'ایده‌ات رو بنویس، تصویرش رو ببین.' },
  { id: 'video', title: 'ویدیو بساز', description: 'از متن یا عکس، یه کلیپ کوتاه بساز.' },
  { id: 'story', title: 'داستان بنویس', description: 'برای قهرمانت یه قصه بساز.' }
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
  // Only the first word keeps the greeting short ("سلام سارا!").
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

  return (
    <main className="studio-hub" dir="rtl" aria-label="استودیوی دانوآ">
      <header className="studio-hub__header">
        <Button
          type="button"
          variant="ghost"
          iconOnly
          className="studio-hub__back"
          onClick={onBackToHome}
          aria-label="بازگشت به چت"
          title="بازگشت به چت"
          startIcon={<Icon name="chevron-right" size={20} />}
        />
        {walletBalance !== null && walletBalance !== undefined ? <button type="button" className="studio-hub__wallet" onClick={onOpenWallet} aria-label={`موجودی ${formatBalance(walletBalance)} نوآ؛ رفتن به کیف پول`} title="کیف پول نوآ">
          <Icon name="wallet" size={18} aria-hidden="true" />
          <span className="studio-hub__wallet-amount">{formatBalance(walletBalance)}</span><small>نوآ</small>
        </button> : null}
      </header>
      <div className="studio-hub__launcher">
        <h1 className="studio-hub__title">
          <span className="studio-hub__title-mark" aria-hidden="true">
            <img src={PUBLIC_ASSETS.danoaMark} width={40} height={40} alt="" />
          </span>
          {firstName ? (
            <span className="studio-hub__title-copy">
              <span className="studio-hub__title-greeting">
                سلام <bdi dir="auto">{firstName}</bdi>!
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
