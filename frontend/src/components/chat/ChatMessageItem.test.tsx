import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ChatMessageItem } from './ChatMessageItem';

const renderMessage = (content: string) => render(
  <ChatMessageItem
    message={{ role: 'assistant', content, timestamp: '2026-10-25T12:00:00Z' }}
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

describe('chat markdown rendering', () => {
  it('passes the message draft to Image Studio through a keyboard-accessible action', async () => {
    const openStudio = vi.fn();
    const handoff = { version: 1 as const, prompt: 'تصویر مدار سنسور خط', mode: 'generate' as const, referenceImageUrls: [], technical: true, sourceConversationId: 'robot', sourceMessageId: 'message' };
    render(<ChatMessageItem
      message={{ role: 'assistant', content: 'درخواست آماده است.', timestamp: '2026-10-28', imageStudioRedirect: true, imageStudioHandoff: handoff }}
      index={0} isLastAssistant isSending={false} renderBotAvatar={() => null}
      onRetryStreamMessage={vi.fn()} onFeedback={vi.fn()} onOpenStudio={openStudio}
      onOpenNoaWallet={vi.fn()} onSendMessage={vi.fn()} onOpenImagePreview={vi.fn()}
    />);
    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'باز کردن در استودیو تصویر' });
    button.focus();
    await user.keyboard('{Enter}');
    expect(openStudio).toHaveBeenCalledWith(handoff);
  });
  it('keeps inline code in its paragraph and renders fenced code without nested pre elements', () => {
    const { container } = renderMessage('از `console.log` استفاده کن.\n\n```javascript\nconst answer = 42;\n```\n\n```\nplain code\n```');

    expect(container.querySelector('p > code.chatgpt-inline-code')).toHaveTextContent('console.log');
    expect(container.querySelectorAll('.chatgpt-codeblock')).toHaveLength(2);
    expect(container.querySelectorAll('pre')).toHaveLength(2);
    expect(container.querySelector('pre pre')).toBeNull();
    const lang = container.querySelector('.chatgpt-codeblock__lang');
    expect(lang).toHaveTextContent('کد جاوااسکریپت');
    expect(lang).toHaveAttribute('title', 'javascript');
  });

  it('offers suggestions that belong to the answer and sends one as a message', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn();
    render(<ChatMessageItem
      message={{ role: 'assistant', content: 'مثال:\n```python\n# انتخاب یک عدد\nprint(1)\n```\nمی‌خوای ادامه بدیم؟', timestamp: '2026-10-25T12:00:00Z', streamStatus: 'completed' }}
      index={0} isLastAssistant isSending={false} renderBotAvatar={() => null}
      onRetryStreamMessage={vi.fn()} onFeedback={vi.fn()} onOpenStudio={vi.fn()}
      onOpenNoaWallet={vi.fn()} onSendMessage={onSendMessage} onOpenImagePreview={vi.fn()}
    />);
    const group = screen.getByRole('group', { name: 'بعدش چی؟' });
    const labels = within(group).getAllByRole('button').map((button) => button.textContent);
    expect(labels).toEqual(['خط‌به‌خط توضیح بده', 'یه تمرین بده', 'باحال‌ترش کن']);
    await user.click(within(group).getByRole('button', { name: 'یه تمرین بده' }));
    expect(onSendMessage).toHaveBeenCalledWith('یه تمرین بده');
  });

  it('hides follow-up chips while streaming, for older answers and while sending', () => {
    const base = { role: 'assistant' as const, content: 'سلام!', timestamp: '2026-10-25T12:00:00Z', followups: ['یه معما بگو'] };
    const props = {
      index: 0, renderBotAvatar: () => null, onRetryStreamMessage: vi.fn(), onFeedback: vi.fn(), onOpenStudio: vi.fn(),
      onOpenNoaWallet: vi.fn(), onSendMessage: vi.fn(), onOpenImagePreview: vi.fn()
    };
    const { rerender } = render(<ChatMessageItem {...props} message={{ ...base, streamStatus: 'streaming' }} isLastAssistant isSending />);
    expect(screen.queryByRole('group', { name: 'بعدش چی؟' })).toBeNull();
    rerender(<ChatMessageItem {...props} message={{ ...base, streamStatus: 'completed' }} isLastAssistant={false} isSending={false} />);
    expect(screen.queryByRole('group', { name: 'بعدش چی؟' })).toBeNull();
    rerender(<ChatMessageItem {...props} message={{ ...base, streamStatus: 'failed' }} isLastAssistant isSending={false} />);
    expect(screen.queryByRole('group', { name: 'بعدش چی؟' })).toBeNull();
    rerender(<ChatMessageItem {...props} message={{ ...base, streamStatus: 'completed' }} isLastAssistant isSending />);
    expect(within(screen.getByRole('group', { name: 'بعدش چی؟' })).getAllByRole('button').every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  });

  it('asks Danoa to explain a single code line without changing what copy sends', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn();
    render(<ChatMessageItem
      message={{ role: 'assistant', content: '```python\nx = 1\nprint(x)\n```', timestamp: '2026-10-25T12:00:00Z', streamStatus: 'completed' }}
      index={0} isLastAssistant={false} isSending={false} renderBotAvatar={() => null}
      onRetryStreamMessage={vi.fn()} onFeedback={vi.fn()} onOpenStudio={vi.fn()}
      onOpenNoaWallet={vi.fn()} onSendMessage={onSendMessage} onOpenImagePreview={vi.fn()}
    />);
    const asks = screen.getAllByRole('button', { name: 'این خط چی کار می‌کنه؟' });
    expect(asks).toHaveLength(2);
    await user.click(asks[1]);
    expect(onSendMessage).toHaveBeenCalledWith('این خط کد چی کار می‌کنه؟ ساده توضیح بده:\n```\nprint(x)\n```');
  });

  it('copies only the contents of the selected code block', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    renderMessage('```typescript\nconst answer = 42;\n```');

    await user.click(screen.getByRole('button', { name: 'کپی کد' }));

    expect(writeText).toHaveBeenCalledWith('const answer = 42;');
    expect(screen.getByRole('button', { name: 'کپی شد' })).toBeInTheDocument();
    writeText.mockRestore();
  });

  it('copies through the selection fallback when the clipboard API rejects', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('permission denied'));
    const copy = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: copy });
    try {
      renderMessage('```python\nprint("سلام")\n```');
      await user.click(screen.getByRole('button', { name: 'کپی کد' }));
      expect(copy).toHaveBeenCalledWith('copy');
      expect(screen.getByRole('button', { name: 'کپی شد' })).toBeInTheDocument();
    } finally {
      writeText.mockRestore();
      Reflect.deleteProperty(document, 'execCommand');
    }
  });

  it('renders the built-in roll diagram alongside the original explanation', () => {
    renderMessage('رول یک چرخش است.\n\n```danoa-diagram\nairplane-roll\n```');
    expect(screen.getByText('رول یک چرخش است.')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /محور طولی از دماغه تا دم/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'دانلود کد' })).not.toBeInTheDocument();
  });

  it('renders inline and stand-alone math in Persian text alongside ordinary code', async () => {
    const { container } = renderMessage('عدد $\\sqrt{25}=5$ است.\n\n$$\na^2+b^2=c^2\n$$\n\n```python\nprint(5)\n```');
    await waitFor(() => expect(container.querySelectorAll('.katex')).toHaveLength(2));
    expect(container.querySelector('.katex-display math')?.namespaceURI).toBe('http://www.w3.org/1998/Math/MathML');
    expect(screen.getAllByRole('button', { name: 'کپی کد' })).toHaveLength(1);
  });

  it('lays out ordered teaching steps and presents image attribution', () => {
    const photos = [{
      title: 'Aircraft roll axis',
      source: 'https://commons.wikimedia.org/wiki/File:Axis.svg',
      preview: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Axis.svg/320px-Axis.svg.png'
    }, {
      title: 'Rejected preview',
      source: 'https://commons.wikimedia.org/wiki/File:Other.svg',
      preview: 'https://untrusted.test/image.png'
    }];
    renderMessage('راهنما\n\n```danoa-flow\nارسال | نور فرستاده می‌شود\nبازتاب | نور برمی‌گردد\n```\n\n```danoa-images\n'
      + JSON.stringify(photos) + '\n```');
    const flow = screen.getByRole('figure', { name: 'آموزش قدم‌به‌قدم' });
    expect(within(flow).getAllByRole('listitem')).toHaveLength(2);
    expect(within(flow).getByText('نور فرستاده می‌شود')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Aircraft roll axis' })).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(screen.getByRole('link', { name: /Aircraft roll axis/ })).toHaveAttribute('href', photos[0].source);
    expect(screen.queryByRole('img', { name: 'Rejected preview' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'دانلود کد' })).not.toBeInTheDocument();
  });

  it('keeps table semantics inside a keyboard-accessible scrolling region', () => {
    renderMessage('| روز | نتیجه |\n| --- | --- |\n| شنبه | شروع |');

    const region = screen.getByRole('region', { name: 'جدول پاسخ' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(within(region).getByRole('table')).toBeInTheDocument();
    expect(within(region).getAllByRole('columnheader')).toHaveLength(2);
  });
});

it('shows a compact file row and repairs a previously garbled Persian filename', () => {
  const originalName = 'قرارداد-نرم‌افزار.txt';
  const oldStoredName = Array.from(new TextEncoder().encode(originalName), (byte) => String.fromCharCode(byte)).join('');
  const { container } = render(<ChatMessageItem
    message={{ role: 'user', content: 'این چیه؟', timestamp: '2026-11-23T12:00:00Z', documents: [
      { documentId: 'file-1', name: oldStoredName, pageCount: 2 }
    ] }}
    index={0} isLastAssistant={false} isSending={false} renderBotAvatar={() => null}
    onRetryStreamMessage={vi.fn()} onFeedback={vi.fn()} onOpenStudio={vi.fn()}
    onOpenNoaWallet={vi.fn()} onSendMessage={vi.fn()} onOpenImagePreview={vi.fn()}
  />);

  expect(screen.getByText(originalName)).toHaveClass('message-document__name');
  expect(container.querySelector('.message-document')).toHaveAttribute('title', originalName);
  expect(container.querySelector('.message-document small')).toHaveTextContent('2 صفحه');
});

it('shows a distinct status for each file while a sent message uploads', () => {
  render(<ChatMessageItem
    message={{ role: 'user', content: 'این فایل‌ها را خلاصه کن.', timestamp: '2026-11-23T12:00:00Z', documents: [
      { documentId: 'file-1', name: 'اول.pdf', pageCount: 1 },
      { documentId: 'file-2', name: 'دوم.txt', pageCount: 1 }
    ] }}
    documentUploadStatuses={['uploaded', 'uploading']}
    index={0} isLastAssistant={false} isSending={true} renderBotAvatar={() => null}
    onRetryStreamMessage={vi.fn()} onFeedback={vi.fn()} onOpenStudio={vi.fn()}
    onOpenNoaWallet={vi.fn()} onSendMessage={vi.fn()} onOpenImagePreview={vi.fn()}
  />);

  expect(screen.getByText('بارگذاری شد')).toBeInTheDocument();
  expect(screen.getByText('در حال بارگذاری')).toBeInTheDocument();
});

it('offers "بیشتر بگرد" under a web answer that was not already the deepest', () => {
  const onSearchDeeper = vi.fn();
  const message = {
    role: 'assistant' as const, content: 'پایتخت فرانسه پاریسه.', timestamp: '2026-12-12T12:00:00Z', streamStatus: 'completed' as const,
    webSearch: { level: 'low' as const, queries: ['پایتخت فرانسه'], sources: [] }
  };
  const props = {
    index: 1, isLastAssistant: true, isSending: false, renderBotAvatar: () => null,
    onRetryStreamMessage: vi.fn(), onFeedback: vi.fn(), onOpenStudio: vi.fn(),
    onOpenNoaWallet: vi.fn(), onSendMessage: vi.fn(), onOpenImagePreview: vi.fn(), onSearchDeeper
  };
  const { rerender } = render(<ChatMessageItem message={message} {...props} />);
  fireEvent.click(screen.getByRole('button', { name: /بیشتر بگرد/ }));
  expect(onSearchDeeper).toHaveBeenCalledWith(message);

  rerender(<ChatMessageItem message={{ ...message, webSearch: { ...message.webSearch, level: 'high' as const } }} {...props} />);
  expect(screen.queryByRole('button', { name: /بیشتر بگرد/ })).toBeNull();
});

describe('what a child can do with an answer', () => {
  const answer = { id: 't1-assistant', role: 'assistant' as const, content: 'ماه دور زمین می‌چرخه.', timestamp: '2026-12-13T12:00:00Z', streamStatus: 'completed' as const };
  const setup = (extra: { isLastAssistant?: boolean; isSending?: boolean; message?: object } = {}) => {
    const onFeedback = vi.fn();
    const onSendMessage = vi.fn();
    const { message, ...rest } = extra;
    render(<ChatMessageItem
      message={{ ...answer, ...message }} index={1} isLastAssistant isSending={false} renderBotAvatar={() => null}
      onRetryStreamMessage={vi.fn()} onFeedback={onFeedback} onOpenStudio={vi.fn()} onOpenNoaWallet={vi.fn()}
      onSendMessage={onSendMessage} onOpenImagePreview={vi.fn()} {...rest}
    />);
    return { onFeedback, onSendMessage };
  };

  it('"نفهمیدم" records the feedback and asks for a simpler answer', () => {
    const { onFeedback, onSendMessage } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'نفهمیدم' }));
    expect(onFeedback).toHaveBeenCalledWith(expect.objectContaining({ id: 't1-assistant' }), 'down');
    expect(onSendMessage).toHaveBeenCalledOnce();
    expect(onSendMessage.mock.calls[0][0]).toContain('ساده‌تر');
  });

  it('taking "نفهمیدم" back, or tapping it on an older answer, sends nothing', () => {
    const undo = setup({ message: { feedback: 'down' } });
    fireEvent.click(screen.getByRole('button', { name: 'نفهمیدم' }));
    expect(undo.onFeedback).toHaveBeenCalledWith(expect.anything(), null);
    expect(undo.onSendMessage).not.toHaveBeenCalled();
    cleanup();

    const older = setup({ isLastAssistant: false });
    fireEvent.click(screen.getByRole('button', { name: 'نفهمیدم' }));
    expect(older.onFeedback).toHaveBeenCalledWith(expect.anything(), 'down');
    expect(older.onSendMessage).not.toHaveBeenCalled();
  });

  it('"عالی بود" only records the feedback', () => {
    const { onFeedback, onSendMessage } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'عالی بود' }));
    expect(onFeedback).toHaveBeenCalledWith(expect.anything(), 'up');
    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it('a key word offers "یعنی چی؟" first and only then asks', () => {
    const { onSendMessage } = setup({ message: { content: 'گیاه با **فتوسنتز** غذا می‌سازه، با **۶۰ درجه** گرما.\n\n**مراحل:**\n\n## **برگ**' } });
    expect(screen.getByRole('heading', { name: 'برگ' }).querySelector('[role="button"]')).toBeNull();
    expect(document.querySelectorAll('.answer-term')).toHaveLength(1); // not the measure, label or heading
    fireEvent.click(screen.getByRole('button', { name: 'فتوسنتز' }));
    expect(onSendMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'فتوسنتز یعنی چی؟' }));
    expect(onSendMessage).toHaveBeenCalledWith('«فتوسنتز» یعنی چی؟ ساده و کوتاه بگو.');
  });

  it('steps can be ticked off, with a cheer at the end, and nothing is sent', () => {
    const { onSendMessage } = setup({ message: { content: '1. آب بریز\n2. هم بزن' } });
    const balls = screen.getAllByRole('button', { name: 'این قدم رو انجام دادم' });
    expect(balls).toHaveLength(2);
    fireEvent.click(balls[0]);
    expect(balls[0]).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(/همه‌ش رو انجام دادی/)).toBeNull();
    fireEvent.click(balls[1]);
    expect(screen.getByText(/همه‌ش رو انجام دادی/)).toBeInTheDocument();
    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it('is not tappable while it is still being written', () => {
    setup({ message: { content: '1. **آب** بریز', streamStatus: 'streaming' } });
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByLabelText('در حال نوشتن')).toBeInTheDocument();
  });

  it('shows no buttons under an answer with no text', () => {
    setup({ message: { content: '' } });
    expect(screen.queryByRole('toolbar', { name: 'عملیات پیام' })).toBeNull();
  });
});

