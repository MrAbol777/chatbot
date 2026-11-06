import { Button } from '../design-system/components';
import Icon from '../components/Icon';
import { PUBLIC_ASSETS } from '../config/publicAssets';
import StudioToolCard from './StudioToolCard';
import type { StudioTool } from './studio.types';
import './StudioPage.css';

const tools: readonly StudioTool[] = [
  { id: 'image', title: 'تصویر بساز', description: 'ایده‌ات رو بنویس و تصویرش رو ببین.' },
  { id: 'video', title: 'ویدیو بساز', description: 'از متن یا عکس، یه کلیپ کوتاه بساز.' },
  { id: 'story', title: 'داستان بنویس', description: 'قهرمانت رو انتخاب کن و قصه بساز.' }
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
};

export default function StudioPage({ onBackToHome, onOpenAnimation, onOpenStory, onOpenCharacters, onOpenStoryboard, onOpenImage, onOpenVideo, onOpenDirectVideo }: Props) {
  const openTool: Record<StudioTool['id'], () => void> = {
    image: onOpenImage,
    video: onOpenVideo,
    story: onOpenStory,
    animation: onOpenAnimation,
    characters: onOpenCharacters,
    storyboard: onOpenStoryboard,
    'direct-video': onOpenDirectVideo
  };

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
      </header>
      <div className="studio-hub__launcher">
        <h1 className="studio-hub__title">
          <img src={PUBLIC_ASSETS.danoaMark} width={40} height={40} alt="" />
          چی دوست داری بسازی؟
        </h1>
        <ul className="studio-hub__tools" aria-label="ابزارهای استودیو">
          {tools.map((tool) => (
            <li key={tool.id}>
              <StudioToolCard tool={tool} onOpen={openTool[tool.id]} />
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
