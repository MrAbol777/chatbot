import Icon, { type IconName } from '../components/Icon';
import type { StudioTool } from './studio.types';

const icons: Record<StudioTool['id'], IconName> = {
  image: 'studio-image',
  video: 'studio-video',
  story: 'book',
  animation: 'sparkles',
  characters: 'user',
  storyboard: 'grid',
  'direct-video': 'camera'
};

type Props = { tool: StudioTool; onOpen: () => void };

export default function StudioToolCard({ tool, onOpen }: Props) {
  const titleId = `studio-tool-${tool.id}`;
  const descriptionId = `${titleId}-description`;

  return (
    <button
      type="button"
      className={`studio-hub__tool studio-hub__tool--${tool.id}`}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onClick={onOpen}
    >
      <span className="studio-hub__tool-icon" aria-hidden="true">
        <Icon name={icons[tool.id]} size={25} />
      </span>
      <span className="studio-hub__tool-copy">
        <span id={titleId} className="studio-hub__tool-title">{tool.title}</span>
        <span id={descriptionId} className="studio-hub__tool-description">{tool.description}</span>
      </span>
      <Icon name="chevron-left" size={17} className="studio-hub__tool-arrow" aria-hidden="true" />
    </button>
  );
}