describe('step-by-step lesson', () => {
  const flow = (lines: string[], closed = true) => `این‌طوری بکار:\n\n\`\`\`danoa-flow\n${lines.join('\n')}${closed ? '\n```\n\nموفق باشی!' : ''}`;
  const lines = ['خاک بریز | لیوان رو پر کن.', 'دانه بکار | بذار تو خاک.', 'آب بده'];
  const show = (content: string, extra: object = {}) => {
    const onSendMessage = vi.fn();
    const element = (text: string, status: string) => (
      <ChatMessageItem
        message={{ role: 'assistant', content: text, timestamp: '2026-12-14T12:00:00Z', streamStatus: status as 'completed', ...extra }}
        index={1} isLastAssistant isSending={false} renderBotAvatar={() => null}
        onRetryStreamMessage={vi.fn()} onFeedback={vi.fn()} onOpenStudio={vi.fn()} onOpenNoaWallet={vi.fn()}
        onSendMessage={onSendMessage} onOpenImagePreview={vi.fn()}
      />
    );
    return { onSendMessage, element, ...render(element(content, 'completed')) };
  };
  const shown = (container: HTMLElement) => [...container.querySelectorAll('.lesson__step.is-shown .lesson__title')].map((node) => node.textContent);

  it('walks forward and back, ends with a cheer, and can quiz', () => {
    const { container, onSendMessage } = show(flow(lines));
    expect(shown(container)).toEqual(['خاک بریز']);
    expect(screen.queryByRole('button', { name: 'قبلی' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'قدم بعدی' }));
    expect(shown(container)).toEqual(['دانه بکار']);
    fireEvent.click(screen.getByRole('button', { name: 'گیر کردم' }));
    expect(onSendMessage).toHaveBeenLastCalledWith(expect.stringContaining('«دانه بکار»'));
    fireEvent.click(screen.getByRole('button', { name: 'قبلی' }));
    expect(shown(container)).toEqual(['خاک بریز']);
    fireEvent.click(screen.getByRole('button', { name: 'قدم ۳: آب بده' }));
    fireEvent.click(screen.getByRole('button', { name: 'تموم شد!' }));
    expect(screen.getByText('آفرین! هر ۳ قدم رو رفتی')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ازم سؤال بپرس' }));
    expect(onSendMessage).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'از اول' }));
    expect(shown(container)).toEqual(['خاک بریز']);
  });

  it('shows everything at once on request', () => {
    const { container } = show(flow(lines));
    fireEvent.click(screen.getByRole('button', { name: 'همه با هم' }));
    expect(shown(container)).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'یکی‌یکی نشونم بده' }));
    expect(shown(container)).toHaveLength(1);
  });

  it('can be used while it is still being written, and keeps its place', () => {
    const { container, element, rerender } = show('');
    rerender(element(flow([lines[0], 'دانه بک'], false), 'streaming'));
    expect(shown(container)).toEqual(['خاک بریز']);
    expect(container.querySelectorAll('.lesson__stop')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'تموم شد!' })).toBeNull();
    expect(container).not.toHaveTextContent('دارم کد می‌نویسم');
    rerender(element(flow([lines[0], 'دانه بکار | بذار'], false), 'streaming'));
    fireEvent.click(screen.getByRole('button', { name: 'قدم بعدی' }));
    rerender(element(flow(lines), 'completed'));
    expect(shown(container)).toEqual(['دانه بکار']);
    expect(container.querySelectorAll('.lesson__stop')).toHaveLength(3);
  });

  it('shows the suggestions written for the answer instead of the general ones', () => {
    const { onSendMessage } = show('سلام!', { followups: ['یه معما بگو'] });
    const chips = within(screen.getByRole('group', { name: 'بعدش چی؟' })).getAllByRole('button');
    expect(chips.map((chip) => chip.textContent)).toEqual(['یه معما بگو']);
    fireEvent.click(chips[0]);
    expect(onSendMessage).toHaveBeenCalledWith('یه معما بگو');
  });
});

