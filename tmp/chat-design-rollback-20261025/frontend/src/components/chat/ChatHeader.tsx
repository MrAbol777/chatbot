import React from 'react';
import Icon from '../Icon';
import { formatWalletBalanceCompactFa, formatWalletBalanceExactFa } from '../../noa/decimal';

interface ChatHeaderProps {
  sidebarOpen: boolean;
  isDesktopLayout: boolean;
  onOpenSidebar: () => void;
  chatSidebarToggleRef?: React.RefObject<HTMLButtonElement>;
  activeConversationTitle?: string;
  conversationLoading?: boolean;
  onOpenStudio: () => void;
  noaBalance?: string;
  onOpenNoaWallet: () => void;
  profileName?: string;
  onOpenSettings: () => void;
  onCreateConversation: () => void;
}

export const ChatHeader: React.FC<ChatHeaderProps> = ({
  sidebarOpen,
  isDesktopLayout,
  onOpenSidebar,
  chatSidebarToggleRef,
  activeConversationTitle = 'گفتگوی جدید',
  conversationLoading = false,
  onOpenStudio,
  noaBalance,
  onOpenNoaWallet,
  profileName = 'ع',
  onOpenSettings,
  onCreateConversation
}) => {
  const exactBalance = formatWalletBalanceExactFa(noaBalance);
  const compactBalance = formatWalletBalanceCompactFa(noaBalance);

  return (
    <header className="top-bar danoa-top-bar chatgpt-header" role="banner">
      <h1 className="visually-hidden">گفتگو با دستیار هوش مصنوعی دانوآ</h1>

      {/* Start section: sidebar toggle and (desktop) brand label */}
      <div className="chatgpt-header__start">
        {!sidebarOpen ? (
          <button
            ref={chatSidebarToggleRef}
            className="header-action-btn chat-sidebar-toggle chatgpt-icon-btn"
            onClick={onOpenSidebar}
            type="button"
            aria-label="باز کردن پنل گفتگوها"
            title="باز کردن پنل گفتگوها"
          >
            <Icon name={isDesktopLayout ? 'sidebar-open' : 'menu-two-line'} size={isDesktopLayout ? 20 : 20} aria-hidden="true" />
          </button>
        ) : (
          <div className="danoa-header-spacer" aria-hidden="true" />
        )}

        {/* Desktop brand label (there is a single Danua model, so no selector) */}
        {isDesktopLayout ? (
          <span className="chatgpt-model-badge">دانوآ</span>
        ) : null}
      </div>

      {/* The conversation title keeps its place when the sidebar changes. */}
      <div className="danoa-top-bar__title-wrap chatgpt-header__center">
        <div className="danoa-top-bar__title">
          <span className="danoa-top-bar__title-text">
            {conversationLoading ? 'در حال بارگذاری گفتگو…' : activeConversationTitle}
          </span>
        </div>
      </div>

      {/* Right section: New chat on mobile, Wallet & Profile on desktop */}
      <div className="danoa-top-bar__actions chatgpt-header__end">
        <button
          type="button"
          className="header-action-btn chatgpt-icon-btn chatgpt-desktop-only"
          onClick={onOpenStudio}
          aria-label="ابزارهای دانوآ"
          title="ابزارهای دانوآ"
        >
          <Icon name="grid" size={20} aria-hidden="true" />
        </button>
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

        {/* Wallet balance (the single entry point to credit and top-ups) and, on desktop, the profile */}
        <button
          type="button"
          className="danoa-noa-pill"
          onClick={onOpenNoaWallet}
          aria-label={noaBalance ? `کیف پول نوآ، موجودی ${exactBalance} نوآ` : 'باز کردن کیف پول نوآ'}
          title={noaBalance ? `موجودی ${exactBalance} نوآ — باز کردن کیف پول` : 'باز کردن کیف پول نوآ'}
        >
          <span className="danoa-noa-pill__label" aria-live="polite">
            <bdi className="danoa-noa-pill__amount" dir="ltr">{compactBalance}</bdi>
            <span className="danoa-noa-pill__unit">نوآ</span>
          </span>
          <span className="danoa-noa-pill__icon" aria-hidden="true">
            <Icon name="sparkles" size={15} />
          </span>
        </button>

        <button
          type="button"
          className="danoa-avatar-badge chatgpt-desktop-only"
          onClick={onOpenSettings}
          aria-label="تنظیمات حساب کاربری"
          title="تنظیمات حساب کاربری"
        >
          <span>{String(profileName).trim().charAt(0) || 'ع'}</span>
        </button>
      </div>
    </header>
  );
};
