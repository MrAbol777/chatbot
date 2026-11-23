import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatMessageItem } from './ChatMessageItem';

function renderMarkdown(content: string) {
  return render(
    <ChatMessageItem
      message={{ role: 'assistant', content, timestamp: '2026-10-24T10:00:00Z', streamStatus: 'completed' }}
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
}

describe('ChatMessageItem markdown code', () => {
  it('keeps inline code within its paragraph and renders one standalone fenced block', () => {
    const { container } = renderMarkdown('از `console.log` استفاده کن.\n\n```javascript\nconsole.log("hello");\n```');

    const inlineCode = screen.getByText('console.log', { selector: 'code' });
    expect(inlineCode.closest('p')).toHaveTextContent('از console.log استفاده کن.');
    expect(inlineCode.closest('.chatgpt-codeblock')).toBeNull();
    expect(container.querySelectorAll('.chatgpt-codeblock')).toHaveLength(1);
    expect(container.querySelector('pre pre')).toBeNull();
    expect(container.querySelector('pre code')).toHaveTextContent('console.log("hello");');
    expect(screen.getByRole('button', { name: 'کپی کد' })).toBeInTheDocument();
  });

  it('renders fenced code without a language as a block, retaining line breaks', () => {
    const { container } = renderMarkdown('```\nfirst line\nsecond line\n```');

    expect(container.querySelectorAll('pre')).toHaveLength(1);
    expect(container.querySelector('pre code')?.textContent).toBe('first line\nsecond line\n');
    expect(screen.getByText('code', { selector: '.chatgpt-codeblock__lang' })).toBeInTheDocument();
  });
});
