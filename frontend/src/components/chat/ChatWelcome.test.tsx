import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChatWelcome } from './ChatWelcome';

describe('chat welcome', () => {
  it('welcomes a first-time user with a clear starting point', () => {
    render(<ChatWelcome name="Abolfazl Dostgol" isFirstVisit />);
    expect(screen.getByText('به دانوآ خوش اومدی')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('از یک جرقه شروع کن.');
    expect(screen.getByText('سؤال، ایده یا فایل؛ هر چی داری همین‌جا شروع کن.')).toBeInTheDocument();
  });

  it('greets a returning user with a directionally isolated first name', () => {
    const { container } = render(<ChatWelcome name="Abolfazl Dostgol" isFirstVisit={false} />);
    expect(container.querySelector('.chat-welcome__eyebrow')).toHaveTextContent('سلام، Abolfazl');
    expect(container.querySelector('bdi')).toHaveAttribute('dir', 'auto');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('بیا به فکرت شکل بدیم.');
  });

  it('does not leave a dangling separator when no name is available', () => {
    const { container } = render(<ChatWelcome name="  " isFirstVisit={false} />);
    expect(screen.getByText('سلام')).toBeInTheDocument();
    expect(container.querySelector('bdi')).toBeNull();
  });
});
