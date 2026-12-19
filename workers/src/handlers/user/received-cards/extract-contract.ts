import { normalizeSocialLinks, type SocialLinks } from './social-links';
import { sanitizeWebsite } from './website';
import { toPlainSummary } from './summary-text';

export type CardFieldKey = 'name_prefix' | 'full_name' | 'name_suffix' | 'organization' | 'organization_en' | 'organization_alias' | 'organization_full' | 'department' | 'title' | 'phone' | 'email' | 'website' | 'address' | 'social_links' | 'note';

export interface ProviderExtractResult {
  fields: Partial<Record<CardFieldKey, unknown>>;
  sources: Array<{ uri: string; title: string }>;
  meta: { provider: 'gemini' | 'clairic'; latencyMs: number; passes?: number; spanMeta?: Record<string, { hasSpan: boolean; confidence?: number }> };
}

export interface UnifiedExtractResult {
  name_prefix: string | null;
  full_name: string;
  name_suffix: string | null;
  organization: string;
  organization_en: string | null;
  department: string | null;
  title: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  social_links: SocialLinks;
  organization_alias: string[];
  organization_full: string | null;
  company_summary: string | null;
  personal_summary: string | null;
  personal_summary_status?: 'enriched' | 'card_only' | 'insufficient' | 'ambiguous';
  sources: Array<{ uri: string; title: string }>;
}

const STATUS = ['enriched', 'card_only', 'insufficient', 'ambiguous'] as const;
const text = (v: unknown): string | null => typeof v === 'string' ? v : null;

export function normalizeUnifiedResult(raw: Record<string, unknown>): Omit<UnifiedExtractResult, 'sources'> {
  const status = STATUS.find(s => s === raw.personal_summary_status);
  return {
    name_prefix: text(raw.name_prefix),
    full_name: typeof raw.full_name === 'string' ? raw.full_name : '',
    name_suffix: text(raw.name_suffix),
    organization: typeof raw.organization === 'string' ? raw.organization : '',
    organization_en: text(raw.organization_en),
    department: text(raw.department),
    title: text(raw.title),
    phone: text(raw.phone),
    email: text(raw.email),
    website: sanitizeWebsite(raw.website),
    address: text(raw.address),
    social_links: raw.social_links && typeof raw.social_links === 'object' && !Array.isArray(raw.social_links)
      ? normalizeSocialLinks(raw.social_links) : {},
    organization_alias: Array.isArray(raw.organization_alias)
      ? raw.organization_alias.filter((v): v is string => typeof v === 'string') : [],
    organization_full: text(raw.organization_full),
    company_summary: toPlainSummary(text(raw.company_summary), 200),
    personal_summary: toPlainSummary(text(raw.personal_summary), 80),
    ...(status ? { personal_summary_status: status } : {}),
  };
}

export function isValidSource(s: { uri: string; title: string }): boolean {
  try { return ['http:', 'https:'].includes(new URL(s.uri).protocol); } catch { return false; }
}

export function toUnifiedExtractResult(
  extract: ProviderExtractResult,
  summary: { company_summary: string | null; personal_summary: string | null; personal_summary_status?: 'enriched' | 'card_only' | 'insufficient' | 'ambiguous'; organization_en?: string | null; organization_alias?: string[] | null; organization_full?: string | null },
): UnifiedExtractResult {
  const fields = extract.fields;
  const normalized = normalizeUnifiedResult({ ...fields, ...summary });
  return { ...normalized, sources: Array.isArray(extract.sources) ? extract.sources.filter(isValidSource) : [] };
}
