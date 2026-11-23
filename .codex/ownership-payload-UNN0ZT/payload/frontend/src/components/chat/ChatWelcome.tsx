import { useEffect, useState } from 'react';
import { PUBLIC_ASSETS } from '../../config/publicAssets';
import { CHAT_WELCOME_STORAGE_KEY, getWelcomeName, pickWelcomeMessage } from '../../utils/chatWelcome';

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
};

export function ChatWelcome({ name }: ChatWelcomeProps) {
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
          <img src={PUBLIC_ASSETS.danoaMark} width={60} height={60} alt="" />
        </span>
        <span className="chat-welcome__text">
          {message.text}{firstName ? <>، <bdi dir="auto">{firstName}</bdi></> : null}{message.ending}
        </span>
      </h2>
    </div>
  );
}
