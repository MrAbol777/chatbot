import React from 'react';
import Icon, { type IconName } from '../Icon';
import ImageAttachmentList from './ImageAttachmentList';
import { ImageAttachment, DocumentAttachment } from '../../types/chat.types';
import { WebSearchControl, type WebSearchControlProps } from './WebSearchControl';

export const ATTACHMENT_MENU_ID = 'chat-attachment-menu';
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
    description: 'PDF و اسناد',
    icon: 'file-text'
  }
];

interface ChatInputBarProps {
  attachments: ImageAttachment[];
  documentAttachments: DocumentAttachment[];
  onRemoveDocument: (id: string) => void;
  onRetryUpload: (id: string) => void;
  onRemoveAttachment: (id: string) => void;
  isRecording: boolean;
  isFinalizingRecording?: boolean;
  isSending: boolean;
  shouldShowSendAction: boolean;
  canSendMessage: boolean;
  inputValue: string;
  onInputChange: (value: string) => void;
  onSendMessage: () => void;
  onStopResponse: () => void;
  onStartRecording: () => void;
  onConfirmRecording: () => void;
  onCancelRecording: () => void;
  attachmentMenuOpen: boolean;
  onToggleAttachmentMenu: () => void;
  onPickImage: () => void;
  onPickCamera: () => void;
  onPickFile: () => void;
  cameraInputRef: React.RefObject<HTMLInputElement>;
  imageInputRef: React.RefObject<HTMLInputElement>;
  fileInputRef: React.RefObject<HTMLInputElement>;
  imageAccept: string;
  onImageSelect: (event: React.ChangeEvent<HTMLInputElement>) => void | Promise<void>;
  onFileSelect: (event: React.ChangeEvent<HTMLInputElement>) => void;
  messageInputRef: React.RefObject<HTMLTextAreaElement>;
  attachmentBoxRef: React.RefObject<HTMLDivElement>;
  inputAreaRef: React.RefObject<HTMLElement>;
  setIsMobileKeyboardOpen: (open: boolean) => void;
  keyboardDismissedWhileFocusedRef: React.MutableRefObject<boolean>;
  showStarterTools: boolean;
  starterTools: ReadonlyArray<{ label: string; title: string; icon: IconName; onClick: () => void }>;
  onOpenStarterIdeas: () => void;
  starterIdeasOpen?: boolean;
  /** The "جستجوی عمیق" switch; left out when the server offers no search. */
  webSearch?: WebSearchControlProps;
}

