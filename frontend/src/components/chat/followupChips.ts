// Only suggestions that belong to the answer are offered: the ones the server
// wrote for it, or these for code. There are no generic "tell me more" fillers.
const CODE_SUGGESTIONS = ['خط‌به‌خط توضیح بده', 'یه تمرین بده', 'باحال‌ترش کن'];

const FENCED_BLOCK = /^[ \t]*```([^\n`]*)\n[\s\S]*?\n[ \t]*```/gm;

/** True when the answer holds a finished code block (teaching visuals do not count). */
export function hasFencedCode(content: string): boolean {
  for (const match of content.matchAll(FENCED_BLOCK)) {
    const lang = (match[1] || '').trim().toLowerCase();
    if (!lang.startsWith('danoa-') && lang !== 'math') return true;
  }
  return false;
}

/** What to offer under the last answer when the server has nothing of its own. */
export function buildFollowupChips(content: string): string[] {
  return hasFencedCode(content) ? CODE_SUGGESTIONS : [];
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
