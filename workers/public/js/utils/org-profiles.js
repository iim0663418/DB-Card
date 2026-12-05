/**
 * Organization profiles (組織範本)
 *
 * A card's organization block (organization name, department, office address)
 * is shaped by a profile:
 *
 *   - moda    : 數位發展部. The original government-agency format: fixed organization,
 *               preset department list with official English names, preset office
 *               addresses. The organization line is NOT printed on the card face, so
 *               moda cards look exactly as they did before profiles existed.
 *   - general : any company or other agency. Organization, department and address are
 *               free bilingual text, the organization line is printed on the card, and
 *               a business tax ID (統一編號) may be added.
 *
 * Backward compatibility: cards stored before profiles existed carry no `org_profile`.
 * resolveOrgProfileId() treats them as moda unless they hold a non-moda organization
 * (for example one set through the admin API), which makes them general.
 *
 * To add another agency preset, add an entry shaped like `moda`. Removing it again only
 * needs this entry deleted: cards that named it fall back to resolveOrgProfileId().
 *
 * This file has no DOM access so the card page, the user portal and tests can share it.
 */

export const DEFAULT_ORG_PROFILE = 'moda';

export const ORG_PROFILES = {
    moda: {
        id: 'moda',
        label: { zh: '數位發展部（政府機關範本）', en: 'Ministry of Digital Affairs (agency preset)' },
        organization: { zh: '數位發展部', en: 'Ministry of Digital Affairs' },
        // Legacy layout: the organization is implied, not printed on the card face.
        showOrganizationOnCard: false,
        // A government agency card carries no business tax ID.
        showTaxId: false,
        // Legacy vCard rule: an English vCard omits a department with no official
        // English name rather than mixing Chinese into it.
        requireDepartmentTranslation: true,
        departments: {
            '數位策略司': 'Department of Digital Strategy',
            '數位政府司': 'Department of Digital Service',
            '資源管理司': 'Department of Resource Management',
            '韌性建設司': 'Department of Communications and Cyber Resilience',
            '數位國際司': 'Department of International Cooperation',
            '資料創新司': 'Department of Data Innovation',
            '秘書處': 'Secretariat',
            '人事處': 'Department of Personnel',
            '政風處': 'Department of Civil Service Ethics',
            '主計處': 'Department of Budget, Accounting and Statistics',
            '資訊處': 'Department of Information Management',
            '法制處': 'Department of Legal Affairs',
            '部長室': "Minister's Office",
            '政務次長室': "Deputy Minister's Office",
            '常務次長室': "Administrative Deputy Minister's Office",
            '主任秘書室': "Chief Secretary's Office"
        },
        addressPresets: {
            yanping: {
                label: '延平大樓（數位發展部）',
                zh: '10058 台北市中正區延平南路143號',
                en: '143 Yanping South Road, Zhongzheng District, Taipei City 10058, Taiwan'
            },
            shinkong: {
                label: '新光大樓（數位發展部）',
                zh: '臺北市中正區忠孝西路一段66號（17、19樓）',
                en: '66 Zhongxiao West Road Section 1, Zhongzheng District, Taipei City 100, Taiwan'
            }
        },
        emailDomains: ['moda.gov.tw']
    },
    general: {
        id: 'general',
        label: { zh: '一般公司行號／其他機關', en: 'Company / other organization' },
        organization: null,
        showOrganizationOnCard: true,
        // 統一編號: printed on the card when given.
        showTaxId: true,
        requireDepartmentTranslation: false,
        departments: {},
        addressPresets: {},
        emailDomains: []
    }
};

export function getOrgProfile(id) {
    return ORG_PROFILES[id] || ORG_PROFILES[DEFAULT_ORG_PROFILE];
}

function firstText(value) {
    if (typeof value === 'string') return value.trim();
    if (value && typeof value === 'object') {
        return (typeof value.zh === 'string' && value.zh.trim())
            || (typeof value.en === 'string' && value.en.trim())
            || '';
    }
    return '';
}

/**
 * Which profile a stored card uses.
 * @param {object} cardData a card, or any object with org_profile / organization
 * @returns {string} a key of ORG_PROFILES
 */
export function resolveOrgProfileId(cardData) {
    const explicit = cardData && cardData.org_profile;
    if (explicit && Object.prototype.hasOwnProperty.call(ORG_PROFILES, explicit)) {
        return explicit;
    }
    // Unmarked card: legacy data. A stored organization that is not moda's means a
    // general card; anything else keeps the legacy moda format.
    const org = firstText(cardData && cardData.organization);
    if (org) {
        const moda = ORG_PROFILES.moda.organization;
        const isModa = [moda.zh, moda.en].some(n => n.toLowerCase() === org.toLowerCase());
        if (!isModa) return 'general';
    }
    return DEFAULT_ORG_PROFILE;
}

/**
 * Suggest a profile for a new card from the signed-in user's email.
 * @param {string} [email]
 * @returns {string}
 */
export function suggestOrgProfileId(email) {
    const domain = typeof email === 'string' ? email.split('@')[1]?.toLowerCase() : '';
    if (domain) {
        for (const profile of Object.values(ORG_PROFILES)) {
            if (profile.emailDomains.some(d => domain === d || domain.endsWith('.' + d))) {
                return profile.id;
            }
        }
    }
    return 'general';
}

/**
 * Pick one language out of a string or {zh, en} value.
 * strict: an English request never falls back to Chinese (used by vCard export).
 */
function pickLang(value, lang, strict) {
    if (typeof value === 'string') return value.trim();
    if (value && typeof value === 'object') {
        const zh = typeof value.zh === 'string' ? value.zh.trim() : '';
        const en = typeof value.en === 'string' ? value.en.trim() : '';
        if (lang === 'en') return en || (strict ? '' : zh);
        return zh || en;
    }
    return '';
}

/**
 * The organization name for a card, in one language.
 * An organization is a proper noun, so English falls back to the Chinese name even in
 * strict mode: a company with no registered English name still needs its ORG line.
 */
export function getOrganizationText(cardData, lang) {
    const profile = getOrgProfile(resolveOrgProfileId(cardData));
    if (profile.organization) {
        return profile.organization[lang] || profile.organization.zh;
    }
    return pickLang(cardData && cardData.organization, lang, false);
}

/**
 * The department for a card, in one language.
 * @param {object} cardData
 * @param {'zh'|'en'} lang
 * @param {{strict?: boolean}} [opts] strict: English never falls back to Chinese
 */
export function getDepartmentText(cardData, lang, opts = {}) {
    const strict = !!opts.strict;
    const dept = cardData && cardData.department;
    if (!dept) return '';
    if (typeof dept === 'object') return pickLang(dept, lang, strict);
    if (typeof dept !== 'string') return '';

    const value = dept.trim();
    if (lang !== 'en') return value;

    const profile = getOrgProfile(resolveOrgProfileId(cardData));
    const mapped = profile.departments[value];
    if (mapped) return mapped;
    // A plain string has no language tag. Moda strings are Chinese department names,
    // so an English vCard drops an untranslated one; elsewhere the text is kept as typed.
    if (strict && profile.requireDepartmentTranslation) return '';
    return value;
}

/**
 * Whether the card face prints the organization line.
 */
export function shouldShowOrganization(cardData) {
    return getOrgProfile(resolveOrgProfileId(cardData)).showOrganizationOnCard;
}

/**
 * Whether a card of this profile carries a business tax ID.
 */
export function profileAllowsTaxId(cardData) {
    return getOrgProfile(resolveOrgProfileId(cardData)).showTaxId;
}
