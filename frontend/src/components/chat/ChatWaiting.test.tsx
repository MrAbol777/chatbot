import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatWaiting } from './ChatWaiting';

describe('ChatWaiting', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-13T12:00:00Z')); });
  afterEach(() => vi.useRealTimers());

  const balls = (container: HTMLElement) => [...container.querySelectorAll('.chat-waiting__ball')];

  it('announces one steady status while the visible line changes', () => {
    const { container } = render(<ChatWaiting />);
    const line = () => container.querySelector('.chat-waiting__line')?.textContent;
    const first = line();
    act(() => { vi.advanceTimersByTime(4000); });
    expect(line()).not.toBe(first);
    expect(screen.getByRole('status')).toHaveTextContent('دارم فکر می‌کنم');
    expect(container).not.toHaveTextContent('اینترنت');
    // The toy stays out of the way of keyboards and screen readers.
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    act(() => { vi.advanceTimersByTime(12000); });
    expect(line()).toContain('حواسم بهت هست');
  });

  it('pops a ball once, refills it, and keeps the score across the hand-over', () => {
    const first = render(<ChatWaiting />);
    const ball = balls(first.container)[0];
    fireEvent.pointerDown(ball);
    fireEvent.pointerDown(ball);
    expect(first.container).toHaveTextContent('۱ تا ترکوندی');
    act(() => { vi.advanceTimersByTime(800); });
    expect(first.container.querySelector('.is-popped')).toBeNull();
    expect(balls(first.container)).toHaveLength(5);
    first.unmount();

    const second = render(<ChatWaiting />);
    expect(second.container).toHaveTextContent('۱ تا ترکوندی');
    second.unmount();
    act(() => { vi.advanceTimersByTime(5000); });
    expect(render(<ChatWaiting />).container).not.toHaveTextContent('ترکوندی');
  });
});
