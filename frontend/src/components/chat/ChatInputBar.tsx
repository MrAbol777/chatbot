import React from 'react';
import Icon, { type IconName } from '../Icon';
import ImageAttachmentList from './ImageAttachmentList';
import { ImageAttachment, DocumentAttachment } from '../../types/chat.types';
import { type WebSearchControlProps } from './WebSearchControl';
import { WEB_SEARCH_LEVEL_COPY } from '../../services/webSearch';

export const ATTACHMENT_MENU_ID = 'chat-attachment-menu';
const COMPOSER_MENU_ITEM_SELECTOR = ':is([role="menuitem"], [role="menuitemcheckbox"])';
const MENU_VIEWPORT_GUTTER = 16;
const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

const toPersianDigits = (value: string) => value.replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)] || digit);

const formatRecordingTimerFa = (totalSeconds: number) => {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return toPersianDigits(`${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`);
};

export const ATTACHMENT_MENU_ITEMS: ReadonlyArray<{
  id: 'image' | 'camera' | 'file';
  label: string;
  description: string;
  icon: IconName;
  isFormatList?: boolean;
  comingSoon?: boolean;
}> = [
  {
    id: 'image',
    label: 'افزودن تصویر',
    description: 'JPG · PNG · WebP',
    icon: 'attach-image',
    isFormatList: true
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
    description: 'PDF · TXT · Markdown',
    icon: 'file-text',
    isFormatList: true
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
  onStartFileSummary?: () => void;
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
  onStartFileSummary,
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
  const [recordingSeconds, setRecordingSeconds] = React.useState(0);
  const [searchLevelMenuOpen, setSearchLevelMenuOpen] = React.useState(false);
  const [isTouchDevice, setIsTouchDevice] = React.useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false
  );
  const searchPillRef = React.useRef<HTMLDivElement>(null);
  const searchLevelTriggerRef = React.useRef<HTMLButtonElement>(null);
  const searchLevelItemRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const searchLevelMenuId = React.useId();
  const filesSummaryRef = React.useRef<HTMLButtonElement>(null);
  const filesCollapseRef = React.useRef<HTMLButtonElement>(null);
  const codeModeUnavailable = attachments.length > 0;
  const currentSearchLevel = webSearch
    ? webSearch.options.levels.find((item) => item.level === webSearch.level) || null
    : null;

  const prepareStarterDraft = (prompt: string) => {
    onInputChange(prompt);
    window.requestAnimationFrame(() => {
      const textarea = messageInputRef.current;
      if (!textarea) return;
      textarea.focus();
      const end = prompt.length;
      textarea.setSelectionRange(end, end);
    });
  };

  // On desktop the cursor is ready in the message box when the chat opens. Touch
  // devices are left alone, so their keyboard does not jump up by itself.
  React.useEffect(() => {
    if (typeof window.matchMedia !== 'function' || !window.matchMedia('(pointer: fine)').matches) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    if (document.querySelector('[aria-modal="true"]')) return;
    messageInputRef.current?.focus({ preventScroll: true });
  }, [messageInputRef]);

  React.useEffect(() => {
    if (!isRecording) {
      setRecordingSeconds(0);
      return undefined;
    }
    if (isFinalizingRecording) return undefined;
    const intervalId = window.setInterval(() => {
      setRecordingSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [isRecording, isFinalizingRecording]);

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mediaQuery = window.matchMedia('(pointer: coarse)');
    setIsTouchDevice(mediaQuery.matches);
    const handleChange = (event: MediaQueryListEvent) => setIsTouchDevice(event.matches);
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }
    return undefined;
  }, []);

  const visibleAttachmentItems = React.useMemo(
    () => ATTACHMENT_MENU_ITEMS.filter((item) => item.id !== 'camera' || isTouchDevice),
    [isTouchDevice]
  );

  React.useEffect(() => {
    if (!isMobileKeyboardOpen || documentAttachments.length === 0) setFilesExpanded(false);
  }, [isMobileKeyboardOpen, documentAttachments.length]);

  React.useEffect(() => {
    if (!webSearch?.on || Boolean(webSearch?.disabledReason) || attachmentMenuOpen || isRecording) {
      setSearchLevelMenuOpen(false);
    }
  }, [webSearch?.on, webSearch?.disabledReason, attachmentMenuOpen, isRecording]);

  React.useEffect(() => {
    if (!searchLevelMenuOpen) return undefined;
    const handlePointerDown = (event: PointerEvent) => {
      if (!searchPillRef.current?.contains(event.target as Node)) {
        setSearchLevelMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [searchLevelMenuOpen]);

  React.useEffect(() => {
    if (!searchLevelMenuOpen || !webSearch) return;
    const selectedIndex = Math.max(0, webSearch.options.levels.findIndex((item) => item.level === webSearch.level));
    searchLevelItemRefs.current[selectedIndex]?.focus();
  }, [searchLevelMenuOpen, webSearch?.level, webSearch?.options.levels]);

  const handleSearchLevelKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const levels = webSearch?.options.levels || [];
    if (!levels.length || !['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      setSearchLevelMenuOpen(false);
      searchLevelTriggerRef.current?.focus();
      return;
    }
    const index = searchLevelItemRefs.current.findIndex((node) => node === document.activeElement);
    let next = index;
    if (event.key === 'ArrowDown') next = (index + 1) % levels.length;
    else if (event.key === 'ArrowUp') next = (index - 1 + levels.length) % levels.length;
    else if (event.key === 'Home') next = 0;
    else next = levels.length - 1;
    searchLevelItemRefs.current[next]?.focus();
  };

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
      const menuHeight = menu.scrollHeight || menu.offsetHeight;
      const openBelow = showStarterTools
        ? below >= menuHeight + 12 || below >= above
        : menuHeight + 2 > above && below > above;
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
  }, [attachmentMenuOpen, isMobileKeyboardOpen, showStarterTools]);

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
          {/* Row 1: Textarea Message Field */}
          <div className={`composer-card danoa-composer-inner chatgpt-composer-inner ${isRecording ? 'recording' : ''} ${canSendMessage ? 'ready' : ''}`}>
            <div className="composer-main">
              <div className="message-field">
                <textarea
                  id="chat-composer-input"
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
                  placeholder={
                    isRecording
                      ? isFinalizingRecording
                        ? 'در حال تبدیل صدا به متن…'
                        : 'صحبت کن، صدات اینجا نوشته می‌شه…'
                      : 'پیامت را بنویس…'
                  }
                  aria-label="نوشتن پیام"
                />
              </div>
            </div>
          </div>

          {/* Row 2: Attachments, Quick Modes, Voice & Send */}
          <div className="chat-composer__toolbar">
            {!isRecording ? (
              <div className="chat-composer__toolbar-start">
                <div className="attachment-rail chatgpt-attachment-rail">
                  <div className="attachment-box attachment-tools" ref={attachmentBoxRef}>
                    <button
                      ref={plusButtonRef}
                      className={`attach-btn danoa-attach-circle chatgpt-plus-circle ${attachmentMenuOpen ? 'is-open' : ''}`}
                      type="button"
                      aria-label={attachmentMenuOpen ? 'بستن منوی پیوست‌ها' : 'افزودن پیوست'}
                      title={attachmentMenuOpen ? 'بستن منوی پیوست‌ها' : 'افزودن تصویر یا فایل'}
                      aria-haspopup="menu"
                      aria-expanded={attachmentMenuOpen}
                      aria-controls={attachmentMenuOpen ? ATTACHMENT_MENU_ID : undefined}
                      onClick={() => {
                        setSearchLevelMenuOpen(false);
                        onAttachmentMenuOpenChange(!attachmentMenuOpen);
                      }}
                    >
                      <Icon name="plus" size={20} className="chatgpt-plus-circle__icon" aria-hidden="true" />
                    </button>
                    {attachmentMenuOpen ? (
                      <div
                        id={ATTACHMENT_MENU_ID}
                        ref={popupRef}
                        className="attachment-popup chatgpt-attachment-popup"
                        role="menu"
                        aria-label="پیوست‌ها"
                        onKeyDown={handleMenuKeyDown}
                        onBlur={(event) => {
                          const next = event.relatedTarget;
                          if (next && next !== plusButtonRef.current && !event.currentTarget.contains(next)) {
                            // Let the browser finish moving focus before removing the menu.
                            window.requestAnimationFrame(() => onAttachmentMenuOpenChange(false));
                          }
                        }}
                      >
                        <div className="attachment-popup__head" aria-hidden="true">
                          افزودن پیوست
                        </div>
                        <div className="attachment-popup__section" role="group" aria-label="پیوست‌ها">
                          {visibleAttachmentItems.map((item) => (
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
                                {item.isFormatList ? (
                                  <small className="attachment-popup__formats">
                                    <bdi dir="ltr">{item.description}</bdi>
                                  </small>
                                ) : (
                                  <small>{item.description}</small>
                                )}
                              </span>
                              {item.comingSoon ? <span className="attachment-popup__badge">به‌زودی</span> : null}
                            </button>
                          ))}
                        </div>
                        {!isTouchDevice ? (
                          <div className="attachment-popup__footer" aria-hidden="true">
                            یا فایل را مستقیم اینجا رها کن
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    <input ref={imageInputRef} type="file" accept={imageAccept} multiple hidden onChange={onImageSelect} />
                    <input ref={fileInputRef} type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" multiple hidden onChange={onFileSelect} />
                    <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" hidden onChange={onImageSelect} />
                  </div>
                </div>

                <span className="chat-composer__toolbar-divider" aria-hidden="true" />

                {webSearch ? (
                  <div
                    ref={searchPillRef}
                    className={`chat-composer__search-pill ${webSearch.on ? 'is-active' : ''} ${searchLevelMenuOpen ? 'is-menu-open' : ''}`}
                  >
                    <button
                      type="button"
                      className="chat-composer__search-toggle"
                      aria-pressed={webSearch.on}
                      aria-disabled={Boolean(webSearch.disabledReason) || undefined}
                      title={webSearch.disabledReason || 'جستجو در اینترنت برای پیام بعدی'}
                      onClick={() => {
                        if (webSearch.disabledReason) {
                          webSearch.onBlockedClick?.(webSearch.disabledReason);
                          return;
                        }
                        setSearchLevelMenuOpen(false);
                        webSearch.onToggle(!webSearch.on);
                      }}
                    >
                      <Icon name="globe" size={15} aria-hidden="true" />
                      <span>جستجوی عمیق</span>
                    </button>
                    {webSearch.on && webSearch.options.levels.length > 1 && currentSearchLevel ? (
                      <>
                        <span className="chat-composer__search-sep" aria-hidden="true" />
                        <button
                          ref={searchLevelTriggerRef}
                          type="button"
                          className="chat-composer__search-level-trigger"
                          aria-haspopup="menu"
                          aria-expanded={searchLevelMenuOpen}
                          aria-controls={searchLevelMenuOpen ? searchLevelMenuId : undefined}
                          aria-label={`سطح جستجو: ${currentSearchLevel.label}`}
                          disabled={Boolean(webSearch.disabledReason)}
                          onClick={() => {
                            if (attachmentMenuOpen) onAttachmentMenuOpenChange(false);
                            setSearchLevelMenuOpen((open) => !open);
                          }}
                        >
                          <span>{currentSearchLevel.label}</span>
                          <Icon name="chevron-down" size={12} className="chat-composer__search-chevron" aria-hidden="true" />
                        </button>
                      </>
                    ) : null}
                    {searchLevelMenuOpen && webSearch.on ? (
                      <div
                        id={searchLevelMenuId}
                        className="chat-composer__level-popover"
                        role="menu"
                        aria-label="عمق جستجوی وب"
                        onKeyDown={handleSearchLevelKeyDown}
                      >
                        <div className="chat-composer__level-popover-head">عمق جستجو</div>
                        {webSearch.options.levels.map((item, index) => {
                          const copy = WEB_SEARCH_LEVEL_COPY[item.level];
                          const selected = item.level === webSearch.level;
                          return (
                            <button
                              key={item.level}
                              ref={(node) => { searchLevelItemRefs.current[index] = node; }}
                              type="button"
                              role="menuitemradio"
                              aria-checked={selected}
                              className={`chat-composer__level-option ${selected ? 'is-selected' : ''}`}
                              tabIndex={-1}
                              onClick={() => {
                                webSearch.onSelectLevel(item.level);
                                setSearchLevelMenuOpen(false);
                                searchLevelTriggerRef.current?.focus();
                              }}
                            >
                              <span className="chat-composer__level-option-copy">
                                <strong>{copy.label}</strong>
                                <small>{copy.hint}</small>
                              </span>
                              <span className="chat-composer__level-option-check" aria-hidden="true">
                                {selected ? <Icon name="check" size={15} /> : null}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <button
                  type="button"
                  className={`chat-composer__mode-chip ${codeMode ? 'is-active' : ''}`}
                  aria-pressed={codeMode}
                  aria-disabled={codeModeUnavailable || undefined}
                  title={codeModeUnavailable ? 'با تصویر پیوست در دسترس نیست' : 'اول کد، بعد توضیح کوتاه'}
                  onClick={() => {
                    if (codeModeUnavailable) return;
                    onToggleCodeMode();
                  }}
                >
                  <Icon name="code" size={15} aria-hidden="true" />
                  <span>حالت کد</span>
                  {codeMode ? <Icon name="check" size={13} className="chat-composer__mode-check" aria-hidden="true" /> : null}
                </button>
              </div>
            ) : (
              <div className={`chat-recording-dock ${isFinalizingRecording ? 'is-finalizing' : ''}`} role="status" aria-live="polite">
                <span className="chat-recording-dock__dot" aria-hidden="true" />
                <span className="chat-recording-dock__bars" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                </span>
                <span className="chat-recording-dock__label">
                  {isFinalizingRecording ? 'در حال تبدیل به متن…' : 'در حال گوش دادن'}
                </span>
                <span className="chat-recording-dock__timer" dir="ltr">
                  {formatRecordingTimerFa(recordingSeconds)}
                </span>
              </div>
            )}

            {/* Recording confirms a transcript into the draft; sending stays explicit. */}
            <div className="composer-actions danoa-composer-actions chatgpt-composer-actions">
              {isRecording ? (
                <div className={`chatgpt-recording-actions ${isFinalizingRecording ? 'is-finalizing' : ''}`} aria-busy={isFinalizingRecording}>
                  <button
                    className="cancel-btn chatgpt-cancel-btn"
                    type="button"
                    onClick={onCancelRecording}
                    disabled={isFinalizingRecording}
                    aria-label="لغو ضبط صدا"
                  >
                    <Icon name="x-close" size={16} aria-hidden="true" />
                    <span>لغو</span>
                  </button>
                  <button
                    className="confirm-btn chatgpt-confirm-btn"
                    type="button"
                    onClick={onConfirmRecording}
                    disabled={isFinalizingRecording}
                    aria-label="تأیید ورودی صوتی"
                  >
                    {isFinalizingRecording ? (
                      <span className="chatgpt-btn-spinner" aria-hidden="true" />
                    ) : (
                      <Icon name="check" size={16} aria-hidden="true" />
                    )}
                    <span>{isFinalizingRecording ? 'تبدیل…' : 'تأیید'}</span>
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
              ) : (
                <div className="chatgpt-idle-actions">
                  <button
                    type="button"
                    className="chatgpt-action-mic-btn"
                    onClick={onStartRecording}
                    aria-label="ورودی صوتی"
                    title="شروع ضبط صدا"
                  >
                    <Icon name="mic" size={19} aria-hidden="true" />
                  </button>
                  <button
                    className="send-btn danoa-send-circle chatgpt-send-circle show-send"
                    type="button"
                    onClick={onSendMessage}
                    aria-label="ارسال پیام"
                    title="ارسال پیام (Enter)"
                    disabled={!canSendMessage}
                  >
                    <span className="action-icon action-icon-send" aria-hidden="true">
                      <Icon name="arrow-up" size={18} />
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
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
                <span className="chat-starter-tools__more-label">ایده‌های بیشتر</span>
                <Icon name="chevron-left" size={15} className="chat-starter-tools__more-chevron" aria-hidden="true" />
                <Icon name="more-horizontal" size={18} className="chat-starter-tools__more-dots" aria-hidden="true" />
              </button>
            </div>
            <div className="chat-starter-tools__items" role="group" aria-label="مسیرهای شروع گفتگو">
              <button
                type="button"
                className="chat-starter-tools__button chat-starter-tools__button--file"
                onClick={() => (onStartFileSummary ? onStartFileSummary() : onPickFile())}
              >
                <span className="chat-starter-tools__icon"><Icon name="file-text" size={20} aria-hidden="true" /></span>
                <span className="chat-starter-tools__copy"><strong>تحلیل و خلاصهٔ فایل</strong><span className="chat-starter-tools__short" aria-hidden="true">خلاصهٔ فایل</span><small>نکته‌های کلیدی PDF و متن</small></span>
                <Icon className="chat-starter-tools__arrow" name="chevron-left" size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="chat-starter-tools__button chat-starter-tools__button--ideas"
                onClick={() => prepareStarterDraft('برای این موضوع چند ایده و مسیر تازه پیشنهاد بده: ')}
              >
                <span className="chat-starter-tools__icon"><Icon name="sparkles" size={20} aria-hidden="true" /></span>
                <span className="chat-starter-tools__copy"><strong>ایده‌پردازی و طوفان فکری</strong><span className="chat-starter-tools__short" aria-hidden="true">ایده بده</span><small>پیشنهاد مسیرهای تازه</small></span>
                <Icon className="chat-starter-tools__arrow" name="chevron-left" size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="chat-starter-tools__button chat-starter-tools__button--image"
                onClick={() => prepareStarterDraft('یک تصویر بساز از: ')}
              >
                <span className="chat-starter-tools__icon"><Icon name="studio-image" size={20} aria-hidden="true" /></span>
                <span className="chat-starter-tools__copy"><strong>ساخت تصویر با توصیف</strong><span className="chat-starter-tools__short" aria-hidden="true">عکس بساز</span><small>تبدیل ایده به تصویر</small></span>
                <Icon className="chat-starter-tools__arrow" name="chevron-left" size={16} aria-hidden="true" />
              </button>
            </div>
          </section>
        ) : null}

        <p className="danoa-disclaimer">دانوآ ممکن است اشتباه کند؛ اطلاعات مهم را بررسی کن.</p>
      </div>
    </footer>
  );
};
