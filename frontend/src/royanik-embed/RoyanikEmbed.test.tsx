import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import RoyanikEmbed from './RoyanikEmbed';

const encoder = new TextEncoder();
const sse = (...events: Array<[string, unknown]>) => events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`).join('');

const streamResponse = (text: string) => new Response(new ReadableStream<Uint8Array>({
  start(controller) { controller.enqueue(encoder.encode(text)); controller.close(); }
}), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const ALLOWANCE = { expiresAt: '2026-12-19T12:00:00Z', limits: { dailyLimit: 20, remaining: 20 } };

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;
const installFetch = (chat: Handler, session: Handler = () => json(ALLOWANCE)) => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/assistant/session')) return session(url, init);
    if (url.endsWith('/assistant/chat')) return chat(url, init);
    throw new Error(`unexpected request ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const open = (hash = '#token=session-token&parent=https%3A%2F%2Froyanick.com') => {
  window.history.replaceState(null, '', `/embed/royanik${hash}`);
  return render(<RoyanikEmbed />);
};

const answer = (text: string, extra: Array<[string, unknown]> = []) => streamResponse(sse(
  ['status', { phase: 'started' }],
  ...extra,
  ['delta', { text }],
  ['done', { usage: {}, toolCalls: extra.length ? 1 : 0, limits: { dailyLimit: 20, remaining: 19 } }]
));

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('RoyanikEmbed', () => {
  it('asks to reopen from Royanik when no session token was given', () => {
    installFetch(() => { throw new Error('no requests expected'); });
    open('');
    expect(screen.getByRole('alert')).toHaveTextContent('دستیار آماده نیست');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('reads the token once, removes it from the address bar and shows the allowance in Persian digits', async () => {
    const fetchMock = installFetch(() => { throw new Error('unused'); });
    open();
    expect(window.location.hash).toBe('');
    expect(await screen.findByLabelText(/پیام از/)).toHaveTextContent('۲۰ از ۲۰ پیام');
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer session-token');
    expect(screen.getByRole('heading', { name: 'سلام! چطور کمکت کنم؟' })).toBeInTheDocument();
  });

  it('streams an answer, shows what it read and updates the allowance', async () => {
    const user = userEvent.setup();
    const fetchMock = installFetch(() => answer('خط ۳ مشکل دارد.', [
      ['tool_start', { id: 'c1', tool: 'simulation.result' }],
      ['tool_end', { id: 'c1', tool: 'simulation.result', ok: true, code: null }]
    ]));
    open();
    await screen.findByLabelText(/پیام از/);
    await user.type(screen.getByRole('textbox', { name: 'پیامت را بنویس' }), 'چرا خطا داد؟');
    await user.click(screen.getByRole('button', { name: 'ارسال' }));

    expect(await screen.findByText('خط ۳ مشکل دارد.')).toBeInTheDocument();
    expect(screen.getByText('نتیجهٔ شبیه‌ساز را دیدم')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(/پیام از/)).toHaveTextContent('۱۹ از ۲۰ پیام'));
    const body = JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string);
    expect(body).toEqual({ messages: [{ role: 'user', content: 'چرا خطا داد؟' }] });
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('a quick prompt sends immediately; Enter sends but Shift+Enter and IME composition do not', async () => {
    const user = userEvent.setup();
    const fetchMock = installFetch(() => answer('باشه'));
    open();
    await screen.findByLabelText(/پیام از/);
    const box = screen.getByRole('textbox');
    await user.type(box, 'یک{Shift>}{Enter}{/Shift}دو');
    expect(box).toHaveValue('یک\nدو');
    expect(fetchMock).toHaveBeenCalledTimes(1); // only the allowance check
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await user.keyboard('{Enter}');
    await screen.findByText('باشه');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Starting a new chat brings the quick prompts back.
    await user.click(screen.getByRole('button', { name: 'گفت‌وگوی تازه' }));
    await user.click(screen.getByRole('button', { name: 'این درس را ساده برایم توضیح بده' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(JSON.parse((fetchMock.mock.calls[2][1] as RequestInit).body as string).messages).toEqual([{ role: 'user', content: 'این درس را ساده برایم توضیح بده' }]);
  });

  it('keeps the earlier turns as history for the next question', async () => {
    const user = userEvent.setup();
    const fetchMock = installFetch(() => answer('جواب'));
    open();
    await screen.findByLabelText(/پیام از/);
    await user.type(screen.getByRole('textbox'), 'اول{Enter}');
    await screen.findByText('جواب');
    await waitFor(() => expect(screen.getByRole('button', { name: 'ارسال' })).toBeDisabled());
    await user.type(screen.getByRole('textbox'), 'دوم{Enter}');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(JSON.parse((fetchMock.mock.calls[2][1] as RequestInit).body as string).messages).toEqual([
      { role: 'user', content: 'اول' }, { role: 'assistant', content: 'جواب' }, { role: 'user', content: 'دوم' }
    ]);
  });

  it('locks the composer when the daily limit is reached', async () => {
    const user = userEvent.setup();
    installFetch(() => json({ error: { code: 'DAILY_LIMIT_REACHED', limits: { dailyLimit: 20, remaining: 0 } } }, 429));
    open();
    await screen.findByLabelText(/پیام از/);
    await user.type(screen.getByRole('textbox'), 'سلام{Enter}');
    expect(await screen.findAllByText('سهمیهٔ امروزت تمام شد. فردا دوباره می‌توانی بپرسی.')).not.toHaveLength(0);
    await waitFor(() => expect(screen.getByRole('textbox')).toBeDisabled());
    expect(screen.getByLabelText(/پیام از/)).toHaveTextContent('۰ از ۲۰ پیام');
  });

  it('shows the expired state when the session is refused, and a fresh token from the parent revives it', async () => {
    installFetch(() => answer('x'), (_url, init) => {
      const token = ((init?.headers as Record<string, string>) || {}).Authorization;
      return token === 'Bearer session-token' ? json({ error: { code: 'TOKEN_EXPIRED' } }, 401) : json(ALLOWANCE);
    });
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent('نشست تمام شد');
    // Messages from other origins are ignored; the declared parent's is honoured.
    act(() => { window.dispatchEvent(new MessageEvent('message', { origin: 'https://evil.test', source: window.parent, data: { source: 'danoa-royanik-assistant', type: 'session', token: 'stolen' } })); });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    act(() => { window.dispatchEvent(new MessageEvent('message', { origin: 'https://royanick.com', source: window.parent, data: { source: 'danoa-royanik-assistant', type: 'session', token: 'fresh-token' } })); });
    expect(await screen.findByRole('textbox')).toBeInTheDocument();
  });

  it('turns an outage into a retry button that asks again', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const fetchMock = installFetch(() => {
      calls += 1;
      return calls === 1 ? streamResponse(sse(['status', { phase: 'started' }], ['error', { code: 'ASSISTANT_UNAVAILABLE', message: 'x' }])) : answer('حالا شد');
    });
    open();
    await screen.findByLabelText(/پیام از/);
    await user.type(screen.getByRole('textbox'), 'سلام{Enter}');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('این پیام از سهمیه‌ات کم نشد');
    await user.click(within(alert).getByRole('button', { name: 'تلاش دوباره' }));
    expect(await screen.findByText('حالا شد')).toBeInTheDocument();
    const retryBody = JSON.parse((fetchMock.mock.calls[2][1] as RequestInit).body as string);
    expect(retryBody.messages).toEqual([{ role: 'user', content: 'سلام' }]);
  });

  it('stops a running answer and keeps what was already written', async () => {
    const user = userEvent.setup();
    installFetch((_url, init) => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(sse(['delta', { text: 'نیمه' }])));
        init?.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
      }
    }), { status: 200 }));
    open();
    await screen.findByLabelText(/پیام از/);
    await user.type(screen.getByRole('textbox'), 'سلام{Enter}');
    await screen.findByText('نیمه');
    await user.click(screen.getByRole('button', { name: 'توقف جواب' }));
    expect(await screen.findByText('جواب متوقف شد.')).toBeInTheDocument();
    expect(screen.getByText('نیمه')).toBeInTheDocument();
  });

  it('renders markdown safely: code with a copy button, safe links, and no raw HTML', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    installFetch(() => answer('```python\nled.on()\n```\n\n[مستندات](https://example.test) <img src=x onerror=alert(1)> <script>alert(1)</script>'));
    const { container } = open();
    await screen.findByLabelText(/پیام از/);
    await user.type(screen.getByRole('textbox'), 'کد بده{Enter}');
    expect(await screen.findByText('led.on()')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'مستندات' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('pre')).toHaveAttribute('dir', 'ltr');
    await user.click(screen.getByRole('button', { name: 'کپی کد' }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('led.on()'));
  });

  it('refuses over-long messages before sending', async () => {
    const fetchMock = installFetch(() => answer('x'));
    open();
    await screen.findByLabelText(/پیام از/);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(box.maxLength).toBe(2000);
    fireEvent.change(box, { target: { value: 'ا'.repeat(2500) } });
    expect(box.value.length).toBe(2000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
