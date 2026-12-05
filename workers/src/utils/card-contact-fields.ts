/**
 * Contact fields on a card beyond name and email: office phone extension, fax and the
 * Taiwan business tax ID (統一編號).
 *
 * The browser has the same tax ID check in public/js/utils/contact-fields.js;
 * test/card-org-profile.test.ts runs both on the same IDs.
 */

const FAX_PATTERN = /^[0-9+()#\-\s.]{0,30}$/;
const EXT_PATTERN = /^[0-9]{0,10}$/;

/** Strip spaces and dashes a user may type into a tax ID. */
export function normalizeTaxId(value: string): string {
  return value.replace(/[\s-]/g, '');
}

/**
 * Taiwan business tax ID (統一編號) check: digits weighted 1,2,1,2,1,2,4,1, the digits of
 * each product summed, total divisible by 5 (Ministry of Finance rule since 2023). When
 * the seventh digit is 7, its product 28 may count as 1 or 0, so total + 1 also passes.
 */
export function isValidTaiwanTaxId(value: string): boolean {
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

/**
 * Validate fax, phone_ext and tax_id when present. An empty string clears a field
 * and is always accepted. Returns an error message, or null.
 */
export function validateContactFields(data: { fax?: unknown; phone_ext?: unknown; tax_id?: unknown }): string | null {
  const { fax, phone_ext: ext, tax_id: taxId } = data;
  if (fax !== undefined && fax !== null) {
    if (typeof fax !== 'string' || !FAX_PATTERN.test(fax)) {
      return 'fax 格式無效（僅限數字、空白與 + - ( ) # .，最多 30 字元）';
    }
  }
  if (ext !== undefined && ext !== null) {
    if (typeof ext !== 'string' || !EXT_PATTERN.test(ext.trim())) {
      return 'phone_ext 格式無效（僅限數字，最多 10 碼）';
    }
  }
  if (taxId !== undefined && taxId !== null && taxId !== '') {
    if (typeof taxId !== 'string' || !isValidTaiwanTaxId(taxId)) {
      return 'tax_id 不是有效的統一編號';
    }
  }
  return null;
}
