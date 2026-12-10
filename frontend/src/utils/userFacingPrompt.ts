/** The child's own words from a stored prompt (hides the internal prompt wrapper). */
export const getUserFacingPrompt = (prompt: string) => {
  const text = String(prompt || '').trim();
  if (!text) return '';
  const extracted = text.match(/Original user request:\s*([\s\S]*?)(?=\s*(?:Main subject request:|Negative prompt:)|$)/i)?.[1]?.trim();
  if (extracted) return extracted;
  if (/^Create one clear, high-quality image that exactly matches this user request\.?/i.test(text)) {
    return 'تصویر ساخته‌شده با درخواست شما';
  }
  return text;
};
