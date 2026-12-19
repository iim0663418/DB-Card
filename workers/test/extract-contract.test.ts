import { describe, expect, it } from 'vitest';
import { normalizeUnifiedResult, toUnifiedExtractResult } from '../src/handlers/user/received-cards/extract-contract';

describe('extract contract', () => {
  it('normalizes Clairic raw shape and preserves unified response keys', () => {
    const raw = {
      answers: [
        { field: 'full_name', value: { text: 'Ada Example' }, span: { start: 0, end: 11 } },
        { field: 'organization', value: 'Example Inc' },
        { field: 'organization_alias', value: 'not-an-array' },
        { field: 'social_links', value: [] },
      ],
      usage: { passes: 2 },
      full_name: 7, organization: null, note: 'drop', ocr_raw_text: 'drop',
    };
    const result = normalizeUnifiedResult(raw);
    expect(result.full_name).toBe('');
    expect(result.organization).toBe('');
    expect(result.organization_alias).toEqual([]);
    expect(result.social_links).toEqual({});
    expect(Object.keys(result).sort()).toEqual([
      'name_prefix', 'full_name', 'name_suffix', 'organization', 'organization_en', 'department', 'title',
      'phone', 'email', 'website', 'address', 'social_links', 'organization_alias', 'organization_full',
      'company_summary', 'personal_summary',
    ].sort());
    expect(result).not.toHaveProperty('note');
    expect(result).not.toHaveProperty('ocr_raw_text');
    const combined = toUnifiedExtractResult({
      fields: { full_name: 'Ada', organization: 'Example', note: 'hidden' },
      sources: [{ uri: 'https://example.com', title: 'ok' }, { uri: 'javascript:alert(1)', title: 'bad' }],
      meta: { provider: 'clairic', latencyMs: 1, passes: 2 },
    }, { company_summary: null, personal_summary: null });
    expect(combined.sources).toHaveLength(1);
  });
});
