import React from 'react';
import Icon from '../Icon';
import { Conversation, UserProfile } from '../../types';
import { PUBLIC_ASSETS } from '../../config/publicAssets';
import { formatWalletBalanceCompactFa, formatWalletBalanceExactFa } from '../../noa/decimal';

type AppProfile = UserProfile & { id?: number | string; authProvider?: 'otp' | 'viana' };
type ConversationGroupItem = { conversation: Conversation; index: number } | Conversation;

interface ChatSidebarProps {
  sidebarOpen: boolean;
  isDesktopLayout: boolean;
  onToggleSidebar: () => void;
  onCreateConversation: () => void;
  visibleConversations: ConversationGroupItem[];
  orderedConversations: ConversationGroupItem[];
  pinnedConversations: ConversationGroupItem[];
  todayConversations: ConversationGroupItem[];
  yesterdayConversations?: ConversationGroupItem[];
  last7DaysConversations?: ConversationGroupItem[];
  olderConversations: ConversationGroupItem[];
  isNewChatActive?: boolean;
  hasHydratedRemoteConversations: boolean;
  profile: AppProfile | null;
  onOpenStudio: () => void;
  onOpenNoaWallet: () => void;
  onOpenSupport: () => void;
  onOpenSettings: () => void;
  noaBalance?: string;
  conversationSearchOpen: boolean;
  conversationSearchTerm: string;
  onOpenSearch: () => void;
  conversationSearchToggleRef: React.RefObject<HTMLButtonElement>;
  renderSidebarConversation: (args: { conversation: Conversation; index: number }) => React.ReactNode;
  children?: React.ReactNode;
}

const renderGroup = (
  items: ConversationGroupItem[],
  renderFn: (args: { conversation: Conversation; index: number }) => React.ReactNode
) => {
  return items.map((item, i) => {
    if ('conversation' in item) {
      return renderFn(item);
    }
    return renderFn({ conversation: item, index: i });
  });
};

