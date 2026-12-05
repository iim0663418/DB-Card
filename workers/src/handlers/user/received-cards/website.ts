// Website field helper for received cards.
// The value is rendered as a clickable link, so only http(s) URLs may be stored.

import { validateSocialLink } from '../../../utils/social-link-validation';

const MAX_LEN = 500;

export type WebsiteResult = { ok: true; value: string | null } | { ok: false };

/**
 * Normalize an untrusted website value (request body, MCP args, model output).
 * - null / empty → null
 * - "www.acme.com" (no scheme, as printed on most cards) → "https://www.acme.com"
 * - any other scheme (javascript:, data:, mailto: …), whitespace, control chars or a
 *   value that fails validateSocialLink → { ok: false }
 */
export function normalizeWebsite(input: unknown): WebsiteResult {
  if (input === null || input === undefined) return { ok: true, value: null };
  if (typeof input !== 'string') return { ok: false };

  const value = input.trim();
  if (value === '') return { ok: true, value: null };
  if (value.length > MAX_LEN) return { ok: false };
  // Browsers drop tabs/newlines inside a scheme ("java\tscript:"), so refuse them outright.
  // eslint-disable-next-line no-control-regex -- control characters are exactly what we reject
  if (/[\s\x00-\x1f\x7f]/.test(value)) return { ok: false };

  let candidate = value;
  if (!/^https?:\/\//i.test(value)) {
    // A scheme other than http(s). "host:8080/path" is a port, not a scheme.
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(value) || value.startsWith('//')) {
      return { ok: false };
    }
    candidate = `https://${value}`;
  }

  return validateSocialLink(candidate) ? { ok: true, value: candidate } : { ok: false };
}

/** For model output: keep a safe URL, drop anything else. */
export function sanitizeWebsite(input: unknown): string | null {
  const result = normalizeWebsite(input);
  return result.ok ? result.value : null;
}
