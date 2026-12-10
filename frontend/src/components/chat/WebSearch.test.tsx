import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSearchControl, type WebSearchControlProps } from './WebSearchControl';
import { ChatMessageItem } from './ChatMessageItem';
import {
  NO_WEB_SEARCH,
  fetchWebSearchOptions,
  pickWebSearchLevel,
  readSavedWebSearchLevel,
  readWebSearch,
  saveWebSearchLevel,
  type WebSearchOptions
} from '../../services/webSearch';

const OPTIONS: WebSearchOptions = {
  enabled: true,
  levels: [
    { level: 'low', label: 'سریع' },
    { level: 'medium', label: 'متوسط' },
    { level: 'high', label: 'عمیق' }
  ]
};

function Harness({ initialOn = false, disabledReason, onChange, onBlockedClick }: {
  initialOn?: boolean;
  disabledReason?: string;
  onChange?: (state: { on: boolean; level: string }) => void;
  onBlockedClick?: (reason: string) => void;
}) {
  const [on, setOn] = useState(initialOn);
  const [level, setLevel] = useState<'low' | 'medium' | 'high'>('medium');
  const props: WebSearchControlProps = {
    options: OPTIONS,
    level,
    on,
    onToggle: (next) => { setOn(next); onChange?.({ on: next, level }); },
    onSelectLevel: (next) => { setLevel(next); onChange?.({ on, level: next }); },
    disabledReason,
    onBlockedClick
  };
  return <WebSearchControl {...props} />;
}