export const ChatSidebar: React.FC<ChatSidebarProps> = ({
  sidebarOpen,
  isDesktopLayout,
  onToggleSidebar,
  onCreateConversation,
  visibleConversations,
  orderedConversations,
  pinnedConversations,
  todayConversations,
  yesterdayConversations = [],
  last7DaysConversations = [],
  olderConversations,
  isNewChatActive = false,
  hasHydratedRemoteConversations,
  profile,
  onOpenStudio,
  onOpenNoaWallet,
  onOpenSupport,
  onOpenSettings,
  noaBalance,
  conversationSearchOpen,
  conversationSearchTerm,
  onOpenSearch,
  conversationSearchToggleRef,
  renderSidebarConversation,
  children
}) => {
  const loadingHistory = !hasHydratedRemoteConversations && Boolean(profile?.id);
  const exactBalance = formatWalletBalanceExactFa(noaBalance);
  const compactBalance = formatWalletBalanceCompactFa(noaBalance);
  const walletLabel = noaBalance ? `کیف پول نوآ، موجودی ${exactBalance} نوآ` : 'کیف پول نوآ';

  return (
    <aside
      id="chat-history-sidebar"
      className={`sidebar conversation-home chat-history-sidebar workspace-sidebar ${sidebarOpen ? 'open is-expanded' : 'is-collapsed'}`}
      aria-label="تاریخچه و ناوبری دانوآ"
      role={!isDesktopLayout && sidebarOpen ? 'dialog' : undefined}
      aria-modal={!isDesktopLayout && sidebarOpen && !conversationSearchOpen ? true : undefined}
      tabIndex={-1}
      ref={(node) => {
        if (node) {
          node.inert = (!isDesktopLayout && !sidebarOpen) || conversationSearchOpen;
        }
      }}
    >
      <header className="workspace-sidebar__header">
        <div className="workspace-sidebar__brand">
          {sidebarOpen ? (
            <button
              type="button"
              className="workspace-sidebar__brand-btn"
              onClick={onCreateConversation}
              title="گفتگوی جدید (Ctrl+Shift+O)"
              aria-label="دانوآ، گفتگوی جدید"
            >
              <span className="workspace-sidebar__mark" aria-hidden="true">
                <img src={PUBLIC_ASSETS.danoaMark} alt="" />
              </span>
              <span className="workspace-sidebar__brand-name">
                <strong>دانوآ</strong>
              </span>
            </button>
          ) : (
            <button
              type="button"
              className="workspace-sidebar__reopen"
              onClick={onToggleSidebar}
              aria-label="باز کردن سایدبار"
              title="باز کردن سایدبار (Ctrl+B)"
              aria-expanded={sidebarOpen}
              aria-controls="chat-history-sidebar"
            >
              <span className="workspace-sidebar__reopen-logo" aria-hidden="true">
                <img src={PUBLIC_ASSETS.danoaMark} alt="" width={30} height={30} />
              </span>
              <span className="workspace-sidebar__reopen-icon" aria-hidden="true">
                <Icon name="sidebar-open" size={22} />
              </span>
            </button>
          )}
        </div>
        <div className="workspace-sidebar__header-actions">
          <button
            ref={conversationSearchToggleRef}
            type="button"
            className={`workspace-sidebar__icon-button ${conversationSearchOpen ? 'is-active' : ''}`}
            onClick={onOpenSearch}
            aria-label="جستجوی گفتگوها"
            title="جستجوی گفتگوها (Ctrl+K)"
            aria-pressed={conversationSearchOpen}
            aria-haspopup="dialog"
            aria-controls="conversation-search-modal"
          >
            <Icon name="search" size={20} aria-hidden="true" />
          </button>
          {sidebarOpen ? (
            <button
              type="button"
              className="workspace-sidebar__icon-button"
              onClick={onToggleSidebar}
              aria-label="بستن سایدبار"
              title="بستن سایدبار (Ctrl+B)"
              aria-expanded={sidebarOpen}
              aria-controls="chat-history-sidebar"
            >
              <Icon name={isDesktopLayout ? 'sidebar-panel' : 'x-close'} size={20} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </header>

      <nav className="workspace-sidebar__actions" aria-label="شروع و ابزارها">
        <button
          type="button"
          className={`workspace-sidebar__action workspace-sidebar__new-chat ${isNewChatActive ? 'is-active' : ''}`}
          onClick={onCreateConversation}
          aria-label="گفتگوی جدید"
          aria-current={isNewChatActive ? 'page' : undefined}
          title="گفتگوی جدید (Ctrl+Shift+O)"
        >
          <Icon name="new-chat" size={20} aria-hidden="true" />
          <span>گفتگوی جدید</span>
        </button>
        <button
          type="button"
          className="workspace-sidebar__action workspace-sidebar__studio"
          onClick={onOpenStudio}
          title="استودیو؛ ساخت تصویر، ویدیو، داستان و شخصیت"
          aria-label="استودیو و ابزارها"
        >
          <span className="workspace-sidebar__studio-icon" aria-hidden="true">
            <Icon name="sparkles" size={16} />
          </span>
          <span className="workspace-sidebar__studio-copy">
            <span className="workspace-sidebar__studio-title">استودیو و ابزارها</span>
            <small className="workspace-sidebar__studio-sub" aria-hidden="true">
              تصویر · ویدیو · داستان
            </small>
          </span>
          <Icon
            name="chevron-left"
            size={14}
            className="workspace-sidebar__studio-arrow"
            aria-hidden="true"
          />
        </button>
      </nav>

      {conversationSearchTerm ? (
        <div className="workspace-sidebar__search-heading">
          <h2>نتایج جستجو</h2>
          <span>{new Intl.NumberFormat('fa-IR').format(visibleConversations.length)}</span>
        </div>
      ) : null}

      <div className="workspace-sidebar__history" aria-busy={loadingHistory}>
        {loadingHistory && visibleConversations.length === 0 ? (
          Array.from({ length: 3 }).map((_, i) => (
            <div key={`skeleton-${i}`} className="workspace-sidebar__skeleton" aria-hidden="true">
              <span />
            </div>
          ))
        ) : null}

        {pinnedConversations.length > 0 ? (
          <section className="workspace-sidebar__section" aria-labelledby="pinned-conversations-title">
            <div className="workspace-sidebar__section-heading">
              <h2 id="pinned-conversations-title">سنجاق‌شده</h2>
            </div>
            <ul className="workspace-sidebar__threads">
              {renderGroup(pinnedConversations, renderSidebarConversation)}
            </ul>
          </section>
        ) : null}

        {todayConversations.length > 0 ? (
          <section className="workspace-sidebar__section" aria-labelledby="today-conversations-title">
            <div className="workspace-sidebar__section-heading">
              <h2 id="today-conversations-title">امروز</h2>
            </div>
            <ul className="workspace-sidebar__threads">
              {renderGroup(todayConversations, renderSidebarConversation)}
            </ul>
          </section>
        ) : null}

        {yesterdayConversations.length > 0 ? (
          <section className="workspace-sidebar__section" aria-labelledby="yesterday-conversations-title">
            <div className="workspace-sidebar__section-heading">
              <h2 id="yesterday-conversations-title">دیروز</h2>
            </div>
            <ul className="workspace-sidebar__threads">
              {renderGroup(yesterdayConversations, renderSidebarConversation)}
            </ul>
          </section>
        ) : null}

        {last7DaysConversations.length > 0 ? (
          <section className="workspace-sidebar__section" aria-labelledby="week-conversations-title">
            <div className="workspace-sidebar__section-heading">
              <h2 id="week-conversations-title">۷ روز گذشته</h2>
            </div>
            <ul className="workspace-sidebar__threads">
              {renderGroup(last7DaysConversations, renderSidebarConversation)}
            </ul>
          </section>
        ) : null}

        {olderConversations.length > 0 ? (
          <section className="workspace-sidebar__section" aria-labelledby="older-conversations-title">
            <div className="workspace-sidebar__section-heading">
              <h2 id="older-conversations-title">قدیمی‌تر</h2>
            </div>
            <ul className="workspace-sidebar__threads">
              {renderGroup(olderConversations, renderSidebarConversation)}
            </ul>
          </section>
        ) : null}

        {!loadingHistory && visibleConversations.length === 0 ? (
          <div className="workspace-sidebar__empty" role="status">
            {orderedConversations.length === 0 ? (
              <>
                <Icon name="chat-bubble" size={24} aria-hidden="true" />
                <p className="workspace-sidebar__empty-title">هنوز گفتگویی نداری</p>
                <span>از «گفتگوی جدید» شروع کن.</span>
              </>
            ) : (
              <span>گفتگویی با این عبارت پیدا نشد.</span>
            )}
          </div>
        ) : null}
      </div>

      <nav className="workspace-sidebar__footer" aria-label="حساب و پشتیبانی">
        <button
          type="button"
          className="workspace-sidebar__action workspace-sidebar__wallet"
          onClick={onOpenNoaWallet}
          title={walletLabel}
          aria-label={walletLabel}
        >
          <Icon name="wallet" size={20} aria-hidden="true" />
          <span>کیف پول نوآ</span>
          {noaBalance ? <small className="workspace-sidebar__balance" dir="rtl">{compactBalance}</small> : null}
        </button>

        <div className="workspace-sidebar__account-row">
          <button
            type="button"
            className="workspace-sidebar__action workspace-sidebar__profile"
            onClick={onOpenSettings}
            title={`${profile?.name || 'پروفایل من'}؛ تنظیمات حساب کاربری`}
            aria-label="تنظیمات حساب کاربری"
          >
            <span className="workspace-sidebar__avatar" aria-hidden="true">
              {String(profile?.name || 'د').trim().charAt(0)}
            </span>
            <span className="workspace-sidebar__profile-name"><bdi dir="auto">{profile?.name || 'پروفایل من'}</bdi></span>
            <Icon name="settings" size={18} className="workspace-sidebar__settings" aria-hidden="true" />
          </button>

          <button
            type="button"
            className="workspace-sidebar__support-btn"
            onClick={onOpenSupport}
            aria-label="مرکز پشتیبانی"
            title="مرکز پشتیبانی"
          >
            <Icon name="headset" size={17} aria-hidden="true" />
          </button>
        </div>
      </nav>
      {children}
    </aside>
  );
};