export const ChatInputBar: React.FC<ChatInputBarProps> = ({
  attachments,
  documentAttachments,
  onRemoveDocument,
  onRetryUpload,
  onRemoveAttachment,
  isRecording,
  isFinalizingRecording = false,
  isSending,
  shouldShowSendAction,
  canSendMessage,
  inputValue,
  onInputChange,
  onSendMessage,
  onStopResponse,
  onStartRecording,
  onConfirmRecording,
  onCancelRecording,
  attachmentMenuOpen,
  onToggleAttachmentMenu,
  onPickImage,
  onPickCamera,
  onPickFile,
  cameraInputRef,
  imageInputRef,
  fileInputRef,
  imageAccept,
  onImageSelect,
  onFileSelect,
  messageInputRef,
  attachmentBoxRef,
  inputAreaRef,
  setIsMobileKeyboardOpen,
  keyboardDismissedWhileFocusedRef,
  showStarterTools,
  starterTools,
  onOpenStarterIdeas,
  starterIdeasOpen = false,
  webSearch
}) => {
  const plusButtonRef = React.useRef<HTMLButtonElement>(null);
  const popupRef = React.useRef<HTMLDivElement>(null);
  const wasMenuOpenRef = React.useRef(false);

  // Keyboard flow: focus the first usable item on open, hand focus back on close.
  React.useEffect(() => {
    if (attachmentMenuOpen) {
      popupRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
    } else if (wasMenuOpenRef.current) {
      const active = document.activeElement;
      if (!active || active === document.body || popupRef.current?.contains(active)) {
        plusButtonRef.current?.focus();
      }
    }
    wasMenuOpenRef.current = attachmentMenuOpen;
  }, [attachmentMenuOpen]);

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') {
      return;
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([aria-disabled="true"])')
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
    <footer className="input-area danoa-input-area chat-composer" ref={inputAreaRef}>
      <div className="input-shell danoa-input-shell">
        <ImageAttachmentList
          attachments={attachments}
          onRetryUpload={onRetryUpload}
          onRemoveAttachment={onRemoveAttachment}
        />
        {documentAttachments.length > 0 ? (
          <div className="document-attachment-list" aria-label="فایل‌های انتخاب‌شده">
            {documentAttachments.map((attachment) => (
              <div className="document-attachment-chip" key={attachment.id}>
                <Icon name="file-text" size={18} aria-hidden="true" />
                <span title={attachment.file.name}>{attachment.file.name}</span>
                {attachment.error ? <small role="alert">{attachment.error}</small> : null}
                <button type="button" aria-label={`حذف فایل ${attachment.file.name}`} onClick={() => onRemoveDocument(attachment.id)}>
                  <Icon name="x-close" size={15} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <div className={`composer-row danoa-composer-capsule chatgpt-composer-capsule ${isRecording ? 'recording' : ''} ${shouldShowSendAction ? 'has-action' : 'voice-action'}`}>
          {/* Start (Left): Plus Attachment Button */}
          {!isRecording ? (
            <div className="attachment-rail chatgpt-attachment-rail">
              <div className="attachment-box attachment-tools" ref={attachmentBoxRef}>
                <button
                  ref={plusButtonRef}
                  className={`attach-btn danoa-attach-circle chatgpt-plus-circle ${attachmentMenuOpen ? 'is-open' : ''}`}
                  type="button"
                  aria-label={attachmentMenuOpen ? 'بستن گزینه‌های پیوست' : 'باز کردن گزینه‌های پیوست'}
                  title="افزودن پیوست"
                  aria-haspopup="menu"
                  aria-expanded={attachmentMenuOpen}
                  aria-controls={ATTACHMENT_MENU_ID}
                  onClick={onToggleAttachmentMenu}
                >
                  <Icon name="plus" size={20} aria-hidden="true" />
                </button>
                {attachmentMenuOpen ? (
                  <div
                    id={ATTACHMENT_MENU_ID}
                    ref={popupRef}
                    className="attachment-popup chatgpt-attachment-popup"
                    role="menu"
                    aria-label="گزینه‌های پیوست"
                    onKeyDown={handleMenuKeyDown}
                  >
                    {ATTACHMENT_MENU_ITEMS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        className={item.comingSoon ? 'is-coming-soon' : undefined}
                        aria-disabled={item.comingSoon ? true : undefined}
                        onClick={item.comingSoon ? undefined : () => handleMenuItem(item.id)}
                      >
                        <span className="attachment-popup__icon" aria-hidden="true">
                          <Icon name={item.icon} size="1.2em" />
                        </span>
                        <span className="attachment-popup__copy">
                          <strong>{item.label}</strong>
                          <small>{item.description}</small>
                        </span>
                        {item.comingSoon ? <span className="attachment-popup__badge">به‌زودی</span> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
                <input ref={imageInputRef} type="file" accept={imageAccept} multiple hidden onChange={onImageSelect} />
                <input ref={fileInputRef} type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" multiple hidden onChange={onFileSelect} />
                <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" hidden onChange={onImageSelect} />
                {/* Beside the plus: the same place a child looks for "more things to do". */}
                {webSearch ? <WebSearchControl {...webSearch} /> : null}
              </div>
            </div>
          ) : null}

          {/* Center: Textarea Message Field */}
          <div className={`composer-card danoa-composer-inner chatgpt-composer-inner ${isRecording ? 'recording' : ''} ${canSendMessage ? 'ready' : ''}`}>
            <div className="composer-main">
              <div className="message-field">
                <textarea
                  ref={messageInputRef}
                  dir="auto"
                  rows={1}
                  value={inputValue}
                  readOnly={isRecording}
                  aria-live={isRecording ? 'polite' : undefined}
                  onChange={(event) => onInputChange(event.target.value)}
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
        </div>

        {showStarterTools ? (
          <nav id="chat-starter-ideas" className="chat-starter-tools" aria-label="ابزارها و ایده‌های شروع">
            {starterTools.map((item) => (
              <button
                key={item.label}
                type="button"
                className="chat-starter-tools__button"
                onClick={item.onClick}
                title={item.title}
                aria-label={item.title}
                disabled={isRecording}
              >
                <Icon name={item.icon} size={18} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            ))}
            <button
              type="button"
              className="chat-starter-tools__button"
              onClick={onOpenStarterIdeas}
              aria-haspopup="dialog"
              aria-expanded={starterIdeasOpen}
              disabled={isRecording}
            >
              <Icon name="lightbulb" size={18} aria-hidden="true" />
              <span>ایده‌های شروع</span>
            </button>
          </nav>
        ) : null}

        <p className="danoa-disclaimer">دانوآ ممکن است اشتباه کند. نتایج را بررسی کنید.</p>
      </div>
    </footer>
  );
};
