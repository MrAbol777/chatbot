/**
 * Danoa's own question to the child, written by the model as the last block of
 * an answer:
 *
 *   ```danoa-ask
 *   با چی می‌خوای وصلش کنی؟
 *   - کابل USB | ساده و سریع
 *   - بلوتوث | بدون سیم
 *   ```
 *
 * A blank line or a new non-option line starts the next question.
 */
export interface AskOption { label: string; hint: string }
export interface AskQuestion { text: string; options: AskOption[] }

export const MAX_QUESTIONS = 3;
export const MAX_OPTIONS = 4;
const MAX_LABEL = 80;

const BLOCK = /(^|\n)```danoa-ask[ \t]*\r?\n([\s\S]*?)(?:\r?\n```[ \t]*(?=\r?\n|$)|$)/;
const DASH = /^\s*[-*•–]\s+/;
const NUMBER = /^\s*[0-9۰-۹]+\s*[.)-]\s*/;
// The panel always ends with its own "something else".
const OWN_OPTION = /^(?:(?:یه|یک|هر)\s*)?(?:چیز|مورد|گزینه(?:‌ی|ی)?|راه)\s*(?:دیگه|دیگر)(?:‌ای|ای)?(?=\s|$)|^سایر(?:\s|$)|^هیچ\s*‌?کدوم|^هیچ\s*‌?کدام|^other\b/iu;

const clean = (text: string) => text.replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();

export function readAskQuestions(block: string): AskQuestion[] {
  const lines = block.split(/\r?\n/).filter((line) => line.trim());
  // Some models number the options instead of dashing them.
  const marker = lines.some((line) => DASH.test(line)) ? DASH : NUMBER;
  const questions: AskQuestion[] = [];
  for (const line of lines) {
    const last = questions[questions.length - 1];
    if (last && marker.test(line)) {
      const [label, ...hint] = line.replace(marker, '').split('|');
      const option = { label: clean(label).slice(0, MAX_LABEL), hint: clean(hint.join(' ')).slice(0, 120) };
      if (option.label && !OWN_OPTION.test(option.label) && !last.options.some((item) => item.label === option.label)) last.options.push(option);
    } else if (!marker.test(line)) {
      const text = clean(line.replace(NUMBER, ''));
      if (text) questions.push({ text, options: [] });
    }
  }
  return questions
    .filter((question) => question.options.length >= 2)
    .slice(0, MAX_QUESTIONS)
    .map((question) => ({ ...question, options: question.options.slice(0, MAX_OPTIONS) }));
}

/** The questions an answer ends with, or null when it asks nothing usable. */
export function findAsk(content: string | undefined): AskQuestion[] | null {
  const match = BLOCK.exec(content || '');
  if (!match) return null;
  const questions = readAskQuestions(match[2]);
  return questions.length ? questions : null;
}

/** Plain words for places that cannot show a panel (copy, reading aloud, previews). */
export const askAsText = (content: string): string => content.replace(BLOCK, (_match, start: string, block: string) => {
  const questions = readAskQuestions(block);
  return questions.length
    ? `${start}${questions.map((question) => `${question.text} (${question.options.map((option) => option.label).join('، ')})`).join('\n')}`
    : `${start}${block.trim()}`;
});

/** What is sent for the child: the bare choice, or each question with its choice. */
export const answersAsMessage = (questions: AskQuestion[], answers: string[]): string =>
  questions.length === 1
    ? answers[0]
    : questions.map((question, index) => `${question.text} ${answers[index]}`).join('\n');
