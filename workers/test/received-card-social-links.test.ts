import { describe, it, expect } from 'vitest';
import { normalizeSocialLinks, serializeSocialLinks } from '../src/handlers/user/received-cards/social-links';
import { normalizeUnifiedResult } from '../src/handlers/user/received-cards/unified-extract';
import { generateVCard } from '../src/handlers/user/received-cards/vcard';

describe('received card social links', () => {
  it('keeps valid platforms and drops unknown / unsafe entries', () => {
    const out = normalizeSocialLinks({
      linkedin: ' https://linkedin.com/in/a ',
      line: '@abc123',
      github: 'javascript:alert(1)',
      facebook: 'not a url',
      myspace: 'https://myspace.com/x',
      twitter: 42,
    });
    expect(out).toEqual({ linkedin: 'https://linkedin.com/in/a', line: '@abc123' });
  });

  it('accepts JSON strings and serializes empty to null', () => {
    expect(normalizeSocialLinks('{"youtube":"https://youtube.com/@c"}')).toEqual({ youtube: 'https://youtube.com/@c' });
    expect(normalizeSocialLinks('garbage')).toEqual({});
    expect(serializeSocialLinks({})).toBeNull();
    expect(serializeSocialLinks(null)).toBeNull();
  });

  it('unified extract result always carries a normalized social_links object', () => {
    expect(normalizeUnifiedResult({ full_name: 'A', organization: 'B' }).social_links).toEqual({});
    expect(normalizeUnifiedResult({
      full_name: 'A', organization: 'B', social_links: { linkedin: 'https://linkedin.com/in/a', github: null },
    }).social_links).toEqual({ linkedin: 'https://linkedin.com/in/a' });
  });

  it('vCard exports social links', () => {
    const v = generateVCard({ full_name: 'A', social_links: '{"linkedin":"https://linkedin.com/in/a"}' } as any);
    expect(v).toContain('X-SOCIALPROFILE;TYPE=linkedin:https://linkedin.com/in/a');
  });
});
