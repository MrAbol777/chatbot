import { render, screen, waitFor, within } from '@testing-library/react';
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
    expect(container.querySelector('.chatgpt-codeblock__lang')).toHaveTextContent('javascript');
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
