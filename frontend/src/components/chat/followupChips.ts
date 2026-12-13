import type { IconName } from '../Icon';

export interface FollowupChip {
  label: string;
  icon: IconName;
}

const QUESTION_CHIPS: FollowupChip[] = [
  { label: 'آره!', icon: 'check' },
  { label: 'نه، یه چیز دیگه', icon: 'retry' }
];

const CODE_CHIPS: FollowupChip[] = [
  { label: 'خط‌به‌خط توضیح بده', icon: 'code' },
  { label: 'یه تمرین بده', icon: 'edit' },
  { label: 'باحال‌ترش کن', icon: 'rocket' }
];

const BASE_CHIPS: FollowupChip[] = [
  // "Say it simpler" is the «نفهمیدم» button right above the chips.
  { label: 'یه مثال بزن', icon: 'lightbulb' },
  { label: 'بیشتر بگو', icon: 'plus' }
];

export const MAX_FOLLOWUP_CHIPS = 5;

const FENCED_BLOCK = /^[ \t]*```([^\n`]*)\n[\s\S]*?\n[ \t]*```/gm;

/** True when the answer holds a finished code block (teaching visuals do not count). */
export function hasFencedCode(content: string): boolean {
  for (const match of content.matchAll(FENCED_BLOCK)) {
    const lang = (match[1] || '').trim().toLowerCase();
    if (!lang.startsWith('danoa-') && lang !== 'math') return true;
  }
  return false;
}

/** True when the last written line of the answer is a question for the child. */
export function endsWithQuestion(content: string): boolean {
  const lines = content.split('\n').map((line) => line.trim()).filter(Boolean);
  const last = lines[lines.length - 1];
  if (!last || last.startsWith('```')) return false;
  return /[؟?][\s*_)"'»”]*$/.test(last);
}

/** Quick "what next?" replies for the last answer: question replies first, then code ones. */
export function buildFollowupChips(content: string): FollowupChip[] {
  const chips = [
    ...(endsWithQuestion(content) ? QUESTION_CHIPS : []),
    ...(hasFencedCode(content) ? CODE_CHIPS : []),
    ...BASE_CHIPS
  ];
  return chips.slice(0, MAX_FOLLOWUP_CHIPS);
}

/** Friendly Persian name for a code block's language; the raw name stays in the title. */
export function codeLanguageLabel(lang: string): string {
  const key = lang.trim().toLowerCase();
  if (!key) return 'کد';
  if (key === 'python' || key === 'py') return 'کد پایتون';
  if (key === 'javascript' || key === 'js') return 'کد جاوااسکریپت';
  if (key === 'html') return 'کد HTML';
  if (key === 'css') return 'کد CSS';
  return `کد ${lang.trim()}`;
}

export function buildExplainLineMessage(line: string): string {
  return `این خط کد چی کار می‌کنه؟ ساده توضیح بده:\n\`\`\`\n${line}\n\`\`\``;
}
