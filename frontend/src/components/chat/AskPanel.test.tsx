import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANY_ANSWER, AskPanel } from './AskPanel';

const one = [{ text: 'با چی؟', options: [{ label: 'کابل', hint: 'سریع' }, { label: 'بلوتوث', hint: '' }] }];
const two = [...one, { text: 'ویندوز یا مک؟', options: [{ label: 'ویندوز', hint: '' }, { label: 'مک', hint: '' }] }];

describe('AskPanel', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const settle = () => act(() => { vi.advanceTimersByTime(500); });
  const setup = (questions = one) => {
    const onAnswer = vi.fn();
    const onClose = vi.fn();
    render(<AskPanel questions={questions} onAnswer={onAnswer} onClose={onClose} />);
    return { onAnswer, onClose };
  };

  it('one tap answers, once, even when tapped twice', () => {
    const { onAnswer } = setup();
    fireEvent.click(screen.getByRole('button', { name: /بلوتوث/ }));
    fireEvent.click(screen.getByRole('button', { name: /کابل/ }));
    settle();
    expect(onAnswer).toHaveBeenCalledOnce();
    expect(onAnswer).toHaveBeenCalledWith('بلوتوث');
  });

  it('walks through several questions, can go back, and sends them together', () => {
    const { onAnswer } = setup(two);
    fireEvent.click(screen.getByRole('button', { name: /کابل/ }));
    settle();
    expect(screen.getByRole('heading', { name: 'ویندوز یا مک؟' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'سؤال قبلی' }));
    expect(screen.getByRole('button', { name: /کابل/ })).toHaveClass('was-chosen');
    fireEvent.click(screen.getByRole('button', { name: /بلوتوث/ }));
    settle();
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /مک/ }));
    settle();
    expect(onAnswer).toHaveBeenCalledWith('با چی؟ بلوتوث\nویندوز یا مک؟ مک');
  });

  it('takes the child’s own words; digits typed there are not shortcuts', () => {
    const { onAnswer } = setup();
    const input = screen.getByRole('textbox', { name: /خودت بنویس/ });
    fireEvent.keyDown(input, { key: '1' });
    settle();
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.submit(input.closest('form')!);
    fireEvent.change(input, { target: { value: '  وای‌فای ' } });
    fireEvent.click(screen.getByRole('button', { name: 'همین رو بفرست' }));
    settle();
    expect(onAnswer).toHaveBeenCalledWith('وای‌فای');
  });

  it('answers with a number key, in either script, and closes with Escape', () => {
    const { onAnswer, onClose } = setup();
    const panel = screen.getByRole('group', { name: 'با چی؟' });
    expect(panel).toHaveFocus();
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.keyDown(panel, { key: '۵' });
    fireEvent.keyDown(panel, { key: '۲' });
    settle();
    expect(onAnswer).toHaveBeenCalledWith('بلوتوث');
  });

  it('lets Danoa choose', () => {
    const { onAnswer } = setup();
    fireEvent.click(screen.getByRole('button', { name: ANY_ANSWER }));
    settle();
    expect(onAnswer).toHaveBeenCalledWith(ANY_ANSWER);
  });
});
