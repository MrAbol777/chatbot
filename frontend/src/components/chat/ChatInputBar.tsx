import React from 'react';
import Icon, { type IconName } from '../Icon';
import ImageAttachmentList from './ImageAttachmentList';
import { ImageAttachment, DocumentAttachment } from '../../types/chat.types';
import { WebSearchControl, type WebSearchControlProps } from './WebSearchControl';

export const ATTACHMENT_MENU_ID = 'chat-attachment-menu';
const COMPOSER_MENU_ITEM_SELECTOR = ':is([role="menuitem"], [role="menuitemcheckbox"])';
const MENU_VIEWPORT_GUTTER = 16;

export const ATTACHMENT_MENU_ITEMS: ReadonlyArray<{
  id: 'image' | 'camera' | 'file';
  label: string;
  description: string;
  icon: IconName;
  comingSoon?: boolean;
}> = [
  {
    id: 'image',
    label: 'افزودن تصویر',
    description: 'JPG، PNG یا WebP',
    icon: 'attach-image'
  },
  {
    id: 'camera',
    label: 'دوربین',
    description: 'عکس بگیر و بفرست',
    icon: 'camera'
  },
  {
    id: 'file',
    label: 'افزودن فایل',
    description: 'PDF، TXT یا Markdown',
    icon: 'file-text'
  }
];

interface ChatInputBarProps {
  attachments: ImageAttachment[];
  documentAttachments: DocumentAttachment[];
  isMobileKeyboardOpen: boolean;
  onRemoveDocument: (id: string) => void;
  onRetryUpload: (id: string) => void;
  onRemoveAttachment: (id: string) => void;
  isRecording: boolean;
  isFinalizingRecording?: boolean;
  isSending: boolean;
  shouldShowSendAction: boolean;
  canSendMessage: boolean;
  inputValue: string;
  codeMode: boolean;
  onToggleCodeMode: () => void;
  onInputChange: (value: string) => void;
  onSendMessage: () => void;
  onStopResponse: () => void;
  onStartRecording: () => void;
  onConfirmRecording: () => void;
  onCancelRecording: () => void;
  attachmentMenuOpen: boolean;
  onAttachmentMenuOpenChange: (open: boolean) => void;
  onPickImage: () => void;
  onPickCamera: () => void;
  onPickFile: () => void;
  cameraInputRef: React.RefObject<HTMLInputElement>;
  imageInputRef: React.RefObject<HTMLInputElement>;
  fileInputRef: React.RefObject<HTMLInputElement>;
  imageAccept: string;
  onImageSelect: (event: React.ChangeEvent<HTMLInputElement>) => void | Promise<void>;
  onFileSelect: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onDropFiles: (files: File[]) => void;
  messageInputRef: React.RefObject<HTMLTextAreaElement>;
  attachmentBoxRef: React.RefObject<HTMLDivElement>;
  inputAreaRef: React.RefObject<HTMLElement>;
  setIsMobileKeyboardOpen: (open: boolean) => void;
  keyboardDismissedWhileFocusedRef: React.MutableRefObject<boolean>;
  showStarterTools: boolean;
  onOpenStarterIdeas: () => void;
  starterIdeasOpen?: boolean;
  /** Search settings for the tools menu when the server offers search. */
  webSearch?: WebSearchControlProps;
}

