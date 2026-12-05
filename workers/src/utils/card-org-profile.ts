/**
 * Organization profile fields for user self-service cards.
 *
 * A card stores `org_profile` ('moda' | 'general') next to `organization` and `tax_id`.
 *   - moda    : the organization is implied (數位發展部), so none is stored, and an
 *               agency card has no business tax ID.
 *   - general : the organization is free bilingual text supplied by the user, with an
 *               optional business tax ID (統一編號).
 * Cards written before profiles existed have no `org_profile`; the readers
 * (public/js/utils/org-profiles.js) treat them as moda, so their format is unchanged.
 *
 * Keep ORG_PROFILE_IDS in step with ORG_PROFILES in public/js/utils/org-profiles.js.
 */

import type { BilingualString } from '../types';
import { normalizeTaxId } from './card-contact-fields';

export const ORG_PROFILE_IDS = ['moda', 'general'] as const;
export type OrgProfileId = typeof ORG_PROFILE_IDS[number];

/** Requests created by clients older than profiles default to the legacy format. */
export const LEGACY_ORG_PROFILE: OrgProfileId = 'moda';

const MAX_ORG_LENGTH = 200;
const UNSAFE_TEXT = /<script|<iframe|javascript:/i;
// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

export interface OrgFieldsInput {
  org_profile?: unknown;
  organization_zh?: unknown;
  organization_en?: unknown;
  tax_id?: unknown;
}

export interface OrgFields {
  org_profile?: OrgProfileId;
  organization?: BilingualString;
  tax_id?: string;
}

export function isOrgProfileId(value: unknown): value is OrgProfileId {
  return typeof value === 'string' && (ORG_PROFILE_IDS as readonly string[]).includes(value);
}

/**
 * Returns an error message, or null when the organization fields are acceptable.
 * The tax ID itself is checked by validateContactFields.
 */
export function validateOrgFields(body: OrgFieldsInput): string | null {
  if (body.org_profile !== undefined && !isOrgProfileId(body.org_profile)) {
    return `org_profile must be one of: ${ORG_PROFILE_IDS.join(', ')}`;
  }
  for (const field of ['organization_zh', 'organization_en'] as const) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') return `${field} must be a string`;
    if (value.length > MAX_ORG_LENGTH) return `${field} must be at most ${MAX_ORG_LENGTH} characters`;
    if (UNSAFE_TEXT.test(value)) return `${field} 包含不安全內容`;
    if (CONTROL_CHARS.test(value)) return `${field} 不可包含換行或控制字元`;
  }
  return null;
}

function toBilingual(zh: unknown, en: unknown): BilingualString {
  const z = typeof zh === 'string' ? zh.trim() : '';
  const e = typeof en === 'string' ? en.trim() : '';
  if (z && e) return { zh: z, en: e };
  return z || e;
}

function splitBilingual(value: unknown): { zh: string; en: string } {
  if (typeof value === 'string') return { zh: value, en: '' };
  if (value && typeof value === 'object') {
    const v = value as { zh?: unknown; en?: unknown };
    return {
      zh: typeof v.zh === 'string' ? v.zh : '',
      en: typeof v.en === 'string' ? v.en : '',
    };
  }
  return { zh: '', en: '' };
}

/**
 * Organization fields for a new card. Call validateOrgFields first.
 */
export function buildOrgFieldsForCreate(body: OrgFieldsInput): OrgFields {
  const profile = isOrgProfileId(body.org_profile) ? body.org_profile : LEGACY_ORG_PROFILE;
  if (profile !== 'general') return { org_profile: profile };
  const taxId = typeof body.tax_id === 'string' ? normalizeTaxId(body.tax_id) : '';
  return {
    org_profile: profile,
    organization: toBilingual(body.organization_zh, body.organization_en),
    ...(taxId ? { tax_id: taxId } : {}),
  };
}

/**
 * Organization fields after an update. Fields absent from the request keep their
 * stored value, so a client that predates profiles leaves them untouched.
 * Call validateOrgFields first.
 */
export function buildOrgFieldsForUpdate(body: OrgFieldsInput, existing: OrgFields): OrgFields {
  const profile = isOrgProfileId(body.org_profile) ? body.org_profile : existing.org_profile;
  if (profile && profile !== 'general') return { org_profile: profile };

  const taxId = typeof body.tax_id === 'string' ? normalizeTaxId(body.tax_id) : existing.tax_id;
  const touched = body.organization_zh !== undefined || body.organization_en !== undefined;
  let organization = existing.organization;
  if (touched) {
    const current = splitBilingual(existing.organization);
    organization = toBilingual(
      body.organization_zh !== undefined ? body.organization_zh : current.zh,
      body.organization_en !== undefined ? body.organization_en : current.en,
    );
  }
  return {
    org_profile: profile,
    organization,
    ...(taxId ? { tax_id: taxId } : {}),
  };
}

/** Flattened organization fields for the edit form. */
export function flattenOrgFields(cardData: OrgFields): {
  org_profile: OrgProfileId | null;
  organization_zh: string;
  organization_en: string;
  tax_id: string;
} {
  const { zh, en } = splitBilingual(cardData.organization);
  return {
    org_profile: isOrgProfileId(cardData.org_profile) ? cardData.org_profile : null,
    organization_zh: zh,
    organization_en: en,
    tax_id: typeof cardData.tax_id === 'string' ? cardData.tax_id : '',
  };
}
