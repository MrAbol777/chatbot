import { describe, expect, it } from 'vitest';
import { answersAsMessage, askAsText, findAsk } from './danoaAsk';

const block = (body: string) => `باشه!\n\n\`\`\`danoa-ask\n${body}\n\`\`\``;

describe('danoa-ask', () => {
  it('reads questions, options and hints, and drops an "other" the model added', () => {
    expect(findAsk(block('با چی وصلش کنیم؟\n- **کابل USB** | ساده و سریع\n- بلوتوث\n- یه چیز دیگه'))).toEqual([
      { text: 'با چی وصلش کنیم؟', options: [{ label: 'کابل USB', hint: 'ساده و سریع' }, { label: 'بلوتوث', hint: '' }] }
    ]);
  });

  it('keeps at most three questions with four options each', () => {
    const many = Array.from({ length: 5 }, (_, q) => `سؤال ${q}؟\n${Array.from({ length: 6 }, (_, o) => `- گزینه ${q}${o}`).join('\n')}`).join('\n\n');
    const questions = findAsk(block(many));
    expect(questions).toHaveLength(3);
    expect(questions?.every((question) => question.options.length === 4)).toBe(true);
  });

  it('accepts numbered options, and refuses a block with nothing to choose from', () => {
    expect(findAsk(block('کدوم؟\n1. سیب\n2. موز'))?.[0].options.map((option) => option.label)).toEqual(['سیب', 'موز']);
    expect(findAsk(block('کدوم؟\n- سیب'))).toBeNull();
    expect(findAsk('سلام')).toBeNull();
    expect(findAsk(undefined)).toBeNull();
  });

  it('turns into plain words for copying and reading, and into one message when answered', () => {
    expect(askAsText(block('کدوم؟\n- سیب\n- موز'))).toBe('باشه!\n\nکدوم؟ (سیب، موز)');
    const one = findAsk(block('کدوم؟\n- سیب\n- موز'))!;
    expect(answersAsMessage(one, ['موز'])).toBe('موز');
    const two = findAsk(block('کدوم؟\n- سیب\n- موز\n\nچند تا؟\n- یکی\n- دو تا'))!;
    expect(answersAsMessage(two, ['موز', 'یکی'])).toBe('کدوم؟ موز\nچند تا؟ یکی');
  });
});
