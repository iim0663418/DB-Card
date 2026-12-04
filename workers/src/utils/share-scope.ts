/**
 * Share scope for received-card sharing.
 *
 * A card shared by its owner is visible only to users in the same allowlist *domain rule*:
 *   - the owner and the viewer must both belong to the same email domain, and
 *   - that domain must be admitted by a `type = 'domain'` allowlist entry.
 * Users admitted only through an individual-email allowlist entry have no share scope: they
 * can neither share cards nor see cards shared by others. Without this, a share was visible
 * to every allowlisted user across all domains and agencies.
 */

/** SQL predicate: the owner column's email domain equals the bound scope domain (case-insensitive). */
export function ownerInScopeSql(ownerEmailColumn: string): string {
  return `LOWER(substr(${ownerEmailColumn}, instr(${ownerEmailColumn}, '@') + 1)) = ?`;
}

/**
 * Returns the caller's share-scope domain (lowercased), or null if they have none.
 * Binding `null` into ownerInScopeSql matches nothing, so null fails closed.
 */
export async function getShareScopeDomain(db: D1Database, email: string): Promise<string | null> {
  const domain = email.split('@')[1]?.toLowerCase();
  if (!domain) return null;

  const row = await db.prepare(`
    SELECT 1 AS found FROM email_allowlist
    WHERE type = 'domain' AND LOWER(domain) = ?
    LIMIT 1
  `).bind(domain).first<{ found: number }>();

  return row ? domain : null;
}
