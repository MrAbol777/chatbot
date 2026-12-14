import React, { useEffect, useRef, useState } from 'react';
import Icon from '../Icon';
import './ChatReplyActions.css';

/** Sent when a child taps "نفهمیدم" under the latest answer. */
export const EXPLAIN_SIMPLER_MESSAGE = 'نفهمیدم. یه جور دیگه و خیلی ساده‌تر توضیح بده.';

interface ChatReplyActionsProps {
  /** The latest answer spells its buttons out; older ones stay quiet icons. */
  isLatest: boolean;
  isSending: boolean;
  feedback: 'up' | 'down' | null;
  onFeedback: (rating: 'up' | 'down' | null) => void;
  onExplainSimpler: () => void;
  canSpeak: boolean;
  isSpeaking: boolean;
  onSpeak: () => void;
  copied: boolean;
  onCopy: () => void;
  onRetry: () => void;
}

/** What a child can do with an answer: hear it, love it, or say "I did not get it". */
export const ChatReplyActions: React.FC<ChatReplyActionsProps> = ({
  isLatest, isSending, feedback, onFeedback, onExplainSimpler,
  canSpeak, isSpeaking, onSpeak, copied, onCopy, onRetry
}) => {
  const [thanking, setThanking] = useState(false);
  const thanksTimer = useRef<number>();
  useEffect(() => () => window.clearTimeout(thanksTimer.current), []);

  const handleLove = () => {
    window.clearTimeout(thanksTimer.current);
    const loving = feedback !== 'up';
    onFeedback(loving ? 'up' : null);
    setThanking(loving);
    if (loving) thanksTimer.current = window.setTimeout(() => setThanking(false), 1600);
  };

  const handleLost = () => {
    const lost = feedback !== 'down';
    onFeedback(lost ? 'down' : null);
    // Only the latest answer can be explained again: the model continues from there.
    if (lost && isLatest) onExplainSimpler();
  };

  return (
    <div className={`chatgpt-message-actions reply-actions ${isLatest ? 'is-latest' : ''}`} role="toolbar" aria-label="عملیات پیام">
      <div className="reply-actions__main">
      {canSpeak ? (
        <button
          type="button"
          className={`reply-action reply-action--read ${isSpeaking ? 'is-on' : ''}`}
          onClick={onSpeak}
          aria-label={isSpeaking ? 'بسه، نخون' : 'برام بخون'}
          title={isSpeaking ? 'بسه، نخون' : 'برام بخون'}
        >
          {isSpeaking
            ? <span className="reply-action__wave" aria-hidden="true"><i /><i /><i /><i /></span>
            : <Icon name="volume" size={18} aria-hidden="true" />}
          <span className="reply-action__label">{isSpeaking ? 'بسه' : 'برام بخون'}</span>
        </button>
      ) : null}
      <button
        type="button"
        className={`reply-action reply-action--love ${feedback === 'up' ? 'is-on' : ''} ${thanking && feedback === 'up' ? 'is-thanking' : ''}`}
        onClick={handleLove}
        aria-pressed={feedback === 'up'}
        aria-label="عالی بود"
        title="عالی بود"
      >
        <span className="reply-action__heart" aria-hidden="true">
          <Icon name="heart" size={18} />
          {thanking && feedback === 'up' ? <><i /><i /><i /><i /></> : null}
        </span>
        <span className="reply-action__label">{thanking && feedback === 'up' ? 'مرسی!' : 'عالی بود'}</span>
      </button>
      <button
        type="button"
        className={`reply-action reply-action--lost ${feedback === 'down' ? 'is-on' : ''}`}
        onClick={handleLost}
        disabled={isLatest && isSending}
        aria-pressed={feedback === 'down'}
        aria-label="نفهمیدم"
        title={isLatest ? 'نفهمیدم؛ ساده‌تر توضیح بده' : 'نفهمیدم'}
      >
        <Icon name="question" size={18} aria-hidden="true" />
        <span className="reply-action__label">نفهمیدم</span>
      </button>
      </div>
      <span className="reply-actions__tools">
        <button
          type="button"
          className={`chatgpt-action-btn ${copied ? 'is-active' : ''}`}
          onClick={onCopy}
          title={copied ? 'کپی شد' : 'کپی متن'}
          aria-label={copied ? 'کپی شد' : 'کپی متن'}
        >
          <Icon name={copied ? 'check' : 'copy'} size={18} aria-hidden="true" />
        </button>
        {isLatest ? (
          <button
            type="button"
            className="chatgpt-action-btn"
            onClick={onRetry}
            disabled={isSending}
            title="یه جواب دیگه بده"
            aria-label="یه جواب دیگه بده"
          >
            <Icon name="retry" size={18} aria-hidden="true" />
          </button>
        ) : null}
      </span>
    </div>
  );
};

export default ChatReplyActions;