describe('numbered lists and questions', () => {
  const show = (content: string, extra: object = {}) => {
    const onSendMessage = vi.fn();
    const view = render(<ChatMessageItem
      message={{ role: 'assistant', content, timestamp: '2026-12-14T12:00:00Z', streamStatus: 'completed' }}
      index={1} isLastAssistant isSending={false} renderBotAvatar={() => null}
      onRetryStreamMessage={vi.fn()} onFeedback={vi.fn()} onOpenStudio={vi.fn()} onOpenNoaWallet={vi.fn()}
      onSendMessage={onSendMessage} onOpenImagePreview={vi.fn()} {...extra}
    />);
    return { ...view, onSendMessage };
  };
  const play = () => screen.queryByRole('button', { name: 'قدم‌به‌قدم نشونم بده' });

  it('a list of three or more can be played as a lesson and turned back', () => {
    const { container } = show('1. **آب بریز:** تا نصفه.\n2. هم بزن\n3. بذار توی یخچال. بعد از یک ساعت آماده‌ست و می‌تونی با دوستات بخوریش.');
    fireEvent.click(play()!);
    expect([...container.querySelectorAll('.lesson__step')].map((step) => step.textContent)).toEqual([
      '۱آب بریزتا نصفه.', '۲هم بزن', '۳بذار توی یخچالبعد از یک ساعت آماده‌ست و می‌تونی با دوستات بخوریش.'
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'برگرد به فهرست' }));
    expect(play()).not.toBeNull();
  });

  it('opens as a lesson by itself when the child asked how, also with Persian numbers', () => {
    const list = 'وسایل:\n\n۱. چوب‌ها رو ببند.\n\n۲. کاغذ رو بچسبون.\n\n۳. دمش رو وصل کن.';
    const { container } = show(list, { question: 'چطور بادبادک بسازم؟' });
    expect(container.querySelectorAll('.lesson__stop')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'برگرد به فهرست' }));
    expect(container.querySelector('.lesson')).toBeNull();
    cleanup();
    expect(show(list, { question: 'وسایل بادبادک چیه؟' }).container.querySelector('.lesson')).toBeNull();
  });

  it('short lists and lists with code are left alone', () => {
    show('1. یک\n2. دو');
    expect(play()).toBeNull();
    cleanup();
    show('1. یک\n2. دو\n3. سه\n\n   ```js\n   a()\n   ```');
    expect(play()).toBeNull();
  });

  it('rests Danoa’s question in the chat and can bring the panel back', () => {
    const ask = 'باشه!\n\n```danoa-ask\nبا چی؟\n- کابل\n- بلوتوث\n```';
    const onOpen = vi.fn();
    show(ask, { askState: { isOpen: false, onOpen } });
    expect(screen.getByText('با چی؟')).toBeInTheDocument();
    expect(screen.queryByText('بلوتوث')).toBeNull();
    expect(screen.queryByRole('group', { name: 'بعدش چی؟' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'گزینه‌ها رو نشونم بده' }));
    expect(onOpen).toHaveBeenCalledOnce();
    cleanup();
    show(ask, { askState: { isOpen: true, onOpen } });
    expect(screen.queryByRole('button', { name: 'گزینه‌ها رو نشونم بده' })).toBeNull();
  });
});

