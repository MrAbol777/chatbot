import React, { useState, useCallback, useEffect, useRef } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import Icon from '../Icon';
import { ChatMessage, ImageStudioHandoff } from '../../types';
import { ImagePreviewState } from '../../types/chat.types';
import { formatMessageTime, getDisplayContent } from '../../utils/chatMessages';
import MessageImage from './MessageImage';
import InsufficientBalanceNotice from '../InsufficientBalanceNotice';
import { WebSearchProgress, WebSearchSources } from './WebSearchSources';
import { collectTextMap, rangeFor, setSpeakingHighlight } from './speechHighlight';

interface ChatMessageItemProps {
  message: ChatMessage;
  index: number;
  isLastAssistant: boolean;
  isSending: boolean;
  renderBotAvatar: () => React.ReactNode;
  onRetryStreamMessage: (message: ChatMessage) => void;
  onFeedback: (message: ChatMessage, rating: 'up' | 'down' | null) => void;
  onOpenStudio: (handoff?: ImageStudioHandoff) => void;
  onOpenNoaWallet: () => void;
  onSendMessage: (text?: string) => void;
  onOpenImagePreview: (image: ImagePreviewState) => void;
  lastMessageRef?: React.Ref<HTMLDivElement>;
  botMessageRef?: React.Ref<HTMLDivElement>;
}

