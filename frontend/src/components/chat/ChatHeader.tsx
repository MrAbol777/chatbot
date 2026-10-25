import React from 'react';
import Icon from '../Icon';
import { formatWalletBalanceCompactFa, formatWalletBalanceExactFa } from '../../noa/decimal';

interface ChatHeaderProps {
  sidebarOpen: boolean;
  isDesktopLayout: boolean;
  onOpenSidebar: () => void;
  chatSidebarToggleRef?: React.RefObject<HTMLButtonElement>;
  activeConversationTitle?: string;
  hasUserMessages: boolean;
  conversationLoading?: boolean;
  onOpenStudio: () => void;
  noaBalance?: string;
  onOpenNoaWallet: () => void;
  onCreateConversation: () => void;
}

export const ChatHeader: React.FC<ChatHeaderProps> = ({
  sidebarOpen,
  isDesktopLayout,
  onOpenSidebar,
  chatSidebarToggleRef,
  activeConversationTitle = 'گفتگوی جدید',
  hasUserMessages,
  conversationLoading = false,
  onOpenStudio,
  noaBalance,
  onOpenNoaWallet,
  onCreateConversation
}) => {
  const showContextAction = sidebarOpen && isDesktopLayout && hasUserMessages && !conversationLoading;
  const exactBalance = formatWalletBalanceExactFa(noaBalance);
  const compactBalance = formatWalletBalanceCompactFa(noaBalance);
  const contextAction = {
    label: 'رفتن به استودیو',
    description: 'باز کردن استودیوی دانوآ',
    icon: 'sparkles' as const,
    variant: 'studio',
    onClick: onOpenStudio
  };

  return (
    <header className="top-bar danoa-top-bar chatgpt-header" role="banner">
      <h1 className="visually-hidden">گفتگو با دستیار هوش مصنوعی دانوآ</h1>

      {/* The desktop rail owns reopening; the mobile drawer needs a header trigger. */}
      <div className="chatgpt-header__start">
        {!sidebarOpen && !isDesktopLayout ? (
          <button
            ref={chatSidebarToggleRef}
            className="header-action-btn chat-sidebar-toggle chatgpt-icon-btn"
            onClick={onOpenSidebar}
            type="button"
            aria-label="باز کردن پنل گفتگوها"
            title="باز کردن پنل گفتگوها"
          >
            <Icon name="menu-two-line" size={20} aria-hidden="true" />
          </button>
        ) : (
          <div className="danoa-header-spacer" aria-hidden="true" />
        )}
      </div>

      {/* Center: Context Action or Title */}
      <div className="danoa-top-bar__title-wrap chatgpt-header__center">
        {showContextAction ? (
          <button
            key={contextAction.variant}
            type="button"
            className={`danoa-header-context-action danoa-header-context-action--${contextAction.variant}`}
            onClick={contextAction.onClick}
            aria-label={contextAction.description}
            title={contextAction.description}
          >
            <span className="danoa-header-context-action__icon" aria-hidden="true">
              <Icon name={contextAction.icon} size={18} />
            </span>
            <span className="danoa-header-context-action__label">{contextAction.label}</span>
            <Icon
              name="chevron-left"
              size={15}
              className="danoa-header-context-action__arrow"
              aria-hidden="true"
            />
          </button>
        ) : hasUserMessages ? (
          <div className="danoa-top-bar__title">
            <span className="danoa-top-bar__title-text">{activeConversationTitle}</span>
          </div>
        ) : null}
      </div>

      {/* Header actions: new chat on mobile and wallet balance */}
      <div className="danoa-top-bar__actions chatgpt-header__end">
        {/* Mobile New Chat Button */}
        <button
          type="button"
          className="header-action-btn chatgpt-icon-btn chatgpt-mobile-new-chat"
          onClick={onCreateConversation}
          aria-label="گفتگوی جدید"
          title="گفتگوی جدید"
        >
          <Icon name="speech-bubble" size={20} aria-hidden="true" />
        </button>

        {/* Wallet balance and top-ups */}
        <button
          type="button"
          className="danoa-noa-pill"
          onClick={onOpenNoaWallet}
          aria-label={noaBalance ? `کیف پول نوآ، موجودی ${exactBalance} نوآ` : 'باز کردن کیف پول نوآ'}
          title={noaBalance ? `موجودی ${exactBalance} نوآ — باز کردن کیف پول` : 'باز کردن کیف پول نوآ'}
        >
          <span className="danoa-noa-pill__add" aria-hidden="true">
            <Icon name="plus" size={13} aria-hidden="true" />
          </span>
          <span className="danoa-noa-pill__label" aria-live="polite">
            <bdi className="danoa-noa-pill__amount" dir="ltr">{compactBalance}</bdi>
            <span className="danoa-noa-pill__unit">نوآ</span>
          </span>
          <span className="danoa-noa-pill__icon" aria-hidden="true">
            <Icon name="sparkles" size={15} />
          </span>
        </button>
      </div>
    </header>
  );
};
