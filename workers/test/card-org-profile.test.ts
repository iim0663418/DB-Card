/**
 * Organization profiles: moda (legacy government format) and general (any company).
 * Covers the API-side field builders and the shared display resolver.
 */

import { describe, it, expect } from 'vitest';
import {
  validateOrgFields,
  buildOrgFieldsForCreate,
  buildOrgFieldsForUpdate,
  flattenOrgFields,
} from '../src/utils/card-org-profile';
import { validateContactFields, isValidTaiwanTaxId as serverTaxIdCheck } from '../src/utils/card-contact-fields';
// Plain ES modules shared with the browser
import * as profiles from '../public/js/utils/org-profiles.js';
import * as contact from '../public/js/utils/contact-fields.js';

const {
  resolveOrgProfileId,
  suggestOrgProfileId,
  getOrganizationText,
  getDepartmentText,
  shouldShowOrganization,
  profileAllowsTaxId,
} = profiles;
const { formatPhone, phoneDialString, isValidTaiwanTaxId: browserTaxIdCheck } = contact;

describe('validateOrgFields', () => {
  it('accepts requests without organization fields (older clients)', () => {
    expect(validateOrgFields({})).toBeNull();
  });

  it('rejects an unknown profile', () => {
    expect(validateOrgFields({ org_profile: 'acme' })).toMatch(/org_profile/);
  });

  it('rejects non-string, oversized and unsafe organization names', () => {
    expect(validateOrgFields({ organization_zh: 42 })).toMatch(/string/);
    expect(validateOrgFields({ organization_en: 'x'.repeat(201) })).toMatch(/200/);
    expect(validateOrgFields({ organization_zh: '<script>alert(1)</script>' })).toMatch(/不安全/);
    expect(validateOrgFields({ organization_en: 'Acme\rURL:https://evil.example' })).toMatch(/控制字元/);
  });
});

describe('buildOrgFieldsForCreate', () => {
  it('defaults to the legacy moda profile and stores no organization', () => {
    expect(buildOrgFieldsForCreate({})).toEqual({ org_profile: 'moda' });
  });

  it('ignores organization text sent with the moda profile', () => {
    expect(buildOrgFieldsForCreate({ org_profile: 'moda', organization_zh: '某公司' }))
      .toEqual({ org_profile: 'moda' });
  });

  it('stores a bilingual organization for the general profile', () => {
    expect(buildOrgFieldsForCreate({
      org_profile: 'general', organization_zh: ' 範例股份有限公司 ', organization_en: 'Example Co., Ltd.',
    })).toEqual({
      org_profile: 'general',
      organization: { zh: '範例股份有限公司', en: 'Example Co., Ltd.' },
    });
  });

  it('stores a single-language organization as a string', () => {
    expect(buildOrgFieldsForCreate({ org_profile: 'general', organization_en: 'Acme Inc.' }))
      .toEqual({ org_profile: 'general', organization: 'Acme Inc.' });
  });
});

describe('buildOrgFieldsForUpdate', () => {
  const generalCard = { org_profile: 'general' as const, organization: { zh: '甲公司', en: 'A Corp' } };

  it('keeps stored fields when the request has none (older clients)', () => {
    expect(buildOrgFieldsForUpdate({}, generalCard)).toEqual(generalCard);
    expect(buildOrgFieldsForUpdate({}, {})).toEqual({ org_profile: undefined, organization: undefined });
  });

  it('updates one language and keeps the other', () => {
    expect(buildOrgFieldsForUpdate({ organization_en: 'A Corporation' }, generalCard))
      .toEqual({ org_profile: 'general', organization: { zh: '甲公司', en: 'A Corporation' } });
  });

  it('drops the stored organization when switching to moda', () => {
    expect(buildOrgFieldsForUpdate({ org_profile: 'moda' }, generalCard)).toEqual({ org_profile: 'moda' });
  });

  it('clears the organization with empty strings', () => {
    expect(buildOrgFieldsForUpdate(
      { org_profile: 'general', organization_zh: '', organization_en: '' }, generalCard,
    )).toEqual({ org_profile: 'general', organization: '' });
  });
});

