import { describe, it, expect } from 'vitest';
import { normalizeUnifiedResult } from '../src/handlers/user/received-cards/unified-extract';

// Mirrors the client check in public/js/modules/received-cards.js validateExtractResult().
const clientAccepts = (d: Record<string, any>) => {
  const optStr = (v: unknown) => v == null || typeof v === 'string';
  const optArr = (v: unknown) => v == null || Array.isArray(v);
  return typeof d.full_name === 'string' && typeof d.organization === 'string' &&
    ['organization_en', 'organization_full', 'department', 'title', 'phone', 'email', 'website', 'address', 'company_summary', 'personal_summary'].every(k => optStr(d[k])) &&
    optArr(d.organization_alias);
};

describe('normalizeUnifiedResult', () => {
  it('fills every key when the model returns only the required fields', () => {
    const r = normalizeUnifiedResult({ full_name: '王小明', organization: 'Acme', personal_summary_status: 'card_only' });
    expect(r.phone).toBeNull();
    expect(r.organization_en).toBeNull();
    expect(r.personal_summary).toBeNull();
    expect(r.organization_alias).toEqual([]);
    expect(r.personal_summary_status).toBe('card_only');
    expect(clientAccepts(r)).toBe(true);
  });

  it('turns organization_alias null / non-array into []', () => {
    expect(normalizeUnifiedResult({ full_name: 'a', organization: 'b', organization_alias: null }).organization_alias).toEqual([]);
    expect(normalizeUnifiedResult({ full_name: 'a', organization: 'b', organization_alias: 'x' }).organization_alias).toEqual([]);
  });

  it('keeps only string aliases', () => {
    expect(normalizeUnifiedResult({ full_name: 'a', organization: 'b', organization_alias: ['A', 1, null, 'B'] }).organization_alias).toEqual(['A', 'B']);
  });

  it('coerces wrongly typed fields to null and a missing required string to empty', () => {
    const r = normalizeUnifiedResult({ phone: 123, email: ['x'], title: { a: 1 } });
    expect(r.phone).toBeNull();
    expect(r.email).toBeNull();
    expect(r.title).toBeNull();
    expect(r.full_name).toBe('');
    expect(r.organization).toBe('');
    expect(clientAccepts(r)).toBe(true);
  });

  it('drops unknown keys and invalid status', () => {
    const r = normalizeUnifiedResult({ full_name: 'a', organization: 'b', evil: 'x', personal_summary_status: 'bogus' }) as Record<string, unknown>;
    expect('evil' in r).toBe(false);
    expect('personal_summary_status' in r).toBe(false);
  });

  it('preserves real values', () => {
    const r = normalizeUnifiedResult({ full_name: '王小明', organization: 'Acme', phone: '02-1234', organization_alias: ['ACME'], personal_summary: '摘要' });
    expect(r.phone).toBe('02-1234');
    expect(r.organization_alias).toEqual(['ACME']);
    expect(r.personal_summary).toBe('摘要');
  });
});
