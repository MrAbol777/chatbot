import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatWelcome } from './ChatWelcome';
import { CHAT_WELCOME_STORAGE_KEY } from '../../utils/chatWelcome';

describe('chat welcome', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 28, 18));
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders one personalized heading with an isolated name and a decorative mark', () => {
    const { container } = render(<ChatWelcome name="Abolfazl Dostgol" />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('عصرت بخیر، Abolfazl');
    expect(container.querySelector('bdi')).toHaveAttribute('dir', 'auto');
    expect(container.querySelector('img')).toHaveAttribute('alt', '');
    expect(container.querySelector('p')).toBeNull();
    expect(sessionStorage.getItem(CHAT_WELCOME_STORAGE_KEY)).toBe('greeting-evening');
  });

  it('keeps the phrase across ordinary rerenders and chooses another for a new conversation', () => {
    const { rerender } = render(<ChatWelcome key={0} name="Abolfazl" />);
    const heading = screen.getByRole('heading', { level: 2 });
    vi.setSystemTime(new Date(2026, 9, 28, 23));
    rerender(<ChatWelcome key={0} name="Abolfazl" />);
    expect(heading).toHaveTextContent('عصرت بخیر، Abolfazl');
    vi.setSystemTime(new Date(2026, 9, 28, 18));
    rerender(<ChatWelcome key={1} name="Abolfazl" />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('امروز چی توی ذهنته، Abolfazl؟');
  });

  it('omits the separator and name when the profile has no usable name', () => {
    sessionStorage.setItem(CHAT_WELCOME_STORAGE_KEY, 'greeting-evening');
    const { container } = render(<ChatWelcome name="  " />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/^امروز چی توی ذهنته؟$/);
    expect(container.querySelector('bdi')).toBeNull();
  });

  it('still renders when browser storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Blocked'); });
    expect(() => render(<ChatWelcome name="ابوالفضل" />)).not.toThrow();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('عصرت بخیر، ابوالفضل');
  });

  it('offers one-tap first questions that send their prompt', () => {
    const onPickIdea = vi.fn();
    render(<ChatWelcome name="Ali" ideas={[{ label: 'یه داستان بساز', prompt: 'یه داستان کوتاه برام بساز', icon: 'book' }]} onPickIdea={onPickIdea} />);

    screen.getByRole('button', { name: 'یه داستان بساز' }).click();
    expect(onPickIdea).toHaveBeenCalledWith('یه داستان کوتاه برام بساز');
  });
});
