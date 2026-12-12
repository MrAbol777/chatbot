import { PUBLIC_ASSETS } from '../../config/publicAssets';
import { getWelcomeName } from '../../utils/chatWelcome';

type ChatWelcomeProps = {
  name?: string | null;
  isFirstVisit: boolean;
};

export function ChatWelcome({ name, isFirstVisit }: ChatWelcomeProps) {
  const firstName = getWelcomeName(name);

  return (
    <div className="chat-welcome" dir="rtl">
      <div className="chat-welcome__intro">
        <span className="chat-welcome__mark" aria-hidden="true">
          <img src={PUBLIC_ASSETS.danoaMark} width={24} height={24} alt="" />
        </span>
        <p className="chat-welcome__eyebrow">
          {isFirstVisit ? 'به دانوآ خوش اومدی' : firstName ? <>سلام، <bdi dir="auto">{firstName}</bdi></> : 'سلام'}
        </p>
      </div>
      <h2 className="chat-welcome__title">
        {isFirstVisit
          ? <>از یک <span className="chat-welcome__accent">جرقه</span> شروع کن.</>
          : <>بیا به <span className="chat-welcome__accent">فکرت</span> شکل بدیم.</>}
      </h2>
      <p className="chat-welcome__description">
        {isFirstVisit
          ? 'سؤال، ایده یا فایل؛ هر چی داری همین‌جا شروع کن.'
          : 'سؤال، ایده یا فایل؛ از هر جا راحتی شروع کن.'}
      </p>
    </div>
  );
}
