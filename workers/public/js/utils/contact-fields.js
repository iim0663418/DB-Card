/**
 * Contact fields shared by the card page, the user portal, the admin dashboard and tests:
 * office phone extension, fax and the Taiwan business tax ID (統一編號).
 * No DOM access. The server keeps its own copy of the tax ID check in
 * src/utils/card-org-profile.ts; test/card-org-profile.test.ts runs both on the same IDs.
 */

/** Office phone with its extension, for display: "02-1234-5678 #123". */
export function formatPhone(phone, ext) {
    const p = typeof phone === 'string' ? phone.trim() : '';
    const e = typeof ext === 'string' ? ext.trim() : '';
    if (!p) return '';
    return e ? `${p} #${e}` : p;
}

/**
 * Dialable form of an office phone: digits and "+" only, then "," (a pause) and the
 * extension, which phones dial after the call connects.
 */
export function phoneDialString(phone, ext) {
    const p = typeof phone === 'string' ? phone.replace(/[^\d+]/g, '') : '';
    const e = typeof ext === 'string' ? ext.replace(/\D/g, '') : '';
    if (!p) return '';
    return e ? `${p},${e}` : p;
}

/** Strip spaces and dashes a user may type into a tax ID. */
export function normalizeTaxId(value) {
    return typeof value === 'string' ? value.replace(/[\s-]/g, '') : '';
}

/**
 * Taiwan business tax ID (統一編號) check.
 * Eight digits weighted 1,2,1,2,1,2,4,1; the digits of each product are summed.
 * Valid when the total is divisible by 5 (the Ministry of Finance rule since 2023,
 * which also accepts every ID valid under the older divisible-by-10 rule).
 * When the seventh digit is 7 its product 28 may count as 1 or 0, so total + 1 is
 * accepted too.
 */
export function isValidTaiwanTaxId(value) {
    const id = normalizeTaxId(value);
    if (!/^\d{8}$/.test(id)) return false;
    const weights = [1, 2, 1, 2, 1, 2, 4, 1];
    let sum = 0;
    for (let i = 0; i < 8; i++) {
        const product = Number(id[i]) * weights[i];
        sum += Math.floor(product / 10) + (product % 10);
    }
    return sum % 5 === 0 || (id[6] === '7' && (sum + 1) % 5 === 0);
}
