import React, { useState, useCallback, useContext, useEffect, useRef } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import Icon, { type IconName } from '../Icon';
import { ChatMessage, ImageStudioHandoff } from '../../types';
import { ImagePreviewState, type AttachmentStatus } from '../../types/chat.types';
import { formatMessageTime, getDisplayContent, withMarkdownLists, withoutTeachingImageData } from '../../utils/chatMessages';
import MessageImage from './MessageImage';
import { TeachingImages } from './ChatTeachingVisuals';
import { STEP_SPOKEN_EVENT, StepLesson } from './StepLesson';
import { findAsk, readAskQuestions } from '../../utils/danoaAsk';
import './AskPanel.css';
import InsufficientBalanceNotice from '../InsufficientBalanceNotice';
import { WebSearchSources } from './WebSearchSources';
import { collectTextMap, rangeFor, setSpeakingHighlight } from './speechHighlight';
import { buildExplainLineMessage, buildFollowupChips, codeLanguageLabel } from './followupChips';
import { ChatThinking } from './ChatThinking';
import { ChatWaiting } from './ChatWaiting';
import { WebPlanet } from './WebPlanet';
import { AnswerActionsContext, TeachContext, asksHowTo, type AnswerActions } from './answerActions';
import { AnswerBullets, AnswerHeading, AnswerItem, AnswerSteps, AnswerTerm, WritingBalls } from './AnswerParts';
import { ChatReplyActions, EXPLAIN_SIMPLER_MESSAGE } from './ChatReplyActions';
import './ChatMessageExtras.css';

interface ChatMessageItemProps {
  message: ChatMessage;
  index: number;
  isLastAssistant: boolean;
  isSending: boolean;
  documentUploadStatuses?: AttachmentStatus[];
  renderBotAvatar: () => React.ReactNode;
  onRetryStreamMessage: (message: ChatMessage) => void;
  onFeedback: (message: ChatMessage, rating: 'up' | 'down' | null) => void;
  onOpenStudio: (handoff?: ImageStudioHandoff) => void;
  onOpenNoaWallet: () => void;
  onSendMessage: (text?: string) => void;
  /** Ask the same question again with the deepest web search. */
  onSearchDeeper?: (message: ChatMessage) => void;
  onOpenImagePreview: (image: ImagePreviewState) => void;
  /** Set for the last message while Danoa's question in it waits for an answer. */
  askState?: { isOpen: boolean; onOpen?: () => void };
  /** What the child asked to get this answer. */
  question?: string;
  lastMessageRef?: React.Ref<HTMLDivElement>;
  botMessageRef?: React.Ref<HTMLDivElement>;
}

const CODE_FILE_EXTENSIONS = new Map([
  ['python', 'py'], ['py', 'py'], ['javascript', 'js'], ['js', 'js'],
  ['typescript', 'ts'], ['ts', 'ts'], ['tsx', 'tsx'], ['jsx', 'jsx'],
  ['html', 'html'], ['css', 'css'], ['json', 'json'], ['sql', 'sql'],
  ['java', 'java'], ['cpp', 'cpp'], ['c', 'c'], ['go', 'go'], ['rust', 'rs'],
  ['markdown', 'md'], ['md', 'md'], ['bash', 'sh'], ['shell', 'sh']
]);

async function copyCode(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // The selection fallback can work when clipboard permission is unavailable.
  }
  if (!document.execCommand) return false;

  const previous = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.tabIndex = -1;
  field.setAttribute('aria-hidden', 'true');
  field.className = 'chatgpt-codeblock__copy-field';
  document.body.append(field);
  try {
    field.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  }
}

