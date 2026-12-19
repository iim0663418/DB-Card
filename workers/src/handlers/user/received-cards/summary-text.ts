/**
 * Convert a summary to compact plain text suitable for clients that do not
 * render Markdown.
 */
export function toPlainSummary(text: string | null, maxLen: number): string | null {
  if (text === null || !text.trim()) return null;

  let plain = text
    .replace(/^\s*---+\s*$/gm, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/`{1,3}/g, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/[*_#]/g, '')
    .replace(/[ \t\r\n]+/g, ' ')
    .trim();

  if (!plain) return null;
  if (plain.length > maxLen) plain = `${plain.slice(0, Math.max(0, maxLen - 1))}…`;
  return plain;
}
