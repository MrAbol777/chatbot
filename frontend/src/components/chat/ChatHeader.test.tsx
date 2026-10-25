import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ChatHeader } from './ChatHeader';

const renderHeader = (overrides: Partial<React.ComponentProps<typeof ChatHeader>> = {}) => {
  const props: React.ComponentProps<typeof ChatHeader> = {
    sidebarOpen: true,
    isDesktopLayout: true,
    onOpenSidebar: vi.fn(),
    activeConversationTitle: 'برنامه‌ریزی سفر',
    hasUserMessages: false,
    onOpenStudio: vi.fn(),
    onOpenNoaWallet: vi.fn(),
    onCreateConversation: vi.fn(),
    ...overrides
  };

  return { ...render(<ChatHeader {...props} />), props };
};

describe('ChatHeader contextual action', () => {
  it('keeps the empty conversation header free of brand, title and starter actions', () => {
    renderHeader();

    expect(screen.queryByText('برنامه‌ریزی سفر')).not.toBeInTheDocument();
    expect(screen.queryByText('دانوآ', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText('گفتگوی جدید', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تنظیمات حساب کاربری' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'نمایش پیشنهادهای آماده برای شروع گفتگو' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'باز کردن استودیوی دانوآ' })).not.toBeInTheDocument();
  });

  it('offers the studio after the first user message', async () => {
    const user = userEvent.setup();
    const onOpenStudio = vi.fn();
    renderHeader({ hasUserMessages: true, onOpenStudio });

    const action = screen.getByRole('button', { name: 'باز کردن استودیوی دانوآ' });
    expect(action).toHaveTextContent('رفتن به استودیو');

    await user.click(action);
    expect(onOpenStudio).toHaveBeenCalledOnce();
  });

  it('keeps the conversation title when the sidebar is closed or the layout is not desktop', () => {
    const { rerender, props } = renderHeader({ sidebarOpen: false, hasUserMessages: true });

    expect(screen.getByText('برنامه‌ریزی سفر')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'باز کردن استودیوی دانوآ' })).not.toBeInTheDocument();

    rerender(<ChatHeader {...props} sidebarOpen isDesktopLayout={false} />);
    expect(screen.getByText('برنامه‌ریزی سفر')).toBeInTheDocument();
  });

  it('keeps the title while a conversation is loading', () => {
    renderHeader({ conversationLoading: true, hasUserMessages: true });

    expect(screen.getByText('برنامه‌ریزی سفر')).toBeInTheDocument();
    expect(screen.queryByText('ایده برای شروع')).not.toBeInTheDocument();
  });
});

describe('ChatHeader wallet entry point', () => {
  it('has a single wallet button showing the compact balance, and no separate upgrade button', async () => {
    const user = userEvent.setup();
    const onOpenNoaWallet = vi.fn();
    renderHeader({ noaBalance: '7866666654.606003', onOpenNoaWallet });

    expect(screen.queryByText('ارتقا')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ارتقا/ })).not.toBeInTheDocument();

    const wallet = screen.getByRole('button', { name: /کیف پول نوآ/ });
    expect(wallet).toHaveTextContent('۷٫۸ میلیارد');
    // The exact value stays available to assistive tech and the tooltip.
    expect(wallet).toHaveAttribute('aria-label', expect.stringContaining('۷٬۸۶۶٬۶۶۶٬۶۵۴٫۶۰۶۰۰۳'));

    await user.click(wallet);
    expect(onOpenNoaWallet).toHaveBeenCalledOnce();
  });

  it('keeps the wallet button on phone-sized layouts', () => {
    renderHeader({ isDesktopLayout: false, sidebarOpen: false, noaBalance: '100' });
    expect(screen.getByRole('button', { name: /کیف پول نوآ/ })).toBeInTheDocument();
  });
});