const CodeBlockComponent: React.FC<React.ComponentPropsWithoutRef<'pre'>> = ({ children }) => {
  // Markdown's pre element identifies a block even when no language is given.
  const code = React.Children.toArray(children)[0];
  const codeProps = React.isValidElement<{ className?: string; children?: React.ReactNode }>(code) ? code.props : {};
  const className = codeProps.className;
  const codeContent = codeProps.children ?? children;
  const [copied, setCopied] = useState(false);
  const match = /language-([^\s]+)/.exec(className || '');
  const lang = match ? match[1] : '';
  const codeString = String(codeContent).replace(/\n$/, '');

  const handleCopy = useCallback(() => {
    // `navigator.clipboard` is undefined on plain-HTTP pages (e.g. phone testing on the LAN).
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(codeString);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }, [codeString]);

  return (
    <div className="chatgpt-codeblock" dir="ltr">
      <div className="chatgpt-codeblock__header">
        <span className="chatgpt-codeblock__lang">{lang || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="chatgpt-codeblock__copy-btn"
          aria-label={copied ? 'کپی شد' : 'کپی کد'}
        >
          <Icon name={copied ? 'check' : 'copy'} size={16} aria-hidden="true" />
          <span>{copied ? 'کپی شد' : 'کپی کد'}</span>
        </button>
      </div>
      <pre className="chatgpt-codeblock__pre">
        <code className={className}>
          {codeContent}
        </code>
      </pre>
    </div>
  );
};

const markdownComponents: Components = {
  pre: CodeBlockComponent,
  code: ({ className, children }) => <code className={`chatgpt-inline-code ${className || ''}`}>{children}</code>,
  table: ({ children }) => <div className="chat-markdown-table" tabIndex={0} role="region" aria-label="جدول پاسخ"><table>{children}</table></div>
};

export function ChatReplyIdentity({ avatar, isWriting = false, isSearching = false }: { avatar: React.ReactNode; isWriting?: boolean; isSearching?: boolean }) {
  return (
    <div className="chat-reply__identity" dir="rtl">
      {avatar}
      <span className="chat-reply__name">دانوآ</span>
      {isWriting ? <span className="chat-reply__status">{isSearching ? 'در حال فکر کردن' : 'در حال نوشتن'}</span> : null}
    </div>
  );
}

export const ChatMessageItem: React.FC<ChatMessageItemProps> = ({
  message,
  index: _index,
  isLastAssistant,
  isSending,
  renderBotAvatar,
  onRetryStreamMessage,
  onFeedback,
  onOpenStudio,
  onOpenNoaWallet,
  onSendMessage,
  onOpenImagePreview,
  lastMessageRef,
  botMessageRef
}) => {
  const isAssistant = message.role === 'assistant';
  const displayContent = getDisplayContent(message);
  const [copied, setCopied] = useState(false);
  const feedback = message.feedback ?? null;
  const [isSpeaking, setIsSpeaking] = useState(false);
  // A search-enabled answer can take a while before its first word. Whether the
  // model searches is only known when it answers, so this says it is working,
  // never that it is searching.
  const isSearching = message.streamStatus === 'streaming' && message.streamPhase === 'working' && !displayContent;

  const handleCopyContent = useCallback(() => {
    if (typeof navigator !== 'undefined' && navigator.clipboard && displayContent) {
      void navigator.clipboard.writeText(displayContent);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }, [displayContent]);

  const contentRef = useRef<HTMLDivElement | null>(null);
  const stopSpeakingRef = useRef<(() => void) | null>(null);

  const handleSpeak = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (isSpeaking) {
      window.speechSynthesis.cancel();
      stopSpeakingRef.current?.();
      setIsSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    stopSpeakingRef.current?.();

    // Read the rendered text (no markdown symbols) so the spoken word can be highlighted.
    const root = contentRef.current;
    const map = root ? collectTextMap(root) : null;
    const spokenText = map?.text.trim() ? map.text : displayContent;
    const utterance = new SpeechSynthesisUtterance(spokenText);

    // Keep the spoken word in view, until the reader scrolls by themselves.
    const scroller = root?.closest<HTMLElement>('.messages-area') ?? null;
    let readerScrolled = false;
    const markScrolled = () => { readerScrolled = true; };
    scroller?.addEventListener('wheel', markScrolled, { passive: true });
    scroller?.addEventListener('touchstart', markScrolled, { passive: true });

    const stop = () => {
      setSpeakingHighlight(null);
      scroller?.removeEventListener('wheel', markScrolled);
      scroller?.removeEventListener('touchstart', markScrolled);
      stopSpeakingRef.current = null;
    };
    stopSpeakingRef.current = stop;

    utterance.onboundary = (event) => {
      if (!map || (event.name && event.name !== 'word')) return;
      const rest = spokenText.slice(event.charIndex);
      const wordEnd = rest.search(/\s/);
      const length = event.charLength || (wordEnd > 0 ? wordEnd : rest.length || 1);
      const range = rangeFor(map, event.charIndex, event.charIndex + length);
      setSpeakingHighlight(range);
      if (range && scroller && !readerScrolled) {
        const rect = range.getBoundingClientRect();
        const box = scroller.getBoundingClientRect();
        if (rect.bottom > box.bottom - 96 || rect.top < box.top + 24) {
          const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          scroller.scrollBy({ top: rect.top - box.top - box.height * 0.35, behavior: reduced ? 'auto' : 'smooth' });
        }
      }
    };
    utterance.onend = () => { stop(); setIsSpeaking(false); };
    utterance.onerror = () => { stop(); setIsSpeaking(false); };
    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }, [isSpeaking, displayContent]);

  // Leaving the conversation while a reply is being read must not leave a stale highlight behind.
  useEffect(() => () => {
    if (stopSpeakingRef.current) {
      window.speechSynthesis?.cancel();
      stopSpeakingRef.current();
    }
  }, []);

  return (
    <div
      className={`message-row chatgpt-message-row ${message.role} ${message.streamStatus ? `stream-${message.streamStatus}` : ''} ${Array.isArray(message.images) && message.images.length > 0 ? 'has-images' : ''}`}
      data-clarity-mask="true"
      ref={(node) => {
        if (lastMessageRef && typeof lastMessageRef === 'function') {
          lastMessageRef(node);
        } else if (lastMessageRef && 'current' in lastMessageRef) {
          (lastMessageRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
        }
        if (isAssistant && botMessageRef) {
          if (typeof botMessageRef === 'function') {
            botMessageRef(node);
          } else if ('current' in botMessageRef) {
            (botMessageRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
          }
        }
      }}
    >
      {isAssistant ? (
        <div className={`bubble markdown-body chatgpt-assistant-body ${message.streamStatus === 'streaming' ? 'streaming-bubble' : ''}`}>
          <ChatReplyIdentity avatar={renderBotAvatar()} isWriting={message.streamStatus === 'streaming'} isSearching={isSearching} />
          <div className="chat-reply__content" dir="auto" ref={contentRef}>
            {displayContent ? (
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={markdownComponents}
              >
                {displayContent}
              </ReactMarkdown>
            ) : null}
            {isSearching ? <WebSearchProgress /> : null}
            {message.streamStatus === 'streaming' && !isSearching ? <span className="stream-cursor chatgpt-cursor" aria-label="در حال نوشتن" /> : null}
          </div>
          {message.webSearch && message.streamStatus !== 'streaming' ? <WebSearchSources webSearch={message.webSearch} /> : null}
          {message.streamStatus === 'failed' ? (
            <div className="stream-state stream-state-error chatgpt-error-box" role="alert">
              <span>{message.streamError || 'پاسخ کامل نشد. دوباره تلاش کنیم؟'}</span>
              <button
                type="button"
                className="stream-retry-btn"
                onClick={() => onRetryStreamMessage(message)}
                disabled={isSending}
                aria-label="تلاش مجدد برای دریافت پاسخ"
                title="تلاش مجدد"
              >
                <Icon name="retry" size={16} />
              </button>
            </div>
          ) : null}
          {message.streamStatus === 'cancelled' ? (
            <div className="stream-state stream-state-cancelled chatgpt-cancelled-box">پاسخ متوقف شد.</div>
          ) : null}
          {message.imageStudioRedirect ? (
            <button
              type="button"
              className="image-studio-redirect-btn"
              onClick={() => onOpenStudio(message.imageStudioHandoff)}
            >
              <Icon name="studio-image" size={18} aria-hidden="true" />
              <span>باز کردن در استودیو تصویر</span>
              <Icon name="chevron-left" size={16} aria-hidden="true" />
            </button>
          ) : null}
          {message.billingError?.kind === 'insufficient_balance' ? (
            <InsufficientBalanceNotice
              billingError={message.billingError}
              onOpenWallet={onOpenNoaWallet}
              onRetry={message.billingError.retryable && message.billingError.retryMessage
                ? () => onSendMessage(message.billingError?.retryMessage)
                : undefined}
            />
          ) : null}
          {Array.isArray(message.images) && message.images.length > 0 ? (
            <div className="message-image-grid">
              {message.images.map((image: { url: string; alt?: string }, imageIndex: number) => (
                <MessageImage
                  key={`${image.url}-${imageIndex}`}
                  src={image.url}
                  alt={image.alt || 'تصویر ارسال شده'}
                  index={imageIndex}
                  onOpenPreview={onOpenImagePreview}
                />
              ))}
            </div>
          ) : null}

          {/* Response actions stay outside the direction-sensitive markdown. */}
          {!message.streamStatus || message.streamStatus === 'completed' ? (
            <div className="chatgpt-message-actions" role="toolbar" aria-label="عملیات پیام">
              <button
                type="button"
                className={`chatgpt-action-btn ${copied ? 'is-active' : ''}`}
                onClick={handleCopyContent}
                title={copied ? 'کپی شد' : 'کپی متن'}
                aria-label={copied ? 'کپی شد' : 'کپی متن'}
              >
                <Icon name={copied ? 'check' : 'copy'} size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`chatgpt-action-btn ${feedback === 'up' ? 'is-active' : ''}`}
                onClick={() => onFeedback(message, feedback === 'up' ? null : 'up')}
                aria-pressed={feedback === 'up'}
                title="پاسخ مفید بود"
                aria-label="پسندیدن پاسخ"
              >
                <Icon name="thumbs-up" size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`chatgpt-action-btn ${feedback === 'down' ? 'is-active' : ''}`}
                onClick={() => onFeedback(message, feedback === 'down' ? null : 'down')}
                aria-pressed={feedback === 'down'}
                title="پاسخ مناسب نبود"
                aria-label="نپسندیدن پاسخ"
              >
                <Icon name="thumbs-down" size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`chatgpt-action-btn ${isSpeaking ? 'is-speaking is-active' : ''}`}
                onClick={handleSpeak}
                title={isSpeaking ? 'توقف خواندن' : 'خواندن با صدا'}
                aria-label={isSpeaking ? 'توقف خواندن' : 'خواندن با صدا'}
              >
                <Icon name="volume" size={18} aria-hidden="true" />
              </button>
              {isLastAssistant ? (
                <button
                  type="button"
                  className="chatgpt-action-btn"
                  onClick={() => onRetryStreamMessage(message)}
                  disabled={isSending}
                  title="تولید مجدد پاسخ"
                  aria-label="تولید مجدد پاسخ"
                >
                  <Icon name="retry" size={18} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          ) : null}

          {isLastAssistant && !isSending && message.streamStatus === 'completed' && message.followups?.length ? (
            <div className="chat-followups" role="group" aria-label="ادامه‌ی گفتگو">
              {message.followups.map((text) => (
                <button
                  key={text}
                  type="button"
                  className="chat-followup-chip"
                  onClick={() => onSendMessage(text)}
                >
                  {text}
                </button>
              ))}
            </div>
          ) : null}

          <time className="message-time" dateTime={message.timestamp}>{formatMessageTime(message.timestamp)}</time>
        </div>
      ) : (
        <div className="bubble chatgpt-user-bubble" title={formatMessageTime(message.timestamp)}>
          {message.content ? <div className="chatgpt-user-text" dir="auto">{message.content}</div> : null}
          {Array.isArray(message.images) && message.images.length > 0 ? (
            <div className="message-image-grid">
              {message.images.map((image: { url: string; alt?: string }, imageIndex: number) => (
                <MessageImage
                  key={`${image.url}-${imageIndex}`}
                  src={image.url}
                  alt={image.alt || 'تصویر ارسال شده'}
                  index={imageIndex}
                  onOpenPreview={onOpenImagePreview}
                />
              ))}
            </div>
          ) : null}
          {Array.isArray(message.documents) && message.documents.length > 0 ? (
            <div className="message-document-list" aria-label="فایل‌های این پیام">
              {message.documents.map((document) => (
                <div className="message-document" key={document.documentId || document.name}>
                  <Icon name="file-text" size={18} aria-hidden="true" />
                  <span dir="auto">{document.name}</span>
                  <small>{document.pageCount > 1 ? `${document.pageCount} صفحه` : 'فایل متنی'}</small>
                </div>
              ))}
            </div>
          ) : null}
          <time className="message-time" dateTime={message.timestamp}>{formatMessageTime(message.timestamp)}</time>
        </div>
      )}
    </div>
  );
};
