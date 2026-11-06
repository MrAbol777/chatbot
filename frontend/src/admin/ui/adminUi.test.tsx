import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SectionBoundary from './SectionBoundary';
import SubTabs, { SubPanel } from './SubTabs';
import { ViewOnly } from './ViewOnly';
import { buildAdminUrl, navigateAdmin, readAdminRoute, useAdminView } from './adminRoute';

beforeEach(() => {
  window.history.replaceState(null, '', '/admin');
});

describe('admin route', () => {
  it('builds clean URLs: a new page drops the old query, a view change keeps the page', () => {
    expect(buildAdminUrl({ tab: 'users' }, '?tab=noaFinance&view=receipts&ticket=9')).toBe('/admin?tab=users');
    expect(buildAdminUrl({ view: 'receipts' }, '?tab=noaFinance')).toBe('/admin?tab=noaFinance&view=receipts');
    expect(buildAdminUrl({ view: null }, '?tab=noaFinance&view=receipts')).toBe('/admin?tab=noaFinance');
    expect(buildAdminUrl({ tab: 'userTimeline', user: 'u-1' }, '')).toBe('/admin?tab=userTimeline&user=u-1');
  });

  it('navigating pushes history, ignores a no-op and exposes a stable snapshot', () => {
    const before = window.history.length;
    navigateAdmin({ tab: 'errors' });
    expect(window.location.search).toBe('?tab=errors');
    expect(window.history.length).toBe(before + 1);
    const snapshot = readAdminRoute();
    navigateAdmin({ tab: 'errors' });
    expect(window.history.length).toBe(before + 1);
    expect(readAdminRoute()).toBe(snapshot);
  });

  it('the default view stays out of the URL and an unknown view falls back to it', () => {
    window.history.replaceState(null, '', '/admin?tab=noaFinance&view=bogus');
    const { result } = renderHook(() => useAdminView(['overview', 'receipts'] as const));
    expect(result.current[0]).toBe('overview');

    act(() => result.current[1]('receipts'));
    expect(window.location.search).toBe('?tab=noaFinance&view=receipts');
    expect(result.current[0]).toBe('receipts');

    act(() => result.current[1]('overview'));
    expect(window.location.search).toBe('?tab=noaFinance');
    expect(result.current[0]).toBe('overview');
  });
});

function Demo() {
  const [value, setValue] = useState<'a' | 'b' | 'c'>('a');
  return (
    <div dir="rtl">
      <SubTabs
        idPrefix="demo"
        label="بخش‌ها"
        value={value}
        onChange={setValue}
        tabs={[
          { id: 'a', label: 'الف' },
          { id: 'b', label: 'ب', badge: 3, tone: 'attention' },
          { id: 'c', label: 'ج', badge: 0 }
        ]}
      />
      <SubPanel idPrefix="demo" id="a" active={value === 'a'}>پنل الف</SubPanel>
      <SubPanel idPrefix="demo" id="b" active={value === 'b'}>پنل ب</SubPanel>
      <SubPanel idPrefix="demo" id="c" active={value === 'c'}>پنل ج</SubPanel>
    </div>
  );
}

describe('SubTabs', () => {
  it('links each tab to its panel and mounts only the active one', () => {
    render(<Demo />);
    const first = screen.getByRole('tab', { name: 'الف' });
    expect(first).toHaveAttribute('aria-selected', 'true');
    expect(first).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tab', { name: /ب/ })).toHaveAttribute('tabindex', '-1');
    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveAttribute('aria-labelledby', first.id);
    expect(first).toHaveAttribute('aria-controls', panel.id);
    expect(screen.queryByText('پنل ب')).not.toBeInTheDocument();
  });

  it('shows a badge only when it has something to say', () => {
    render(<Demo />);
    expect(screen.getByRole('tab', { name: /ب/ })).toHaveTextContent('3');
    expect(screen.getByRole('tab', { name: 'ج' })).toHaveTextContent(/^ج$/);
  });

  it('moves with the arrow keys in the reading direction and wraps around', async () => {
    const user = userEvent.setup();
    render(<Demo />);
    screen.getByRole('tab', { name: 'الف' }).focus();

    // In RTL the next tab is to the left.
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: /ب/ })).toHaveAttribute('aria-selected', 'true');
    await vi.waitFor(() => expect(screen.getByRole('tab', { name: /ب/ })).toHaveFocus());
    expect(screen.getByRole('tabpanel')).toHaveTextContent('پنل ب');

    await user.keyboard('{ArrowRight}{ArrowRight}');
    await vi.waitFor(() => expect(screen.getByRole('tab', { name: 'ج' })).toHaveAttribute('aria-selected', 'true'));

    await user.keyboard('{Home}');
    await vi.waitFor(() => expect(screen.getByRole('tab', { name: 'الف' })).toHaveAttribute('aria-selected', 'true'));
    await user.keyboard('{End}');
    await vi.waitFor(() => expect(screen.getByRole('tab', { name: 'ج' })).toHaveAttribute('aria-selected', 'true'));
  });
});

describe('ViewOnly', () => {
  it('renders only for the matching view', () => {
    const { rerender } = render(<ViewOnly view="a" show="a"><p>نمایش</p></ViewOnly>);
    expect(screen.getByText('نمایش')).toBeInTheDocument();
    rerender(<ViewOnly view="b" show="a"><p>نمایش</p></ViewOnly>);
    expect(screen.queryByText('نمایش')).not.toBeInTheDocument();
  });
});

describe('SectionBoundary', () => {
  it('contains a crashing page and lets it retry, leaving the rest alone', async () => {
    const user = userEvent.setup();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let shouldCrash = true;
    const Page = () => {
      if (shouldCrash) throw new Error('boom');
      return <p>صفحه سالم</p>;
    };
    render(
      <div>
        <nav>ناوبری سالم</nav>
        <SectionBoundary label="کاربران"><Page /></SectionBoundary>
      </div>
    );
    expect(screen.getByRole('alert')).toHaveTextContent('بخش «کاربران» بارگذاری نشد');
    expect(screen.getByText('ناوبری سالم')).toBeInTheDocument();

    shouldCrash = false;
    await user.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    expect(screen.getByText('صفحه سالم')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
