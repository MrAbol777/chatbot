import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatScrollAnchor } from './useChatScrollAnchor';

type Msg = { id: string; role: 'user' | 'assistant'; timestamp: string; content: string; streamStatus?: string };

const makeMessages = (prefix: string, count: number): Msg[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `${prefix}${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    timestamp: `${prefix}${index}`,
    content: `text ${index}`
  }));

const SCROLL_HEIGHT = 2000;
const CLIENT_HEIGHT = 600;

let container: HTMLElement;
let spacer: HTMLDivElement;
let scrollToMock: ReturnType<typeof vi.fn>;
let containerRef: { current: HTMLElement | null };
let spacerRef: { current: HTMLDivElement | null };

beforeEach(() => {
  container = document.createElement('main');
  spacer = document.createElement('div');
  container.appendChild(spacer);
  document.body.appendChild(container);
  Object.defineProperty(container, 'scrollHeight', { configurable: true, get: () => SCROLL_HEIGHT });
  Object.defineProperty(container, 'clientHeight', { configurable: true, get: () => CLIENT_HEIGHT });
  let top = 0;
  Object.defineProperty(container, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => { top = value; } });
  containerRef = { current: container };
  spacerRef = { current: spacer };
  scrollToMock = vi.fn();
  (container as unknown as { scrollTo: unknown }).scrollTo = scrollToMock;
});

afterEach(() => {
  container.remove();
});

const frame = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });

const setup = (initial: { id: string | null; messages: Msg[]; sending?: boolean }) =>
  renderHook(
    (props: { id: string | null; messages: Msg[]; sending: boolean }) =>
      useChatScrollAnchor(containerRef, spacerRef, props.id, props.messages, true, props.sending),
    { initialProps: { id: initial.id, messages: initial.messages, sending: initial.sending ?? false } }
  );

const scrollTo = (top: number) => {
  act(() => {
    container.scrollTop = top;
    container.dispatchEvent(new Event('scroll'));
  });
};

describe('useChatScrollAnchor behavior', () => {
  it('opens a conversation at the end', async () => {
    setup({ id: 'a', messages: makeMessages('a', 6) });
    await frame();
    expect(container.scrollTop).toBe(SCROLL_HEIGHT);
  });

  it('shows the jump button only when far from the end', async () => {
    const hook = setup({ id: 'a', messages: makeMessages('a', 6) });
    await frame();
    scrollTo(SCROLL_HEIGHT - CLIENT_HEIGHT);
    expect(hook.result.current.showJump).toBe(false);
    scrollTo(100);
    expect(hook.result.current.showJump).toBe(true);
  });

  it('restores the reading position when returning to a conversation', async () => {
    const a = makeMessages('a', 6);
    const b = makeMessages('b', 6);
    const hook = setup({ id: 'a', messages: a });
    await frame();
    scrollTo(300);
    hook.rerender({ id: 'b', messages: b, sending: false });
    await frame();
    expect(container.scrollTop).toBe(SCROLL_HEIGHT);
    hook.rerender({ id: 'a', messages: a, sending: false });
    await frame();
    expect(container.scrollTop).toBe(300);
  });

  it('eases a newly sent message to the top', async () => {
    const messages = makeMessages('a', 6);
    const hook = setup({ id: 'a', messages });
    await frame();
    // Let the opening settle window pass so it cannot interfere.
    act(() => { container.dispatchEvent(new Event('wheel')); });
    scrollToMock.mockClear();
    const row = document.createElement('div');
    row.className = 'message-row user';
    container.insertBefore(row, spacer);
    hook.rerender({ id: 'a', messages: [...messages, { id: 'u-new', role: 'user', timestamp: 'now', content: 'hi' }], sending: true });
    expect(scrollToMock).toHaveBeenCalledTimes(1);
    expect(scrollToMock.mock.calls[0][0]).toMatchObject({ behavior: 'smooth' });
  });

  it('does not treat a history refetch as a send', async () => {
    const messages = makeMessages('a', 4);
    const hook = setup({ id: 'a', messages });
    await frame();
    act(() => { container.dispatchEvent(new Event('wheel')); });
    scrollToMock.mockClear();
    hook.rerender({ id: 'a', messages: makeMessages('a', 14), sending: false });
    expect(scrollToMock).not.toHaveBeenCalled();
  });

  it('does not treat an already-complete reply pair as a send', async () => {
    const messages = makeMessages('a', 4);
    const hook = setup({ id: 'a', messages });
    await frame();
    act(() => { container.dispatchEvent(new Event('wheel')); });
    scrollToMock.mockClear();
    hook.rerender({
      id: 'a',
      messages: [...messages, { id: 'u9', role: 'user', timestamp: 't9', content: 'q' }, { id: 'a9', role: 'assistant', timestamp: 't9a', content: 'full answer' }],
      sending: false
    });
    expect(scrollToMock).not.toHaveBeenCalled();
  });

  it('offers a way back after a long jump to the end', async () => {
    const hook = setup({ id: 'a', messages: makeMessages('a', 6) });
    await frame();
    scrollTo(100);
    expect(hook.result.current.hasResume).toBe(false);
    act(() => { hook.result.current.scrollToBottom(); });
    expect(hook.result.current.hasResume).toBe(true);
    act(() => { hook.result.current.resumeReading(); });
    expect(scrollToMock).toHaveBeenLastCalledWith(expect.objectContaining({ top: 100 }));
    expect(hook.result.current.hasResume).toBe(false);
  });
});
