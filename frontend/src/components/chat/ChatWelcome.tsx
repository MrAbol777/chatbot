import { useEffect, useState } from 'react';
import { PUBLIC_ASSETS } from '../../config/publicAssets';
import { CHAT_WELCOME_STORAGE_KEY, getWelcomeName, pickWelcomeMessage } from '../../utils/chatWelcome';
import type { SuggestionPrompt } from '../../types/chat.types';
import Icon from '../Icon';

function selectMessage() {
  let previousId: string | null = null;
  try {
    previousId = sessionStorage.getItem(CHAT_WELCOME_STORAGE_KEY);
  } catch {
    // The welcome also works when browser storage is unavailable.
  }
  return pickWelcomeMessage(new Date(), previousId);
}

type ChatWelcomeProps = {
  name?: string | null;
  /** One-tap first questions, so a child facing an empty chat never has to invent the first message. */
  ideas?: ReadonlyArray<SuggestionPrompt>;
  onPickIdea?: (prompt: string) => void;
};

export function ChatWelcome({ name, ideas = [], onPickIdea }: ChatWelcomeProps) {
  // A draft, theme change or sidebar toggle must not replace the greeting.
  const [message] = useState(selectMessage);
  const firstName = getWelcomeName(name);

  useEffect(() => {
    try {
      sessionStorage.setItem(CHAT_WELCOME_STORAGE_KEY, message.id);
    } catch {
      // Persistence is optional; rendering is independent of it.
    }
  }, [message.id]);

  return (
    <div className="chat-welcome">
      <h2 className="chat-welcome__title" dir="rtl">
        <span className="chat-welcome__mark" aria-hidden="true">
          <img src={PUBLIC_ASSETS.danoaMark} width={40} height={40} alt="" />
        </span>
        <span className="chat-welcome__text">
          {message.text}{firstName ? <>، <bdi dir="auto">{firstName}</bdi></> : null}{message.ending}
        </span>
      </h2>
      {onPickIdea && ideas.length > 0 ? (
        <div className="chat-welcome__ideas" role="group" aria-label="یک سؤال برای شروع">
          {ideas.map((idea) => (
            <button key={idea.prompt} type="button" className="chat-welcome__idea" onClick={() => onPickIdea(idea.prompt)}>
              <Icon name={idea.icon} size="1.1em" aria-hidden="true" />
              <span>{idea.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
