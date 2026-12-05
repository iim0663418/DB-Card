// Social links helper for received cards.
// Stored in received_cards.social_links as a JSON object keyed by platform.

import { validateSocialLink } from '../../../utils/social-link-validation';

export const SOCIAL_PLATFORMS = [
  'linkedin', 'line', 'facebook', 'instagram', 'twitter', 'youtube', 'github', 'signal',
] as const;
export type SocialPlatform = typeof SOCIAL_PLATFORMS[number];
export type SocialLinks = Partial<Record<SocialPlatform, string>>;

// LINE ID / Signal handles are not URLs; every other platform must pass validateSocialLink.
const NON_URL_PLATFORMS: ReadonlySet<string> = new Set(['line', 'signal']);
const MAX_LEN = 500;

/**
 * Normalize untrusted input (model output, request body, or stored JSON string) into a clean
 * SocialLinks object: known platforms only, trimmed, length-capped, URL-validated. Invalid
 * entries are dropped, never thrown on.
 */
export function normalizeSocialLinks(input: unknown): SocialLinks {
  let obj: unknown = input;
  if (typeof input === 'string') {
    try { obj = JSON.parse(input); } catch { return {}; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};

  const out: SocialLinks = {};
  for (const platform of SOCIAL_PLATFORMS) {
    const raw = (obj as Record<string, unknown>)[platform];
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (!value || value.length > MAX_LEN) continue;
    if (NON_URL_PLATFORMS.has(platform)) {
      if (/[\s<>"']/.test(value) || /^(javascript|data|vbscript):/i.test(value)) continue;
    } else if (!validateSocialLink(value)) {
      continue;
    }
    out[platform] = value;
  }
  return out;
}

/** Serialize for the DB column: JSON string, or null when empty. */
export function serializeSocialLinks(input: unknown): string | null {
  const links = normalizeSocialLinks(input);
  return Object.keys(links).length > 0 ? JSON.stringify(links) : null;
}
