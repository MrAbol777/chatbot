import React from 'react';
import { PUBLIC_ASSETS } from '../../config/publicAssets';
import './ChatMessageExtras.css';

interface ChatThinkingProps {
  label?: string;
  className?: string;
}

/** Danoa's mark gently bobbing next to a short status line. Announced politely to screen readers. */
export const ChatThinking: React.FC<ChatThinkingProps> = ({ label = 'دارم فکر می‌کنم…', className = '' }) => (
  <div className={`chat-thinking ${className}`.trim()} role="status" aria-live="polite" dir="rtl">
    <img className="chat-thinking__mark" src={PUBLIC_ASSETS.danoaMark} alt="" width={28} height={28} aria-hidden="true" />
    <span className="chat-thinking__text">{label}</span>
  </div>
);

export default ChatThinking;
