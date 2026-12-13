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

  it('offers quick follow-up chips under the last answer and sends one as a message', async () => {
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
    expect(labels).toEqual(['آره!', 'نه، یه چیز دیگه', 'خط‌به‌خط توضیح بده', 'یه تمرین بده', 'باحال‌ترش کن']);
    await user.click(within(group).getByRole('button', { name: 'یه تمرین بده' }));
    expect(onSendMessage).toHaveBeenCalledWith('یه تمرین بده');
  });

  it('hides follow-up chips while streaming, for older answers and while sending', () => {
    const base = { role: 'assistant' as const, content: 'سلام!', timestamp: '2026-10-25T12:00:00Z' };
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
    const flow = screen.getByRole('figure', { name: 'روند مرحله‌به‌مرحله' });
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
  expect(screen.queryByRole('button', { name: 'بیشتر بگو' })).toBeNull();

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
    const { onSendMessage } = setup({ message: { content: 'گیاه با **فتوسنتز:** غذا می‌سازه.\n\n## **برگ**' } });
    expect(screen.getByRole('heading', { name: 'برگ' }).querySelector('[role="button"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'فتوسنتز:' }));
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
