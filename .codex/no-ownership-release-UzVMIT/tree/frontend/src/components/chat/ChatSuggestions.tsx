import React from 'react';
import Icon from '../Icon';
import type { SuggestionPrompt } from '../../types/chat.types';

export const DEFAULT_SUGGESTION_PROMPTS: SuggestionPrompt[] = [
  // The studios (image, video, story, character) already sit under the composer,
  // so these four are questions and games that never repeat them.
  { label: 'چرا آسمون آبیه؟', prompt: 'چرا آسمون آبیه؟ ساده و با مثال برام توضیح بده', icon: 'question' },
  { label: 'یه جانور عجیب بگو', prompt: 'یه جانور عجیب و باحال بهم معرفی کن', icon: 'sparkles' },
  { label: 'کمک در تکلیف', prompt: 'می‌خوام توی تکلیفم کمکم کنی', icon: 'edit' },
  { label: 'بیا بازی کنیم', prompt: 'بیا یه بازی فکری باحال با هم بکنیم', icon: 'rocket' }
];

export interface ChatSuggestionsProps {
  suggestions?: SuggestionPrompt[];
  onSelectSuggestion: (prompt: string) => void;
  disabled?: boolean;
}

export const ChatSuggestions: React.FC<ChatSuggestionsProps> = ({
  suggestions = DEFAULT_SUGGESTION_PROMPTS,
  onSelectSuggestion,
  disabled = false
}) => {
  return (
    <div className="chat-empty-suggestions" role="group" aria-label="پیشنهادهای گفتگو">
      {suggestions.map((item, idx) => (
        <button
          key={`${item.prompt}-${idx}`}
          type="button"
          className="chat-suggestion-chip"
          onClick={() => onSelectSuggestion(item.prompt)}
          disabled={disabled}
        >
          <Icon name={item.icon} size="1.1em" aria-hidden="true" />
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
};

export default ChatSuggestions;