describe('flattenOrgFields', () => {
  it('reports a legacy card as unmarked', () => {
    expect(flattenOrgFields({})).toEqual({ org_profile: null, organization_zh: '', organization_en: '', tax_id: '' });
  });

  it('flattens a bilingual organization', () => {
    expect(flattenOrgFields({ org_profile: 'general', organization: { zh: '甲', en: 'A' }, tax_id: '22099131' }))
      .toEqual({ org_profile: 'general', organization_zh: '甲', organization_en: 'A', tax_id: '22099131' });
  });
});

describe('resolveOrgProfileId', () => {
  it('treats a legacy card without profile or organization as moda', () => {
    expect(resolveOrgProfileId({ department: '數位策略司' })).toBe('moda');
  });

  it('treats a legacy card naming moda as moda', () => {
    expect(resolveOrgProfileId({ organization: { zh: '數位發展部', en: 'Ministry of Digital Affairs' } })).toBe('moda');
    expect(resolveOrgProfileId({ organization: 'ministry of digital affairs' })).toBe('moda');
  });

  it('treats a legacy card with another organization as general', () => {
    expect(resolveOrgProfileId({ organization: '範例股份有限公司' })).toBe('general');
  });

  it('honours an explicit profile, and ignores an unknown one', () => {
    expect(resolveOrgProfileId({ org_profile: 'general' })).toBe('general');
    expect(resolveOrgProfileId({ org_profile: 'removed-agency' })).toBe('moda');
  });
});

describe('suggestOrgProfileId', () => {
  it('suggests moda for moda.gov.tw addresses and subdomains', () => {
    expect(suggestOrgProfileId('a@moda.gov.tw')).toBe('moda');
    expect(suggestOrgProfileId('a@unit.moda.gov.tw')).toBe('moda');
  });

  it('suggests general for anything else', () => {
    expect(suggestOrgProfileId('a@example.com')).toBe('general');
    expect(suggestOrgProfileId('a@notmoda.gov.tw')).toBe('general');
    expect(suggestOrgProfileId(undefined)).toBe('general');
  });
});

describe('display text', () => {
  const legacyModa = { department: '數位策略司' };
  const legacyModaCustomDept = { department: '數位創新小組' };
  const company = {
    org_profile: 'general',
    organization: { zh: '範例股份有限公司', en: 'Example Co., Ltd.' },
    department: { zh: '業務部', en: 'Sales' },
  };

  it('keeps the legacy moda card face: organization hidden', () => {
    expect(shouldShowOrganization(legacyModa)).toBe(false);
    expect(getOrganizationText(legacyModa, 'zh')).toBe('數位發展部');
    expect(getOrganizationText(legacyModa, 'en')).toBe('Ministry of Digital Affairs');
  });

  it('translates moda preset departments', () => {
    expect(getDepartmentText(legacyModa, 'en')).toBe('Department of Digital Strategy');
    expect(getDepartmentText(legacyModa, 'en', { strict: true })).toBe('Department of Digital Strategy');
  });

  it('keeps the legacy rule for untranslated moda departments', () => {
    expect(getDepartmentText(legacyModaCustomDept, 'en')).toBe('數位創新小組');
    expect(getDepartmentText(legacyModaCustomDept, 'en', { strict: true })).toBe('');
  });

  it('shows the organization of a general card in each language', () => {
    expect(shouldShowOrganization(company)).toBe(true);
    expect(getOrganizationText(company, 'zh')).toBe('範例股份有限公司');
    expect(getOrganizationText(company, 'en')).toBe('Example Co., Ltd.');
    expect(getDepartmentText(company, 'en', { strict: true })).toBe('Sales');
  });

  it('falls back to the Chinese organization name for English', () => {
    expect(getOrganizationText({ org_profile: 'general', organization: { zh: '甲公司', en: '' } }, 'en')).toBe('甲公司');
  });

  it('keeps a plain-string department on a general card in English', () => {
    expect(getDepartmentText({ org_profile: 'general', department: 'R&D' }, 'en', { strict: true })).toBe('R&D');
  });

  it('never falls back to Chinese for a bilingual department in a strict English vCard', () => {
    expect(getDepartmentText({ org_profile: 'general', department: { zh: '業務部', en: '' } }, 'en', { strict: true })).toBe('');
  });

  it('returns nothing for a general card with no organization', () => {
    expect(getOrganizationText({ org_profile: 'general', organization: '' }, 'zh')).toBe('');
  });
});

