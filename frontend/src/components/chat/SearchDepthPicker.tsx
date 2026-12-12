import type { WebSearchLevel } from '../../services/webSearch';
import './SearchDepthPicker.css';

/**
 * Web search depth is chosen with one tap on the search pill: each tap goes a
 * step deeper and a small bubble says where Danoa will dive. After an answer
 * that used the web, "عمیق‌تر بگرد" can ask the same question again, deeper.
 */
export const WEB_SEARCH_DEPTH_ZONES: Record<WebSearchLevel, string> = {
  low: 'روی موج',
  medium: 'زیر آب',
  high: 'ته دریا'
};
