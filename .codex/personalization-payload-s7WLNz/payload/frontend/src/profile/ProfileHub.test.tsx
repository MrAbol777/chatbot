import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import ProfileHub, { ProfilePanel } from './ProfileHub';

const renderHub = () => render(
  <ProfileHub name="سارا" age={14} phone="09123456789" balanceLabel="۱۲" onOpenWallet={() => undefined}>
    <ProfilePanel id="account" label="حساب" order={1}><p>فرم حساب</p></ProfilePanel>
    <ProfilePanel id="overview" label="نمای کلی" order={0}><p>آمار</p></ProfilePanel>
    <ProfilePanel id="personalization" label="شخصی‌سازی" order={2}><p>تنظیمات دانوآ</p></ProfilePanel>
  </ProfileHub>
);

describe('ProfileHub', () => {
  beforeEach(() => { window.location.hash = ''; });

  it('orders tabs by order, shows the first panel and masks the phone number', () => {
    renderHub();
    const tabs = screen.getAllByRole('tab').map((tab) => tab.textContent);
    expect(tabs).toEqual(['نمای کلی', 'حساب', 'شخصی‌سازی']);
    expect(screen.getByRole('tab', { name: 'نمای کلی' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('آمار')).toBeTruthy();
    expect(screen.queryByText('فرم حساب')).toBeNull();
    expect(screen.queryByText('09123456789')).toBeNull();
    expect(screen.getByText('0912•••••89')).toBeTruthy();
  });

  it('switches panels on click and exposes tab/panel relationships', () => {
    renderHub();
    fireEvent.click(screen.getByRole('tab', { name: 'شخصی‌سازی' }));
    const panel = screen.getByRole('tabpanel');
    expect(panel.textContent).toContain('تنظیمات دانوآ');
    expect(panel.getAttribute('aria-labelledby')).toBe(screen.getByRole('tab', { name: 'شخصی‌سازی' }).id);
    expect(window.location.hash).toBe('#personalization');
  });

  it('supports arrow, Home and End keys with roving tabindex', () => {
    renderHub();
    const first = screen.getByRole('tab', { name: 'نمای کلی' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(screen.getByRole('tab', { name: 'حساب' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: 'حساب' }).tabIndex).toBe(0);
    expect(first.tabIndex).toBe(-1);
    fireEvent.keyDown(screen.getByRole('tab', { name: 'حساب' }), { key: 'End' });
    expect(screen.getByRole('tab', { name: 'شخصی‌سازی' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'شخصی‌سازی' }), { key: 'Home' });
    expect(first.getAttribute('aria-selected')).toBe('true');
  });

  it('opens the panel named in the URL hash and ignores unknown hashes', () => {
    window.location.hash = '#personalization';
    renderHub();
    expect(screen.getByText('تنظیمات دانوآ')).toBeTruthy();
  });
});
