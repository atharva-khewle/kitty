/**
 * Sanitise untrusted text (from receipts, web pages, LLM output) before it is
 * stored in a verdict or shown in the UI. Removes control and invisible /
 * bidi-override characters, collapses whitespace and caps the length.
 * Never render the result as markdown or HTML (research 08 §4).
 */
const INVISIBLE = new RegExp(
  '[\\u0000-\\u001F\\u007F-\\u009F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2069\\uFEFF]',
  'g',
);

export function safeText(input: unknown, max = 120): string {
  if (typeof input !== 'string') return '';
  const cleaned = input.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > max ? cleaned.slice(0, Math.max(0, max - 1)).trimEnd() + '…' : cleaned;
}
