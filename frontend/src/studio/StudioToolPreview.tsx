import imageArt from '../assets/studio/studio-image.webp';
import storyArt from '../assets/studio/studio-story.webp';
import videoArt from '../assets/studio/studio-video.webp';
import type { StudioTool } from './studio.types';

const ARTWORKS: Partial<Record<StudioTool['id'], string>> = {
  image: imageArt,
  video: videoArt,
  story: storyArt
};

export default function StudioToolPreview({ toolId }: { toolId: StudioTool['id'] }) {
  const artwork = ARTWORKS[toolId];
  if (!artwork) return null;

  return (
    <span className={`studio-hub__preview studio-hub__preview--${toolId}`} aria-hidden="true">
      <span className="studio-hub__art">
        <img className="studio-hub__art-img" src={artwork} alt="" loading="eager" decoding="async" />
      </span>
      {toolId === 'video' ? (
        <>
          <span className="studio-hub__play-mark">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" focusable="false">
              <path d="M9 5.5a1 1 0 0 1 1.5-.86l9 5.5a1 1 0 0 1 0 1.72l-9 5.5A1 1 0 0 1 9 16.5Z" transform="translate(-1 1)" />
            </svg>
          </span>
          <span className="studio-hub__film-timeline">
            {Array.from({ length: 8 }, (_, index) => <i key={index} />)}
          </span>
        </>
      ) : null}
    </span>
  );
}
