import { describe, it, expect } from 'vitest';
import { isSameEmailAndName, calculateStringSimilarity } from '../src/cron/deduplicate-cards';

describe('isSameEmailAndName', () => {
  const a = { full_name: '王小明', email: 'ming@acme.com', phone: '02-1111-1111' };

  it('matches identical email and name even if phone/title/org differ', () => {
    expect(isSameEmailAndName(a, { ...a, phone: '02-1111-1111#123', organization: 'Other' })).toBe(true);
  });

  it('is case/whitespace insensitive', () => {
    expect(isSameEmailAndName(
      { full_name: 'John  Smith', email: ' John@ACME.com ' },
      { full_name: 'john smith', email: 'john@acme.com' }
    )).toBe(true);
  });

  it('requires both email and name to match', () => {
    expect(isSameEmailAndName(a, { ...a, full_name: '王大明' })).toBe(false);
    expect(isSameEmailAndName(a, { ...a, email: 'other@acme.com' })).toBe(false);
  });

  it('never matches when email or name is missing (null === null must not count)', () => {
    expect(isSameEmailAndName({ full_name: '王小明', email: null }, { full_name: '王小明', email: null })).toBe(false);
    expect(isSameEmailAndName({ full_name: '', email: 'a@b.c' }, { full_name: '', email: 'a@b.c' })).toBe(false);
    expect(isSameEmailAndName({ full_name: '王小明', email: '' }, { full_name: '王小明', email: '' })).toBe(false);
    expect(isSameEmailAndName(undefined, a)).toBe(false);
  });
});

describe('calculateStringSimilarity (empty values must not score)', () => {
  const base = { full_name: '王小明', organization: 'Acme', email: 'a@acme.com', phone: '02-1' };

  it('scores 100 for identical cards', () => {
    expect(calculateStringSimilarity(base, { ...base }).score).toBeCloseTo(100);
  });

  it('does not award email/phone points when both are null or empty', () => {
    const x = { full_name: '甲', organization: '乙', email: null, phone: null };
    const y = { full_name: '丙', organization: '丁', email: null, phone: null };
    expect(calculateStringSimilarity(x, y).score).toBe(0);
    expect(calculateStringSimilarity({ ...x, email: '', phone: '' }, { ...y, email: '', phone: '' }).score).toBe(0);
  });

  it('does not treat an empty organization as contained in any organization', () => {
    const r = calculateStringSimilarity({ ...base, organization: 'Acme' }, { ...base, organization: '' });
    // email 40 + name 30 + phone 20 + org 0
    expect(r.score).toBeCloseTo(90);
  });

  it('does not throw on null organization or name', () => {
    expect(() => calculateStringSimilarity({ ...base, organization: null }, { ...base, full_name: null })).not.toThrow();
  });

  it('keeps partial-match scoring for non-empty values', () => {
    const r = calculateStringSimilarity({ ...base, organization: 'Acme' }, { ...base, organization: 'Acme Taiwan' });
    expect(r.score).toBeCloseTo(40 + 30 + 20 + 7);
  });
});
