/**
 * Organization-profile form controls, shared by the user portal and the admin dashboard.
 *
 * Both pages use the same element IDs:
 *   org-profile, organization-fields, organization_zh, organization_en,
 *   tax-id-field, tax_id,
 *   department-preset, custom-department-field, department-custom-zh, department-custom-en,
 *   address-preset, custom-address-fields, address_zh, address_en
 */

import { ORG_PROFILES, getOrgProfile } from './org-profiles.js';
import { normalizeTaxId, formatPhone } from './contact-fields.js';

const FORM_TEXT = {
    zh: { pickDept: '請選擇部門', customDept: '自訂部門', pickAddress: '選擇預設地址或自訂', customAddress: '自訂地址' },
    en: { pickDept: 'Select a department', customDept: 'Other department', pickAddress: 'Select a preset or enter one', customAddress: 'Other address' }
};

const $ = (id) => document.getElementById(id);

function buildOption(value, text) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    return option;
}

/** The profile the form is set to. */
export function currentOrgProfile() {
    return getOrgProfile($('org-profile')?.value);
}

/**
 * Fill a preset <select>: the presets plus a "custom" entry. With no presets the
 * select is hidden and fixed to "custom", so only the free-text fields show.
 */
function renderPresetSelect(select, customFields, presets, pickText, customText) {
    select.replaceChildren();
    if (presets.length === 0) {
        select.appendChild(buildOption('custom', customText));
        select.value = 'custom';
        select.classList.add('hidden');
        customFields.classList.remove('hidden');
        return;
    }
    select.appendChild(buildOption('', pickText));
    presets.forEach(([value, text]) => select.appendChild(buildOption(value, text)));
    select.appendChild(buildOption('custom', customText));
    select.value = '';
    select.classList.remove('hidden');
    customFields.classList.add('hidden');
}

/**
 * Switch the form to an organization profile: organization fields, tax ID,
 * department presets and address presets all follow it.
 * @param {string} profileId
 * @param {'zh'|'en'} [lang]
 */
export function applyOrgProfileUI(profileId, lang = 'zh') {
    const profile = getOrgProfile(profileId);
    const text = FORM_TEXT[lang] || FORM_TEXT.zh;

    const profileSelect = $('org-profile');
    if (profileSelect.options.length === 0) {
        Object.values(ORG_PROFILES).forEach(p => {
            profileSelect.appendChild(buildOption(p.id, p.label[lang] || p.label.zh));
        });
    }
    profileSelect.value = profile.id;

    $('organization-fields').classList.toggle('hidden', !!profile.organization);
    $('tax-id-field')?.classList.toggle('hidden', !profile.showTaxId);

    renderPresetSelect(
        $('department-preset'),
        $('custom-department-field'),
        Object.keys(profile.departments).map(d => [d, d]),
        text.pickDept, text.customDept
    );
    renderPresetSelect(
        $('address-preset'),
        $('custom-address-fields'),
        Object.entries(profile.addressPresets).map(([key, p]) => [key, p.label]),
        text.pickAddress, text.customAddress
    );
}

/** Select a department in the form, falling back to the custom fields. */
export function setFormDepartment(dept) {
    const select = $('department-preset');
    const customField = $('custom-department-field');
    if (typeof dept === 'string' && currentOrgProfile().departments[dept]) {
        select.value = dept;
        customField.classList.add('hidden');
        return;
    }
    select.value = 'custom';
    customField.classList.remove('hidden');
    const isObject = typeof dept === 'object' && dept !== null;
    $('department-custom-zh').value = isObject ? (dept.zh || '') : (dept || '');
    $('department-custom-en').value = isObject ? (dept.en || '') : '';
}

/** Select an address in the form: a matching preset, else the custom fields. */
export function setFormAddress(zh, en) {
    const select = $('address-preset');
    const customFields = $('custom-address-fields');
    const presetKey = Object.entries(currentOrgProfile().addressPresets)
        .find(([, p]) => zh && p.zh === zh)?.[0];
    if (presetKey) {
        select.value = presetKey;
        customFields.classList.add('hidden');
        return;
    }
    select.value = 'custom';
    customFields.classList.remove('hidden');
    $('address_zh').value = zh || '';
    $('address_en').value = en || '';
}

/** The department: a preset name, a {zh, en} object, a single string or ''. */
export function readFormDepartment() {
    const preset = $('department-preset').value;
    if (preset !== 'custom') return preset;
    const zh = $('department-custom-zh').value.trim();
    const en = $('department-custom-en').value.trim();
    if (zh && en) return { zh, en };
    return zh || en || '';
}

/** The address as {zh, en}; both empty when none is given. */
export function readFormAddress() {
    const preset = currentOrgProfile().addressPresets[$('address-preset').value];
    if (preset) return { zh: preset.zh, en: preset.en };
    return {
        zh: ($('address_zh').value || '').trim(),
        en: ($('address_en').value || '').trim()
    };
}

/**
 * The organization block as flat request fields:
 * { org_profile, organization_zh?, organization_en?, tax_id? }.
 * Fields the profile does not use are left out.
 */
export function readFormOrganization() {
    const profile = currentOrgProfile();
    const result = { org_profile: profile.id };
    if (!profile.organization) {
        result.organization_zh = $('organization_zh').value.trim();
        result.organization_en = $('organization_en').value.trim();
    }
    if (profile.showTaxId && $('tax_id')) {
        result.tax_id = normalizeTaxId($('tax_id').value);
    }
    return result;
}

/** The form's organization block as a stored card object, for the display helpers. */
export function readFormCardOrg() {
    const org = readFormOrganization();
    return {
        org_profile: org.org_profile,
        organization: { zh: org.organization_zh || '', en: org.organization_en || '' },
        department: readFormDepartment(),
        tax_id: org.tax_id || ''
    };
}

function setOptionalRow(containerId, textId, text) {
    const container = $(containerId);
    if (!container) return;
    container.style.display = text ? 'flex' : 'none';
    if (text) $(textId).innerText = text;
}

/**
 * Update the preview card's office phone (with extension), fax and tax ID rows.
 * Preview IDs: prev-phone, prev-fax-container / prev-fax, prev-tax-id-container / prev-tax-id.
 * @param {'zh'|'en'} lang
 */
export function updateContactPreview(lang = 'zh') {
    const phone = formatPhone($('phone')?.value, $('phone_ext')?.value);
    $('prev-phone').innerText = phone || '---';
    setOptionalRow('prev-fax-container', 'prev-fax', ($('fax')?.value || '').trim());
    const card = readFormCardOrg();
    const taxLabel = lang === 'en' ? 'Tax ID' : '統一編號';
    setOptionalRow('prev-tax-id-container', 'prev-tax-id',
        currentOrgProfile().showTaxId && card.tax_id ? `${taxLabel} ${card.tax_id}` : '');
}