function downloadCode(text: string, language: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  link.href = url;
  link.download = `code.${CODE_FILE_EXTENSIONS.get(language.toLowerCase()) ?? 'txt'}`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function AirplaneRollDiagram() {
  return (
    <figure className="chat-airplane-diagram" dir="rtl">
      <div className="chat-airplane-diagram__views" role="img" aria-label="نمای بالا، محور طولی از دماغه تا دم. نمای روبه‌رو در چرخش، یک بال بالا و بال دیگر پایین است.">
        <div className="chat-airplane-diagram__view" aria-hidden="true">
          <div className="chat-airplane-diagram__canvas" dir="ltr">
            <span className="chat-airplane-diagram__plane" />
            <span className="chat-airplane-diagram__axis" />
            <span className="chat-airplane-diagram__nose">دماغه</span>
            <span className="chat-airplane-diagram__tail">دم</span>
          </div>
          <span>نمای بالا · خط محور طولی</span>
        </div>
        <div className="chat-airplane-diagram__view" aria-hidden="true">
          <div className="chat-airplane-diagram__canvas" dir="ltr">
            <span className="chat-airplane-diagram__roll-plane" />
            <span className="chat-airplane-diagram__roll-center" />
            <span className="chat-airplane-diagram__rise">↑</span>
            <span className="chat-airplane-diagram__fall">↓</span>
          </div>
          <span>نمای روبه‌رو · چرخش رول</span>
        </div>
      </div>
      <figcaption>هواپیما دور محور طولی می‌چرخد و یک بال بالا می‌رود و بال دیگر پایین می‌آید.</figcaption>
    </figure>
  );
}

const ChatMathMarkdown = React.lazy(() => import('./ChatMathMarkdown'));
const HAS_MATH = /\$\$|\$(?![\s$])[^$\r\n]+\$|^ {0,3}```math\b/m;

const StreamingMarkdownContext = React.createContext(false);

/** Lets a code line ask Danoa to explain it. Absent while the answer is still streaming. */
interface CodeLineActions {
  onAskLine: (line: string) => void;
  disabled: boolean;
}
const CodeLineActionsContext = React.createContext<CodeLineActions | null>(null);

/** Where Danoa's question stands; only the newest one can still be answered in the panel. */
interface AskState { isOpen: boolean; onOpen?: () => void }
const AskStateContext = React.createContext<AskState | null>(null);

const AskNote: React.FC<{ content: string }> = ({ content }) => {
  const ask = useContext(AskStateContext);
  const questions = readAskQuestions(content);
  // Not a usable question: show the words rather than losing them.
  if (!questions.length) return <p>{content}</p>;
  return (
    <div className={`ask-note ${ask?.isOpen ? 'is-open' : ''}`} dir="rtl">
      {questions.map((question) => <p key={question.text}><span dir="auto">{question.text}</span></p>)}
      {ask && !ask.isOpen && ask.onOpen ? (
        <button type="button" onClick={ask.onOpen}>گزینه‌ها رو نشونم بده<Icon name="chevron-left" size={14} aria-hidden="true" /></button>
      ) : null}
    </div>
  );
};

const CodeBlockComponent: React.FC<React.ComponentPropsWithoutRef<'pre'>> = ({ children }) => {
  // Markdown's pre element identifies a block even when no language is given.
  const code = React.Children.toArray(children)[0];
  const codeProps = React.isValidElement<{ className?: string; children?: React.ReactNode }>(code) ? code.props : {};
  const className = codeProps.className;
  const codeContent = codeProps.children ?? children;
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'manual' | 'failed'>('idle');
  const codeRef = useRef<HTMLElement>(null);
  const resetCopyTimer = useRef<number>();
  const match = /language-([^\s]+)/.exec(className || '');
  const lang = match ? match[1] : '';
  const isStreaming = useContext(StreamingMarkdownContext);
  const lineActions = useContext(CodeLineActionsContext);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const codeString = String(codeContent).replace(/\n$/, '');
  const isAirplaneRollDiagram = lang === 'danoa-diagram' && codeString.trim() === 'airplane-roll';

  useEffect(() => () => window.clearTimeout(resetCopyTimer.current), []);

  const handleCopy = useCallback(async () => {
    window.clearTimeout(resetCopyTimer.current);
    const copied = await copyCode(codeString);
    if (copied) {
      setCopyStatus('copied');
      resetCopyTimer.current = window.setTimeout(() => setCopyStatus('idle'), 2000);
      return;
    }
    const selection = window.getSelection();
    if (selection && codeRef.current) {
      const range = document.createRange();
      range.selectNodeContents(codeRef.current);
      selection.removeAllRanges();
      selection.addRange(range);
      setCopyStatus('manual');
    } else {
      setCopyStatus('failed');
    }
  }, [codeString]);
  const copied = copyStatus === 'copied';

  if (isAirplaneRollDiagram) return <AirplaneRollDiagram />;
  if (lang === 'danoa-flow') return <StepLesson content={codeString} isStreaming={isStreaming} />;
  if (lang === 'danoa-ask') return isStreaming ? null : <AskNote content={codeString} />;
  if (lang === 'danoa-images') return isStreaming ? null : <TeachingImages content={codeString} />;
  if (lang === 'danoa-image-query') return null;

  const canAskLine = Boolean(lineActions) && !isStreaming && typeof codeContent === 'string';

  return (
    <div className={`chatgpt-codeblock ${copied ? 'is-copied' : ''}`} dir="ltr">
      <div className="chatgpt-codeblock__header">
        <span className="chatgpt-codeblock__lang" dir="rtl" title={lang || 'code'}>{codeLanguageLabel(lang)}</span>
        <div className="chatgpt-codeblock__actions" dir="rtl">
          <button type="button" onClick={handleCopy} className={`chatgpt-codeblock__copy-btn ${copied ? 'is-copied' : ''}`}>
            <Icon name={copied ? 'check' : 'copy'} size={16} aria-hidden="true" />
            <span>{copied ? 'کپی شد' : 'کپی کد'}</span>
          </button>
          <button type="button" onClick={() => downloadCode(codeString, lang)} disabled={isStreaming} className="chatgpt-codeblock__copy-btn">
            <Icon name="download" size={16} aria-hidden="true" />
            <span>دانلود کد</span>
          </button>
        </div>
      </div>
      <span className={`chatgpt-codeblock__status ${copied ? 'visually-hidden' : ''}`} dir="rtl" role="status">
        {copyStatus === 'manual' ? 'کد انتخاب شد. با میان‌بر کپی دستگاه آن را بردار.' : copyStatus === 'failed' ? 'کپی انجام نشد. کد را انتخاب و دستی کپی کن.' : copied ? 'کد کپی شد.' : ''}
      </span>
      <pre className="chatgpt-codeblock__pre">
        <code className={`${className || ''} chatgpt-code-lines`.trim()} ref={codeRef}>
          {typeof codeContent === 'string' ? codeString.split('\n').map((line, lineIndex) => (
            <span
              key={lineIndex}
              className={`code-line ${activeLine === lineIndex ? 'is-active' : ''}`}
              onClick={canAskLine && line.trim() ? () => setActiveLine((current) => current === lineIndex ? null : lineIndex) : undefined}
            >
              <span className="code-line__text">{`${line}\n`}</span>
              {canAskLine && line.trim() ? (
                <button
                  type="button"
                  className="code-line__ask"
                  data-label="این خط چی کار می‌کنه؟"
                  aria-label="این خط چی کار می‌کنه؟"
                  disabled={lineActions?.disabled}
                  onClick={(event) => {
                    event.stopPropagation();
                    setActiveLine(null);
                    lineActions?.onAskLine(line);
                  }}
                >
                  <Icon name="question" size={14} aria-hidden="true" />
                </button>
              ) : null}
            </span>
          )) : codeContent}
        </code>
      </pre>
    </div>
  );
};

const SUGGESTION_ICONS: IconName[] = ['chat-bubble', 'sparkles', 'lightbulb', 'rocket'];

const markdownComponents: Components = {
  h1: ({ children }) => <AnswerHeading level={1}>{children}</AnswerHeading>,
  h2: ({ children }) => <AnswerHeading level={2}>{children}</AnswerHeading>,
  h3: ({ children }) => <AnswerHeading level={3}>{children}</AnswerHeading>,
  h4: ({ children }) => <AnswerHeading level={4}>{children}</AnswerHeading>,
  strong: ({ children }) => <AnswerTerm>{children}</AnswerTerm>,
  ol: ({ children, start, node }) => <AnswerSteps start={start} node={node}>{children}</AnswerSteps>,
  ul: ({ children, className }) => <AnswerBullets className={className}>{children}</AnswerBullets>,
  li: ({ children, className }) => <AnswerItem className={className}>{children}</AnswerItem>,
  pre: CodeBlockComponent,
  code: ({ className, children }) => <code className={`chatgpt-inline-code ${className || ''}`}>{children}</code>,
  table: ({ children }) => <div className="chat-markdown-table" tabIndex={0} role="region" aria-label="جدول پاسخ"><table>{children}</table></div>
};

// Older uploads may have persisted the browser's UTF-8 filename as Latin-1 text.
const displayDocumentName = (name: string): string => {
  if ([...name].some((character) => character.codePointAt(0)! > 0xff)) return name;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from([...name].map((character) => character.charCodeAt(0)))
    );
  } catch { return name; }
};

export function ChatReplyIdentity({ avatar, isWriting = false, isWaiting = false }: { avatar: React.ReactNode; isWriting?: boolean; isWaiting?: boolean }) {
  return (
    <div className={`chat-reply__identity ${isWriting || isWaiting ? 'is-busy' : ''}`} dir="rtl">
      {avatar}
      <span className="chat-reply__name">دانوآ</span>
      {isWriting ? <span className="chat-reply__status">داره می‌نویسه</span> : null}
    </div>
  );
}

const ChatMessageView: React.FC<ChatMessageItemProps> = ({
  message,
  index: _index,
  isLastAssistant,
  isSending,
  documentUploadStatuses,
  renderBotAvatar,
  onRetryStreamMessage,
  onFeedback,
  onOpenStudio,
  onOpenNoaWallet,
  onSendMessage,
  onSearchDeeper,
  onOpenImagePreview,
  askState,
  question,
  lastMessageRef,
  botMessageRef
}) => {
  const isAssistant = message.role === 'assistant';
  const displayContent = getDisplayContent(message);
  const markdownText = React.useMemo(() => withMarkdownLists(displayContent), [displayContent]);
  const [copied, setCopied] = useState(false);
  const feedback = message.feedback ?? null;
  const [isSpeaking, setIsSpeaking] = useState(false);
  // A search-enabled answer can take a while before its first word. Whether the
  // model searches is only known when it answers, so this says it is working,
  // never that it is searching.
  const isWaiting = message.streamStatus === 'streaming' && !displayContent;

  const isStreamingNow = message.streamStatus === 'streaming';
  // An open fence at the end of the text, unless it is one of Danoa's own visuals.
  const fenceParts = isStreamingNow ? displayContent.split('```') : [];
  const isWritingCode = fenceParts.length > 1 && fenceParts.length % 2 === 0 && !fenceParts[fenceParts.length - 1].startsWith('danoa-');
  const lineActions = React.useMemo<CodeLineActions | null>(
    () => (isAssistant && !isStreamingNow ? { onAskLine: (line: string) => onSendMessage(buildExplainLineMessage(line)), disabled: isSending } : null),
    [isAssistant, isStreamingNow, isSending, onSendMessage]
  );
  const answerActions = React.useMemo<AnswerActions | null>(
    () => (isAssistant && !isStreamingNow ? { onAsk: (text: string) => onSendMessage(text), disabled: isSending } : null),
    [isAssistant, isStreamingNow, isSending, onSendMessage]
  );
  const asksChild = React.useMemo(() => isAssistant && !isStreamingNow && Boolean(findAsk(displayContent)), [isAssistant, isStreamingNow, displayContent]);
  const showNextChips = isAssistant && !asksChild && isLastAssistant && (!message.streamStatus || message.streamStatus === 'completed')
    && Boolean(displayContent.trim()) && !message.imageStudioRedirect && !message.billingError;
  // An answer built from a web search that was not already the deepest one.
  const canSearchDeeper = Boolean(onSearchDeeper) && !asksChild && isAssistant && isLastAssistant
    && (!message.streamStatus || message.streamStatus === 'completed')
    && Boolean(message.webSearch?.sources.length || message.webSearch?.queries.length) && message.webSearch?.level !== 'high';
  const nextChips = React.useMemo(() => {
    if (!showNextChips) return [];
    // Suggestions written for this very answer beat the general ones.
    const chips = message.followups?.length
      ? message.followups.map((label, index) => ({ label, icon: SUGGESTION_ICONS[index % SUGGESTION_ICONS.length] }))
      : buildFollowupChips(displayContent);
    // "بیشتر بگرد" and "بیشتر بگو" side by side are too alike to tell apart.
    return canSearchDeeper ? chips.filter((chip) => chip.label !== 'بیشتر بگو') : chips;
  }, [showNextChips, displayContent, canSearchDeeper, message.followups]);

  const handleCopyContent = useCallback(() => {
    if (typeof navigator !== 'undefined' && navigator.clipboard && displayContent) {
      void navigator.clipboard.writeText(withoutTeachingImageData(displayContent));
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
    const spokenText = map?.text.trim() ? map.text : withoutTeachingImageData(displayContent);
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
      // A lesson shows one step at a time: turn to the step being read.
      range?.startContainer.parentElement?.closest('[data-step]')?.dispatchEvent(new CustomEvent(STEP_SPOKEN_EVENT, { bubbles: true }));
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
          <ChatReplyIdentity avatar={renderBotAvatar()} isWriting={message.streamStatus === 'streaming' && !isWaiting} isWaiting={isWaiting} />
          <div className="chat-reply__content" dir={isWaiting ? 'rtl' : 'auto'} ref={contentRef}>
            {displayContent ? (
              <StreamingMarkdownContext.Provider value={message.streamStatus === 'streaming'}>
                <AskStateContext.Provider value={askState ?? null}>
                <AnswerActionsContext.Provider value={answerActions}>
                <TeachContext.Provider value={asksHowTo(question)}>
                <CodeLineActionsContext.Provider value={lineActions}>
                  {HAS_MATH.test(displayContent) ? (
                    <React.Suspense fallback={<ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{markdownText}</ReactMarkdown>}>
                      <ChatMathMarkdown text={markdownText} components={markdownComponents} />
                    </React.Suspense>
                  ) : (
                    <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{markdownText}</ReactMarkdown>
                  )}
                </CodeLineActionsContext.Provider>
                </TeachContext.Provider>
                </AnswerActionsContext.Provider>
                </AskStateContext.Provider>
              </StreamingMarkdownContext.Provider>
            ) : null}
            {isWaiting ? <ChatWaiting /> : null}
            {isStreamingNow && !isWaiting ? (
              isWritingCode ? (
                <ChatThinking label="دارم کد می‌نویسم…" className="chat-thinking--inline" />
              ) : (
                <WritingBalls />
              )
            ) : null}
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
          {(!message.streamStatus || message.streamStatus === 'completed') && displayContent.trim() && !askState?.isOpen ? (
            <ChatReplyActions
              isLatest={isLastAssistant && !asksChild}
              isSending={isSending}
              feedback={feedback}
              onFeedback={(rating) => onFeedback(message, rating)}
              onExplainSimpler={() => onSendMessage(EXPLAIN_SIMPLER_MESSAGE)}
              canSpeak={typeof window !== 'undefined' && 'speechSynthesis' in window}
              isSpeaking={isSpeaking}
              onSpeak={handleSpeak}
              copied={copied}
              onCopy={handleCopyContent}
              onRetry={() => onRetryStreamMessage(message)}
            />
          ) : null}

          {nextChips.length || canSearchDeeper ? (
            <div className="chat-next" role="group" aria-labelledby={`chat-next-title-${message.id ?? message.timestamp}`}>
              <span className="chat-next__title" id={`chat-next-title-${message.id ?? message.timestamp}`}>بعدش چی؟</span>
              {canSearchDeeper ? (
                <button
                  type="button"
                  className="search-deeper"
                  disabled={isSending}
                  onClick={() => onSearchDeeper?.(message)}
                >
                  <span className="search-deeper__art" aria-hidden="true">
                    <WebPlanet size={44} />
                    <span className="search-deeper__lens"><Icon name="search" size={13} /></span>
                  </span>
                  <span className="search-deeper__copy">
                    <strong>بیشتر بگرد</strong>
                    <small>دقیق‌تر می‌گردم؛ یه کم طول می‌کشه</small>
                  </span>
                  <Icon name="chevron-left" size={16} aria-hidden="true" />
                </button>
              ) : null}
              <div className="chat-next__chips">
                {nextChips.map((chip, chipIndex) => (
                  <button
                    key={chip.label}
                    type="button"
                    className="chat-next__chip"
                    style={{ ['--chip-i' as string]: chipIndex }}
                    disabled={isSending}
                    onClick={() => onSendMessage(chip.label)}
                  >
                    <span className="chat-next__chip-icon" aria-hidden="true"><Icon name={chip.icon} size={14} /></span>
                    <span>{chip.label}</span>
                  </button>
                ))}
              </div>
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
              {message.documents.map((document, documentIndex) => {
                const name = displayDocumentName(document.name);
                const fileType = /\.(pdf|txt|md)$/i.exec(name)?.[1]?.toUpperCase() || 'FILE';
                const uploadStatus = documentUploadStatuses?.[documentIndex];
                return (
                  <div className="message-document" key={document.documentId || document.name} title={name}>
                    <span className="message-document__type" aria-hidden="true">{fileType}</span>
                    <span className="message-document__info">
                      <strong className="message-document__name" dir="auto">{name}</strong>
                      {uploadStatus ? (
                        <small role="status">{uploadStatus === 'uploading' ? 'در حال بارگذاری' : uploadStatus === 'pending' ? 'در صف بارگذاری' : 'بارگذاری شد'}</small>
                      ) : document.pageCount > 1 ? <small>{document.pageCount} صفحه</small> : null}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : null}
          <time className="message-time" dateTime={message.timestamp}>{formatMessageTime(message.timestamp)}</time>
        </div>
      )}
    </div>
  );
};

const MemoChatMessageView = React.memo(ChatMessageView);

/**
 * While one answer is being written, the other messages must not be rebuilt on
 * every new word. The parent passes new callbacks on each render, so the view
 * gets steady stand-ins that always call the newest ones.
 */
export const ChatMessageItem: React.FC<ChatMessageItemProps> = (props) => {
  const latest = useRef(props);
  latest.current = props;
  const [steady] = useState(() => ({
    renderBotAvatar: () => latest.current.renderBotAvatar(),
    onRetryStreamMessage: (message: ChatMessage) => latest.current.onRetryStreamMessage(message),
    onFeedback: (message: ChatMessage, rating: 'up' | 'down' | null) => latest.current.onFeedback(message, rating),
    onOpenStudio: (handoff?: ImageStudioHandoff) => latest.current.onOpenStudio(handoff),
    onOpenNoaWallet: () => latest.current.onOpenNoaWallet(),
    onSendMessage: (text?: string) => latest.current.onSendMessage(text),
    onSearchDeeper: (message: ChatMessage) => latest.current.onSearchDeeper?.(message),
    onOpenImagePreview: (image: ImagePreviewState) => latest.current.onOpenImagePreview(image),
    onOpenAsk: () => latest.current.askState?.onOpen?.()
  }));
  const isOpen = props.askState?.isOpen;
  const canOpen = Boolean(props.askState?.onOpen);
  const askState = React.useMemo(
    () => (isOpen === undefined ? undefined : { isOpen, onOpen: canOpen ? steady.onOpenAsk : undefined }),
    [isOpen, canOpen, steady]
  );
  const { onOpenAsk: _onOpenAsk, onSearchDeeper, ...handlers } = steady;
  return (
    <MemoChatMessageView
      {...props}
      {...handlers}
      onSearchDeeper={props.onSearchDeeper ? onSearchDeeper : undefined}
      askState={askState}
    />
  );
};