describe('Taiwan business tax ID (統一編號)', () => {
  // Real registered IDs, and one whose 7th digit is 7 (the 28 → 1 or 0 rule).
  const valid = ['22099131', '04595257', '10458575', '0459-5257', ' 22099131 '];
  const invalid = ['22099132', '1234567', '123456789', 'abcdefgh', '', '10458576'];

  for (const [name, check] of [['server', serverTaxIdCheck], ['browser', browserTaxIdCheck]] as const) {
    it(`${name}: accepts valid IDs`, () => {
      for (const id of valid) expect(check(id), id).toBe(true);
    });
    it(`${name}: rejects invalid IDs`, () => {
      for (const id of invalid) expect(check(id), id).toBe(false);
    });
  }
});

describe('validateContactFields', () => {
  it('accepts empty and well-formed values', () => {
    expect(validateContactFields({})).toBeNull();
    expect(validateContactFields({ fax: '', phone_ext: '', tax_id: '' })).toBeNull();
    expect(validateContactFields({ fax: '+886 (2) 2700-0001', phone_ext: '1234', tax_id: '22099131' })).toBeNull();
  });

  it('rejects bad fax, extension and tax ID', () => {
    expect(validateContactFields({ fax: '<script>' })).toMatch(/fax/);
    expect(validateContactFields({ phone_ext: '12a' })).toMatch(/phone_ext/);
    expect(validateContactFields({ phone_ext: '12345678901' })).toMatch(/phone_ext/);
    expect(validateContactFields({ tax_id: '12345678' })).toMatch(/統一編號/);
  });
});

describe('tax ID on cards', () => {
  it('is stored, normalized, for general cards only', () => {
    expect(buildOrgFieldsForCreate({ org_profile: 'general', organization_zh: '甲', tax_id: '2209-9131' }))
      .toEqual({ org_profile: 'general', organization: '甲', tax_id: '22099131' });
    expect(buildOrgFieldsForCreate({ org_profile: 'moda', tax_id: '22099131' })).toEqual({ org_profile: 'moda' });
  });

  it('is kept, replaced or cleared on update', () => {
    const card = { org_profile: 'general' as const, organization: '甲', tax_id: '22099131' };
    expect(buildOrgFieldsForUpdate({}, card)).toEqual(card);
    expect(buildOrgFieldsForUpdate({ tax_id: '04595257' }, card)).toEqual({ ...card, tax_id: '04595257' });
    expect(buildOrgFieldsForUpdate({ tax_id: '' }, card)).toEqual({ org_profile: 'general', organization: '甲' });
    expect(buildOrgFieldsForUpdate({ org_profile: 'moda' }, card)).toEqual({ org_profile: 'moda' });
  });

  it('is shown only for profiles that carry one', () => {
    expect(profileAllowsTaxId({ org_profile: 'general' })).toBe(true);
    expect(profileAllowsTaxId({})).toBe(false);
  });
});

describe('office phone with extension', () => {
  it('formats for display', () => {
    expect(formatPhone('02-1234-5678', '123')).toBe('02-1234-5678 #123');
    expect(formatPhone('02-1234-5678', '')).toBe('02-1234-5678');
    expect(formatPhone('', '123')).toBe('');
  });

  it('builds a dial string with a pause before the extension', () => {
    expect(phoneDialString('(02) 1234-5678', '123')).toBe('0212345678,123');
    expect(phoneDialString('+886-2-1234-5678', undefined)).toBe('+886212345678');
  });
});
