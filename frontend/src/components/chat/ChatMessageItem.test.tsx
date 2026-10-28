import { render, screen, within } from '@testing-library/react';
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

  it('keeps table semantics inside a keyboard-accessible scrolling region', () => {
    renderMessage('| روز | نتیجه |\n| --- | --- |\n| شنبه | شروع |');

    const region = screen.getByRole('region', { name: 'جدول پاسخ' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(within(region).getByRole('table')).toBeInTheDocument();
    expect(within(region).getAllByRole('columnheader')).toHaveLength(2);
  });
});