describe('WebSearchControl', () => {
  it('is a menu option that starts off, flips on a click, and never shows a price', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const toggle = screen.getByRole('menuitemcheckbox', { name: 'جستجوی عمیق' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    // Level selection only appears while search is active.
    expect(screen.queryByRole('menuitem', { name: /سطح جستجو/ })).toBeNull();

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitem', { name: 'سطح جستجو: متوسط' })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('نوآ');
    expect(document.body).not.toHaveTextContent(/[0-9۰-۹]/);

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('menuitem', { name: /سطح جستجو/ })).toBeNull();
  });

  it('flips with the keyboard', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const toggle = screen.getByRole('menuitemcheckbox', { name: 'جستجوی عمیق' });
    toggle.focus();
    await user.keyboard(' ');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
  });

  it('opens a level menu, picks with the keyboard, and returns focus to the level button', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initialOn onChange={onChange} />);
    const chip = screen.getByRole('menuitem', { name: 'سطح جستجو: متوسط' });
    expect(chip).toHaveAttribute('aria-haspopup', 'menu');
    expect(chip).toHaveAttribute('aria-expanded', 'false');

    await user.click(chip);
    const menu = screen.getByRole('menu', { name: 'سطح جستجوی عمیق' });
    const items = within(menu).getAllByRole('menuitemradio');
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(menu).not.toHaveTextContent('نوآ');
    expect(items[1]).toHaveFocus();

    await user.keyboard('{ArrowDown}');
    expect(items[2]).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(items[0]).toHaveFocus();
    await user.keyboard('{End}');
    expect(items[2]).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'سطح جستجو: عمیق' })).toHaveFocus();
    expect(screen.getByRole('menuitemcheckbox', { name: 'جستجوی عمیق' })).toHaveAttribute('aria-checked', 'true');
    expect(onChange).toHaveBeenCalled();
  });

  it('closes the menu with Escape, with a click outside, and when search turns off', async () => {
    const user = userEvent.setup();
    render(<div><Harness initialOn /><button type="button">بیرون</button></div>);
    const chip = screen.getByRole('menuitem', { name: 'سطح جستجو: متوسط' });

    await user.click(chip);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(chip).toHaveFocus();

    await user.click(chip);
    await user.click(screen.getByRole('button', { name: 'بیرون' }));
    expect(screen.queryByRole('menu')).toBeNull();

    await user.click(chip);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'جستجوی عمیق' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('cannot be used while a reason disables it, and a tap says why', async () => {
    const user = userEvent.setup();
    const blocked = vi.fn();
    const reason = 'جستجوی عمیق برای پیام همراه عکس کار نمی‌کند.';
    render(<Harness initialOn disabledReason={reason} onBlockedClick={blocked} />);
    const toggle = screen.getByRole('menuitemcheckbox', { name: 'جستجوی عمیق' });
    // Still focusable (so a keyboard user can hear the reason), but not usable.
    expect(toggle).toHaveAttribute('aria-disabled', 'true');
    expect(toggle).not.toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'سطح جستجو: متوسط' })).toBeDisabled();
    expect(toggle).toHaveAttribute('title', reason);
    expect(toggle).toHaveAccessibleDescription(reason);

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(blocked).toHaveBeenCalledWith(reason);
    toggle.focus();
    await user.keyboard(' ');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(blocked).toHaveBeenCalledTimes(2);
  });

  it('renders nothing when no level is on offer', () => {
    const { container } = render(
      <WebSearchControl options={NO_WEB_SEARCH} level={null} on={false} onToggle={vi.fn()} onSelectLevel={vi.fn()} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('web search levels', () => {
  it('uses the wanted level when it is on offer, otherwise the closest one', () => {
    expect(pickWebSearchLevel('high', OPTIONS)).toBe('high');
    const mediumMissing: WebSearchOptions = { enabled: true, levels: [OPTIONS.levels[0], OPTIONS.levels[2]] };
    expect(pickWebSearchLevel('medium', mediumMissing)).toBe('low');
    const onlyHigh: WebSearchOptions = { enabled: true, levels: [OPTIONS.levels[2]] };
    expect(pickWebSearchLevel('low', onlyHigh)).toBe('high');
    expect(pickWebSearchLevel('medium', NO_WEB_SEARCH)).toBeNull();
    expect(pickWebSearchLevel('medium', { enabled: false, levels: OPTIONS.levels })).toBeNull();
  });

  it('keeps only a well-formed stored search record', () => {
    expect(readWebSearch(null)).toBeUndefined();
    expect(readWebSearch({ level: 'max' })).toBeUndefined();
    expect(readWebSearch({ level: 'low' })).toEqual({ level: 'low', queries: [], sources: [] });
    expect(readWebSearch({
      level: 'high',
      queries: ['q', 5, ' '],
      sources: [
        { title: 'ok', url: 'https://example.com/a' },
        { title: 'bad', url: 'javascript:alert(1)' },
        { url: 'https://other.org/b' },
        null
      ]
    })).toEqual({
      level: 'high',
      queries: ['q'],
      sources: [{ title: 'ok', url: 'https://example.com/a' }, { title: 'other.org', url: 'https://other.org/b' }]
    });
  });

  describe('remembered level and server options', () => {
    beforeEach(() => window.localStorage.clear());
    afterEach(() => vi.restoreAllMocks());

    it('remembers the level and ignores a corrupted value', () => {
      expect(readSavedWebSearchLevel()).toBe('medium');
      saveWebSearchLevel('high');
      expect(readSavedWebSearchLevel()).toBe('high');
      window.localStorage.setItem('danoa.webSearch.level', 'ultra');
      expect(readSavedWebSearchLevel()).toBe('medium');
    });

    it('reads only well-formed levels and treats any failure as "no search"', async () => {
      const respond = (body: unknown, ok = true) => vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok, json: async () => body
      } as Response);

      respond({
        enabled: true,
        levels: [
          { level: 'low' },
          { level: 'max' },
          { level: 'medium' }
        ]
      });
      const options = await fetchWebSearchOptions();
      expect(options.levels).toEqual([{ level: 'low', label: 'سریع' }, { level: 'medium', label: 'متوسط' }]);
      expect(options.enabled).toBe(true);

      respond({ enabled: true, levels: [] });
      expect((await fetchWebSearchOptions()).enabled).toBe(false);

      respond({}, false);
      expect(await fetchWebSearchOptions()).toEqual(NO_WEB_SEARCH);

      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
      expect(await fetchWebSearchOptions()).toEqual(NO_WEB_SEARCH);
    });
  });
});

const renderAnswer = (message: Parameters<typeof ChatMessageItem>[0]['message']) => render(
  <ChatMessageItem
    message={message}
    index={0}
    isLastAssistant
    isSending={false}
    renderBotAvatar={() => null}
    onRetryStreamMessage={vi.fn()}
    onFeedback={vi.fn()}
    onOpenStudio={vi.fn()}
    onOpenNoaWallet={vi.fn()}
    onSendMessage={vi.fn()}
    onOpenImagePreview={vi.fn()}
  />
);

describe('searched answers', () => {
  it('shows a progress line instead of a cursor while the search runs', () => {
    renderAnswer({
      role: 'assistant', content: '', timestamp: '2026-10-30T10:00:00Z', streamStatus: 'streaming', streamPhase: 'working'
    });
    // It says the answer is being prepared, never that a search is running: whether
    // the model searches is only known when it answers.
    expect(screen.getByRole('status')).toHaveTextContent('در حال فکر کردن');
    expect(screen.getByText('در حال فکر کردن', { selector: '.chat-reply__status' })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('جستجو در اینترنت');
    expect(screen.queryByLabelText('در حال نوشتن')).toBeNull();
  });

  const searched = {
    role: 'assistant' as const,
    content: 'دلار حدود ۲۷۱ هزار تومان است.',
    timestamp: '2026-10-30T10:00:00Z',
    streamStatus: 'completed' as const,
    webSearch: {
      level: 'medium' as const,
      queries: ['قیمت دلار امروز'],
      sources: [
        { title: 'alanchand.com', url: 'https://example.com/a' },
        { title: 'iranintl.com', url: 'https://example.com/b' },
        { title: 'tgju.org', url: 'https://example.com/c' },
        { title: 'donya-e-eqtesad.com', url: 'https://example.com/d' }
      ]
    }
  };

  it('is one small closed row until it is opened: the count, no links yet', () => {
    renderAnswer(searched);
    const region = screen.getByRole('region', { name: 'منابع جستجو' });
    const toggle = within(region).getByRole('button', { name: /منابع/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('۴');
    expect(within(region).queryAllByRole('link')).toHaveLength(0);
    expect(region).not.toHaveTextContent('با اجازه‌ی بزرگ‌ترها');
    // Only the first three sites get a mark in the closed row.
    expect(region.querySelectorAll('.web-sources__marks .web-sources__mark')).toHaveLength(3);
  });

  it('opens into the cited pages as safe links that open in a new tab', async () => {
    const user = userEvent.setup();
    renderAnswer(searched);
    const region = screen.getByRole('region', { name: 'منابع جستجو' });
    const toggle = within(region).getByRole('button', { name: /منابع/ });

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', region.querySelector('.web-sources__panel')?.id);
    const links = within(region).getAllByRole('link');
    expect(links).toHaveLength(4);
    expect(links[0]).toHaveAttribute('href', 'https://example.com/a');
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0].getAttribute('rel')).toContain('noopener');
    expect(links[0].getAttribute('rel')).toContain('noreferrer');
    expect(links[0]).toHaveAccessibleName(/alanchand\.com/);
    expect(region).toHaveTextContent('جستجو شد');
    expect(region).toHaveTextContent('قیمت دلار امروز');
    expect(region).toHaveTextContent('با اجازه‌ی بزرگ‌ترها');

    await user.click(toggle);
    expect(within(region).queryAllByRole('link')).toHaveLength(0);
  });

  it('opens and closes from the keyboard', async () => {
    const user = userEvent.setup();
    renderAnswer(searched);
    const toggle = screen.getByRole('button', { name: /منابع/ });
    toggle.focus();
    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard(' ');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows each site as a letter on a colour and fetches no icon from anywhere', async () => {
    const user = userEvent.setup();
    const { container } = renderAnswer(searched);
    await user.click(screen.getByRole('button', { name: /منابع/ }));
    const marks = [...container.querySelectorAll('.web-sources__list .web-sources__mark')];
    expect(marks.map((mark) => mark.textContent)).toEqual(['A', 'I', 'T', 'D']);
    expect(marks.every((mark) => (mark as HTMLElement).style.getPropertyValue('--mark-hue') !== '')).toBe(true);
    expect(container.querySelectorAll('img')).toHaveLength(0);
  });

  it('says nothing when the model answered without searching', () => {
    renderAnswer({
      role: 'assistant', content: 'سلام!', timestamp: '2026-10-30T10:00:00Z', streamStatus: 'completed',
      webSearch: { level: 'low', queries: [], sources: [] }
    });
    expect(screen.queryByRole('region', { name: 'منابع جستجو' })).toBeNull();
    expect(document.body).not.toHaveTextContent('منبع');
    expect(document.body).not.toHaveTextContent('جستجو');
  });

  it('shows nothing extra on an ordinary answer', () => {
    renderAnswer({ role: 'assistant', content: 'سلام!', timestamp: '2026-10-30T10:00:00Z', streamStatus: 'completed' });
    expect(screen.queryByRole('region', { name: 'منابع جستجو' })).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
