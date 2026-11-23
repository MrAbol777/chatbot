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
    onOpenStudio: vi.fn(),
    onOpenNoaWallet: vi.fn(),
    onOpenSettings: vi.fn(),
    onCreateConversation: vi.fn(),
    ...overrides
  };

  return { ...render(<ChatHeader {...props} />), props };
};

describe('ChatHeader navigation', () => {
  it('keeps the title and a dedicated studio action with the sidebar open', async () => {
    const user = userEvent.setup();
    const onOpenStudio = vi.fn();
    renderHeader({ onOpenStudio });

    expect(screen.getByText('برنامه‌ریزی سفر')).toBeInTheDocument();
    const action = screen.getByRole('button', { name: 'ابزارهای دانوآ' });

    await user.click(action);
    expect(onOpenStudio).toHaveBeenCalledOnce();
  });

  it('preserves the title when toggling the sidebar or changing the layout', () => {
    const { rerender, props } = renderHeader({ sidebarOpen: false });

    expect(screen.getByText('برنامه‌ریزی سفر')).toBeInTheDocument();

    rerender(<ChatHeader {...props} sidebarOpen isDesktopLayout={false} />);
    expect(screen.getByText('برنامه‌ریزی سفر')).toBeInTheDocument();
  });

  it('shows a clear loading label while a conversation is loading', () => {
    renderHeader({ conversationLoading: true });

    expect(screen.getByText('در حال بارگذاری گفتگو…')).toBeInTheDocument();
  });

  it('starts a new conversation using the dedicated action on mobile', async () => {
    const user = userEvent.setup();
    const { props } = renderHeader({ isDesktopLayout: false, sidebarOpen: false });

    await user.click(screen.getByRole('button', { name: 'گفتگوی جدید' }));
    expect(props.onCreateConversation).toHaveBeenCalledOnce();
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
