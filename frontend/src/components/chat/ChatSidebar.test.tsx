import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatSidebar } from './ChatSidebar';
import type { Conversation } from '../../types';

const makeConversation = (id: string, title: string): Conversation => ({
  id,
  title,
  pinned: false,
  messages: [],
  createdAt: '2026-12-10T10:00:00Z',
  updatedAt: '2026-12-10T10:00:00Z'
});

describe('ChatSidebar', () => {
  it('isolates Latin profile names inside bdi, highlights active new chat, avoids duplicate Noa text, and renders time groups', () => {
    const today = makeConversation('c1', 'گفتگوی امروز');
    const yesterday = makeConversation('c2', 'گفتگوی دیروز');
    const week = makeConversation('c3', 'گفتگوی هفته');
    const older = makeConversation('c4', 'گفتگوی قدیمی');

    const { container } = render(
      <ChatSidebar
        sidebarOpen
        isDesktopLayout
        isNewChatActive
        onToggleSidebar={vi.fn()}
        onCreateConversation={vi.fn()}
        visibleConversations={[today, yesterday, week, older]}
        orderedConversations={[today, yesterday, week, older]}
        pinnedConversations={[]}
        todayConversations={[today]}
        yesterdayConversations={[yesterday]}
        last7DaysConversations={[week]}
        olderConversations={[older]}
        hasHydratedRemoteConversations
        profile={{ id: 1, name: 'Abolfazl Dostgol', age: 14, phone: '09120000000' }}
        onOpenStudio={vi.fn()}
        onOpenNoaWallet={vi.fn()}
        onOpenSupport={vi.fn()}
        onOpenSettings={vi.fn()}
        noaBalance="1250"
        conversationSearchOpen={false}
        conversationSearchTerm=""
        onOpenSearch={vi.fn()}
        conversationSearchToggleRef={React.createRef<HTMLButtonElement>()}
        renderSidebarConversation={({ conversation }) => <li key={conversation.id}>{conversation.title}</li>}
      />
    );

    const newChatBtn = screen.getByRole('button', { name: 'گفتگوی جدید' });
    expect(newChatBtn).toHaveClass('is-active');
    expect(newChatBtn).toHaveAttribute('aria-current', 'page');

    expect(screen.getByRole('button', { name: 'استودیو و ابزارها' })).toBeInTheDocument();

    const walletBtn = screen.getByRole('button', { name: /کیف پول نوآ، موجودی ۱٬۲۵۰ نوآ/ });
    expect(walletBtn).toHaveTextContent('کیف پول نوآ');
    expect(walletBtn.querySelector('.workspace-sidebar__balance')?.textContent).toBe('۱٬۲۵۰');

    const profileNameSpan = container.querySelector('.workspace-sidebar__profile-name');
    expect(profileNameSpan).not.toHaveAttribute('dir');
    const bdi = profileNameSpan?.querySelector('bdi');
    expect(bdi).toHaveAttribute('dir', 'auto');
    expect(bdi).toHaveTextContent('Abolfazl Dostgol');

    expect(screen.getByRole('heading', { name: 'امروز' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'دیروز' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '۷ روز گذشته' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'قدیمی‌تر' })).toBeInTheDocument();
  });
});