it('does not rebuild a finished answer when only the callbacks change, and still calls the newest one', () => {
  const message = { role: 'assistant' as const, content: 'سلام!', timestamp: '2026-12-14T12:00:00Z', streamStatus: 'completed' as const, followups: ['یه معما بگو'] };
  let draws = 0;
  const element = (onSendMessage: () => void) => (
    <ChatMessageItem
      message={message} index={0} isLastAssistant isSending={false} renderBotAvatar={() => { draws += 1; return null; }}
      onRetryStreamMessage={vi.fn()} onFeedback={vi.fn()} onOpenStudio={vi.fn()} onOpenNoaWallet={vi.fn()}
      onSendMessage={onSendMessage} onOpenImagePreview={vi.fn()}
    />
  );
  const first = vi.fn();
  const second = vi.fn();
  const view = render(element(first));
  view.rerender(element(second));
  expect(draws).toBe(1);
  fireEvent.click(screen.getByRole('button', { name: 'یه معما بگو' }));
  expect(second).toHaveBeenCalledWith('یه معما بگو');
  expect(first).not.toHaveBeenCalled();
});

it('offers nothing under a greeting the server wrote no suggestions for', () => {
  renderMessage('سلام! ممنون، خوبم. تو چطوری؟');
  expect(screen.queryByRole('group', { name: 'بعدش چی؟' })).toBeNull();
});
