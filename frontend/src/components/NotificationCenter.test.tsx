import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import NotificationCenter, { whenFa, type NotificationCenterItem } from './NotificationCenter';

const item = (id: string, extra: Partial<NotificationCenterItem> = {}): NotificationCenterItem => ({
  id, title: `خبر ${id}`, message: 'متن خبر', priority: 'normal', unread: true, ...extra
});

const setup = (items: NotificationCenterItem[], loading = false) => {
  const onRead = vi.fn();
  const onAction = vi.fn();
  render(<><button type="button">بیرون</button><NotificationCenter items={items} loading={loading} onRead={onRead} onAction={onAction} /></>);
  const bell = screen.getByRole('button', { name: /^خبرها/ });
  fireEvent.click(bell);
  return { onRead, onAction, bell };
};

describe('NotificationCenter', () => {
  it('opening an item reads it; only its own button follows the link', () => {
    const { onRead, onAction, bell } = setup([item('1', { actionUrl: '/studio', actionLabel: 'بریم' }), item('2', { unread: false })]);
    expect(bell).toHaveAccessibleName('خبرها، ۱ خبر نخونده');
    const first = screen.getByRole('button', { name: /خبر 1/ });
    fireEvent.click(first);
    expect(first).toHaveAttribute('aria-expanded', 'true');
    expect(onRead).toHaveBeenCalledWith([expect.objectContaining({ id: '1' })]);
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /خبر 2/ }));
    expect(onRead).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'بریم' }));
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }));
  });

  it('reads everything at once', () => {
    const { onRead } = setup([item('1'), item('2'), item('3', { unread: false })]);
    fireEvent.click(screen.getByRole('button', { name: 'همه رو دیدم' }));
    expect(onRead.mock.calls[0][0].map((entry: NotificationCenterItem) => entry.id)).toEqual(['1', '2']);
  });

  it('closes with Escape (back to the bell) and with a tap outside', () => {
    const { bell } = setup([]);
    expect(within(screen.getByRole('dialog', { name: 'خبرها' })).getByText('فعلاً خبری نیست')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bell).toHaveFocus();
    fireEvent.click(bell);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'بیرون' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not claim there is no news before the list arrives', () => {
    setup([], true);
    expect(screen.queryByText('فعلاً خبری نیست')).toBeNull();
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('says when in plain words', () => {
    const now = new Date('2026-12-14T12:00:00Z').getTime();
    const ago = (minutes: number) => whenFa(new Date(now - minutes * 60_000).toISOString(), now);
    expect([ago(0), ago(5), ago(180), ago(1500), ago(4320)]).toEqual(['همین الان', '۵ دقیقه پیش', '۳ ساعت پیش', 'دیروز', '۳ روز پیش']);
    expect(whenFa('nope')).toBe('');
  });
});
