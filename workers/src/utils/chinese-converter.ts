/**
 * Simplified -> Traditional Chinese normalisation for search keys.
 *
 * Char-level and deterministic: a static table generated from OpenCC's STCharacters
 * (see st-characters.ts / scripts/gen-st-characters.py). No D1, no AI, no learning.
 *
 * Intended for matching only (organization_normalized, search queries): the same function
 * is applied to stored values and to queries, so both sides stay consistent. A short curated
 * list of everyday Taiwan traditional chars (台, 后, 里, 干 ...) is deliberately left unchanged;
 * see KEEP in scripts/gen-st-characters.py.
 */

import { SIMPLIFIED, TRADITIONAL } from './st-characters';

let MAP: Map<string, string> | null = null;

function getMap(): Map<string, string> {
  if (!MAP) {
    const s = Array.from(SIMPLIFIED);
    const t = Array.from(TRADITIONAL);
    MAP = new Map(s.map((ch, i) => [ch, t[i]]));
  }
  return MAP;
}

/** Synchronous conversion. Returns null for null/undefined input. */
export function normalizeToTraditionalSync(text: string | null | undefined): string | null {
  if (!text) return text ?? null;
  const map = getMap();
  let out = '';
  for (const ch of text) out += map.get(ch) ?? ch;
  return out;
}

/**
 * Async wrapper kept for existing callers. The second argument is ignored (it used to be
 * the Worker env, needed for the D1-backed cache and AI learning).
 */
export async function normalizeToTraditional(
  text: string | null | undefined,
  _env?: unknown
): Promise<string | null> {
  return normalizeToTraditionalSync(text);
}