export const ChatInputBar: React.FC<ChatInputBarProps> = ({
  attachments,
  documentAttachments,
  isMobileKeyboardOpen,
  onRemoveDocument,
  onRetryUpload,
  onRemoveAttachment,
  isRecording,
  isFinalizingRecording = false,
  isSending,
  shouldShowSendAction,
  canSendMessage,
  inputValue,
  codeMode,
  onToggleCodeMode,
  onInputChange,
  onSendMessage,
  onStopResponse,
  onStartRecording,
  onConfirmRecording,
  onCancelRecording,
  attachmentMenuOpen,
  onAttachmentMenuOpenChange,
  onPickImage,
  onPickCamera,
  onPickFile,
  cameraInputRef,
  imageInputRef,
  fileInputRef,
  imageAccept,
  onImageSelect,
  onFileSelect,
  onDropFiles,
  messageInputRef,
  attachmentBoxRef,
  inputAreaRef,
  setIsMobileKeyboardOpen,
  keyboardDismissedWhileFocusedRef,
  showStarterTools,
  onOpenStarterIdeas,
  starterIdeasOpen = false,
  webSearch
}) => {
  const plusButtonRef = React.useRef<HTMLButtonElement>(null);
  const composerRef = React.useRef<HTMLDivElement>(null);
  const popupRef = React.useRef<HTMLDivElement>(null);
  const wasMenuOpenRef = React.useRef(false);
  const isComposingRef = React.useRef(false);
  const [fileOverComposer, setFileOverComposer] = React.useState(false);
  const [filesExpanded, setFilesExpanded] = React.useState(false);
  const filesSummaryRef = React.useRef<HTMLButtonElement>(null);
  const filesCollapseRef = React.useRef<HTMLButtonElement>(null);
  const codeModeUnavailable = attachments.length > 0;
  const activeModes: Array<{ label: string; icon: IconName; turnOff: () => void; disabledReason?: string }> = [];
  if (codeMode) activeModes.push({ label: 'حالت کد', icon: 'code', turnOff: onToggleCodeMode });
  if (webSearch?.on) {
    activeModes.push({
      label: 'جستجوی عمیق',
      icon: 'globe',
      turnOff: () => webSearch.onToggle(false),
      disabledReason: webSearch.disabledReason
    });
  }

  const prepareStarterDraft = (prompt: string, pickFile = false) => {
    onInputChange(prompt);
    if (pickFile) onPickFile();
    else messageInputRef.current?.focus();
  };

  React.useEffect(() => {
    if (!isMobileKeyboardOpen || documentAttachments.length === 0) setFilesExpanded(false);
  }, [isMobileKeyboardOpen, documentAttachments.length]);

  React.useLayoutEffect(() => {
    const composer = composerRef.current;
    const trigger = plusButtonRef.current;
    const menu = popupRef.current;
    if (!attachmentMenuOpen || !composer || !trigger || !menu) return;

    const viewport = window.visualViewport;
    const positionMenu = () => {
      const bounds = composer.getBoundingClientRect();
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
      const above = bounds.top - viewportTop - MENU_VIEWPORT_GUTTER;
      const below = viewportBottom - bounds.bottom - MENU_VIEWPORT_GUTTER;
      const openBelow = menu.scrollHeight + 2 > above && below > above;
      const maxOffset = Math.max(0, bounds.width - menu.offsetWidth);
      const offset = Math.max(0, Math.min(maxOffset, bounds.right - trigger.getBoundingClientRect().right));

      menu.dataset.placement = openBelow ? 'below' : 'above';
      menu.style.setProperty('--attachment-menu-height', `${Math.max(0, openBelow ? below : above)}px`);
      menu.style.setProperty('--attachment-menu-offset', `${offset}px`);
    };

    let resizeTimer = 0;
    const handleResize = () => {
      positionMenu();
      // The responsive layout can move the composer after its size changes.
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(positionMenu, 200);
    };

    positionMenu();
    const composerResizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(handleResize);
    composerResizeObserver?.observe(composer);
    composerResizeObserver?.observe(menu);
    window.addEventListener('resize', handleResize);
    viewport?.addEventListener('resize', handleResize);
    viewport?.addEventListener('scroll', positionMenu);
    return () => {
      window.clearTimeout(resizeTimer);
      composerResizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      viewport?.removeEventListener('resize', handleResize);
      viewport?.removeEventListener('scroll', positionMenu);
    };
  }, [attachmentMenuOpen, isMobileKeyboardOpen]);

  // Keyboard flow: focus the first usable item on open, hand focus back on close.
  React.useEffect(() => {
    if (attachmentMenuOpen) {
      popupRef.current?.querySelector<HTMLButtonElement>(`${COMPOSER_MENU_ITEM_SELECTOR}:not([aria-disabled="true"])`)?.focus();
    } else if (wasMenuOpenRef.current) {
      const active = document.activeElement;
      if (!active || active === document.body || popupRef.current?.contains(active)) {
        plusButtonRef.current?.focus({ preventScroll: true });
      }
    }
    wasMenuOpenRef.current = attachmentMenuOpen;
  }, [attachmentMenuOpen]);

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') {
      return;
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(COMPOSER_MENU_ITEM_SELECTOR)
    );
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = index;
    if (event.key === 'ArrowDown') next = (index + 1) % items.length;
    else if (event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else next = items.length - 1;
    items[next]?.focus();
  };

  const handleMenuItem = (id: 'image' | 'camera' | 'file') => {
    if (id === 'image') onPickImage();
    else if (id === 'camera') onPickCamera();
    else onPickFile();
  };

  return (
    <footer
      className="input-area danoa-input-area chat-composer"
      ref={inputAreaRef}
      data-file-drag-over={fileOverComposer || undefined}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = isRecording ? 'none' : 'copy';
        setFileOverComposer(!isRecording);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFileOverComposer(false);
      }}
      onDrop={(event) => {
        const files = Array.from(event.dataTransfer.files);
        if (!files.length) return;
        event.preventDefault();
        setFileOverComposer(false);
        if (!isRecording) onDropFiles(files);
      }}
    >
      <div className="input-shell danoa-input-shell">
        <ImageAttachmentList
          attachments={attachments}
          onRetryUpload={onRetryUpload}
          onRemoveAttachment={onRemoveAttachment}
        />
        {documentAttachments.length > 0 ? (
          <>
            {isMobileKeyboardOpen && !filesExpanded ? (
              <button
                ref={filesSummaryRef}
                type="button"
                className="document-attachment-summary"
                onClick={(event) => {
                  setFilesExpanded(true);
                  if (event.detail === 0) window.requestAnimationFrame(() => filesCollapseRef.current?.focus());
                }}
                aria-expanded={false}
              >
                <Icon name="file-text" size={18} aria-hidden="true" />
                <span>{new Intl.NumberFormat('fa-IR').format(documentAttachments.length)} فایل انتخاب‌شده</span>
                <small>مشاهده</small>
              </button>
            ) : (
              <div id="chat-document-attachments" className="document-attachment-list" aria-label="فایل‌های انتخاب‌شده">
                <div className="document-attachment-list__head">
                  <strong>پیوست‌های این پیام</strong>
                  {isMobileKeyboardOpen ? (
                    <button ref={filesCollapseRef} type="button" onClick={(event) => {
                      setFilesExpanded(false);
                      if (event.detail === 0) window.requestAnimationFrame(() => filesSummaryRef.current?.focus());
                    }} aria-label="جمع کردن پیوست‌ها">جمع کردن</button>
                  ) : (
                    <span>{new Intl.NumberFormat('fa-IR').format(documentAttachments.length)} فایل</span>
                  )}
                </div>
                <div className="document-attachment-list__items">
                  {documentAttachments.map((attachment) => (
                    <div className="document-attachment-chip" key={attachment.id}>
                      <span className="document-attachment-chip__icon"><Icon name="file-text" size={18} aria-hidden="true" /></span>
                      <span className="document-attachment-chip__copy">
                        <strong dir="auto" title={attachment.file.name}>{attachment.file.name}</strong>
                        <small role={attachment.error ? 'alert' : attachment.status === 'uploading' ? 'status' : undefined}>
                          {attachment.error || (attachment.status === 'uploading' ? 'در حال بارگذاری' : attachment.status === 'uploaded' ? 'بارگذاری شد' : 'آمادهٔ ارسال')}
                        </small>
                      </span>
                      <button type="button" aria-label={`حذف فایل ${attachment.file.name}`} onClick={() => onRemoveDocument(attachment.id)}>
                        <Icon name="x-close" size={16} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : null}

        <div ref={composerRef} className={`composer-row danoa-composer-capsule chatgpt-composer-capsule ${isRecording ? 'recording' : ''} ${shouldShowSendAction ? 'has-action' : 'voice-action'}`}>
          {!isRecording ? (
            <div className="attachment-rail chatgpt-attachment-rail">
              <div className="attachment-box attachment-tools" ref={attachmentBoxRef}>
                <button
                  ref={plusButtonRef}
                  className={`attach-btn danoa-attach-circle chatgpt-plus-circle ${attachmentMenuOpen ? 'is-open' : ''}`}
                  type="button"
                  aria-label={codeMode ? 'ابزارهای پیام، حالت کد روشن است' : 'ابزارهای پیام'}
                  title={attachmentMenuOpen ? 'بستن ابزارهای پیام' : 'ابزارها و پیوست‌ها'}
                  aria-haspopup="menu"
                  aria-expanded={attachmentMenuOpen}
                  aria-controls={attachmentMenuOpen ? ATTACHMENT_MENU_ID : undefined}
                  onClick={() => onAttachmentMenuOpenChange(!attachmentMenuOpen)}
                >
                  <Icon name={attachmentMenuOpen ? 'x-close' : 'plus'} size={20} aria-hidden="true" />
                </button>
                {attachmentMenuOpen ? (
                  <div
                    id={ATTACHMENT_MENU_ID}
                    ref={popupRef}
                    className="attachment-popup chatgpt-attachment-popup"
                    role="menu"
                    aria-label="ابزارهای پیام"
                    onKeyDown={handleMenuKeyDown}
                    onBlur={(event) => {
                      const next = event.relatedTarget;
                      if (next && next !== plusButtonRef.current && !event.currentTarget.contains(next)) {
                        // Let the browser finish moving focus before removing the menu.
                        window.requestAnimationFrame(() => onAttachmentMenuOpenChange(false));
                      }
                    }}
                  >
                    <div className="attachment-popup__section" role="group" aria-label="حالت پاسخ">
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        className="attachment-popup__mode"
                        aria-checked={codeMode}
                        aria-disabled={codeModeUnavailable || undefined}
                        tabIndex={-1}
                        onClick={() => {
                          if (codeModeUnavailable) return;
                          onToggleCodeMode();
                          onAttachmentMenuOpenChange(false);
                        }}
                      >
                        <span className="attachment-popup__icon" aria-hidden="true">
                          <Icon name="code" size={18} />
                        </span>
                        <span className="attachment-popup__copy">
                          <strong>حالت کد</strong>
                          <small>{codeModeUnavailable ? 'با تصویر پیوست در دسترس نیست' : 'اول کد، بعد توضیح کوتاه'}</small>
                        </span>
                        <span className="attachment-popup__mode-state" aria-hidden="true">
                          {codeMode ? <Icon name="check" size={16} /> : null}
                        </span>
                      </button>
                    </div>
                    {webSearch ? <WebSearchControl {...webSearch} onRequestClose={() => onAttachmentMenuOpenChange(false)} /> : null}
                    <div className="attachment-popup__separator" role="separator" />
                    <div className="attachment-popup__section" role="group" aria-label="پیوست‌ها">
                      {ATTACHMENT_MENU_ITEMS.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="menuitem"
                          tabIndex={-1}
                          title={item.description}
                          className={item.comingSoon ? 'is-coming-soon' : undefined}
                          aria-disabled={item.comingSoon ? true : undefined}
                          onClick={item.comingSoon ? undefined : () => handleMenuItem(item.id)}
                        >
                          <span className="attachment-popup__icon" aria-hidden="true">
                            <Icon name={item.icon} size={18} />
                          </span>
                          <span className="attachment-popup__copy">
                            <strong>{item.label}</strong>
                          </span>
                          {item.comingSoon ? <span className="attachment-popup__badge">به‌زودی</span> : null}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
                <input ref={imageInputRef} type="file" accept={imageAccept} multiple hidden onChange={onImageSelect} />
                <input ref={fileInputRef} type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" multiple hidden onChange={onFileSelect} />
                <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" hidden onChange={onImageSelect} />
              </div>
            </div>
          ) : null}

          {/* Center: Textarea Message Field */}
          <div className={`composer-card danoa-composer-inner chatgpt-composer-inner ${isRecording ? 'recording' : ''} ${canSendMessage ? 'ready' : ''}`}>
            <div className="composer-main">
              <div className="message-field">
                <textarea
                  ref={messageInputRef}
                  dir={inputValue ? 'auto' : 'rtl'}
                  rows={1}
                  value={inputValue}
                  readOnly={isRecording}
                  aria-live={isRecording ? 'polite' : undefined}
                  onChange={(event) => onInputChange(event.target.value)}
                  onCompositionStart={() => { isComposingRef.current = true; }}
                  onCompositionEnd={() => { isComposingRef.current = false; }}
                  onFocus={() => {
                    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1199px), (pointer: coarse)').matches) {
                      keyboardDismissedWhileFocusedRef.current = false;
                      setIsMobileKeyboardOpen(true);
                    }
                  }}
                  onPointerDown={() => {
                    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1199px), (pointer: coarse)').matches) {
                      keyboardDismissedWhileFocusedRef.current = false;
                      setIsMobileKeyboardOpen(true);
                    }
                  }}
                  onBlur={() => {
                    if (typeof window !== 'undefined') {
                      window.setTimeout(() => {
                        if (document.activeElement !== messageInputRef.current) {
                          setIsMobileKeyboardOpen(false);
                        }
                      }, 0);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      if (isComposingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                      event.preventDefault();
                      onSendMessage();
                    }
                  }}
                  placeholder={isRecording ? 'در حال گوش دادن… صحبت کن' : 'پیامت را بنویس…'}
                  aria-label="نوشتن پیام"
                />
              </div>
            </div>
          </div>

          {/* Recording confirms a transcript into the draft; sending stays explicit. */}
          <div className="composer-actions danoa-composer-actions chatgpt-composer-actions">
            {isRecording ? (
              <div className={`chatgpt-recording-actions ${isFinalizingRecording ? 'is-finalizing' : ''}`} aria-busy={isFinalizingRecording}>
                <span className="chatgpt-recording-pulse" aria-hidden="true" />
                <span className="visually-hidden" role="status">{isFinalizingRecording ? 'در حال تبدیل صدا به متن' : 'در حال ضبط صدا'}</span>
                <button className="confirm-btn chatgpt-confirm-btn" type="button" onClick={onConfirmRecording} disabled={isFinalizingRecording} aria-label="تأیید ورودی صوتی">
                  {isFinalizingRecording ? <span className="chatgpt-btn-spinner" aria-hidden="true" /> : null}
                  تأیید
                </button>
                <button className="cancel-btn chatgpt-cancel-btn" type="button" onClick={onCancelRecording} disabled={isFinalizingRecording} aria-label="لغو ضبط صدا">
                  لغو
                </button>
              </div>
            ) : isSending ? (
              <button
                className="send-btn danoa-send-circle chatgpt-send-circle show-stop"
                type="button"
                onClick={onStopResponse}
                aria-label="توقف پاسخ"
                title="توقف پاسخ"
              >
                <span className="action-icon action-icon-stop" aria-hidden="true">
                  <Icon name="stop" size={18} />
                </span>
              </button>
            ) : shouldShowSendAction ? (
              <button
                className="send-btn danoa-send-circle chatgpt-send-circle show-send"
                type="button"
                onClick={onSendMessage}
                aria-label="ارسال پیام"
                title="ارسال پیام"
                disabled={!canSendMessage}
              >
                <span className="action-icon action-icon-send" aria-hidden="true">
                  <Icon name="arrow-up" size={18} />
                </span>
              </button>
            ) : (
              <div className="chatgpt-idle-actions">
                <button
                  type="button"
                  className="chatgpt-action-mic-btn"
                  onClick={onStartRecording}
                  aria-label="ورودی صوتی"
                  title="شروع ضبط صدا"
                >
                  <Icon name="mic" size={20} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
          {!isRecording && activeModes.length > 0 ? (
            <div className="chat-composer__active-modes" role="group" aria-label="ابزارهای فعال">
              {activeModes.map(({ label, icon, turnOff, disabledReason }) => (
                <button
                  key={icon}
                  type="button"
                  className="chat-composer__active-mode"
                  aria-label={`خاموش کردن ${label}`}
                  aria-disabled={Boolean(disabledReason) || undefined}
                  title={disabledReason || `خاموش کردن ${label}`}
                  onClick={() => {
                    if (disabledReason) {
                      webSearch?.onBlockedClick?.(disabledReason);
                      return;
                    }
                    turnOff();
                    if (attachmentMenuOpen) onAttachmentMenuOpenChange(false);
                    plusButtonRef.current?.focus({ preventScroll: true });
                  }}
                >
                  <span className="chat-composer__active-mode-pill">
                    <Icon name={icon} size={14} aria-hidden="true" />
                    {label}
                    <Icon name="x-close" size={14} aria-hidden="true" />
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {showStarterTools ? (
          <section id="chat-starter-ideas" className="chat-starter-tools" aria-label="جرقه‌های شروع" dir="rtl">
            <div className="chat-starter-tools__heading">
              <span><Icon name="sparkles" size={17} aria-hidden="true" />جرقه‌های شروع</span>
              <button
                type="button"
                className="chat-starter-tools__more"
                onClick={onOpenStarterIdeas}
                aria-haspopup="dialog"
                aria-expanded={starterIdeasOpen}
              >
                ایده‌های بیشتر
                <Icon name="chevron-left" size={15} aria-hidden="true" />
              </button>
            </div>
            <nav className="chat-starter-tools__items" aria-label="مسیرهای شروع گفتگو">
              <button type="button" className="chat-starter-tools__button" onClick={() => prepareStarterDraft('این فایل را خلاصه کن و نکات مهمش را جدا بنویس.', true)}>
                <span className="chat-starter-tools__icon"><Icon name="file-text" size={20} aria-hidden="true" /></span>
                <span className="chat-starter-tools__copy"><strong>فایل را بفهم</strong><small>خلاصه و نکته‌ها</small></span>
              </button>
              <button type="button" className="chat-starter-tools__button" onClick={() => prepareStarterDraft('برای این ایده چند مسیر خلاقانه پیشنهاد بده.')}>
                <span className="chat-starter-tools__icon"><Icon name="sparkles" size={20} aria-hidden="true" /></span>
                <span className="chat-starter-tools__copy"><strong>ایده را بپرور</strong><small>چند مسیر تازه</small></span>
              </button>
              <button type="button" className="chat-starter-tools__button" onClick={() => prepareStarterDraft('یک تصویر از جنگلی مه‌آلود در نور صبح بساز.')}>
                <span className="chat-starter-tools__icon"><Icon name="studio-image" size={20} aria-hidden="true" /></span>
                <span className="chat-starter-tools__copy"><strong>تصویر بساز</strong><small>از یک توصیف</small></span>
              </button>
            </nav>
          </section>
        ) : null}

        <p className="danoa-disclaimer">دانوآ ممکن است اشتباه کند. نتایج را بررسی کنید.</p>
      </div>
    </footer>
  );
};
