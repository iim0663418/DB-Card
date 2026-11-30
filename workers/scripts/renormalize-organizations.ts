/**
 * Re-normalize stored organization keys after the S2T converter changed
 * (AI-learned D1 table -> static OpenCC table).
 *
 * Offline and read-only: it never touches D1. It reads two JSON exports produced by
 * `wrangler d1 execute --json`, recomputes the keys with the SAME functions the Worker uses,
 * and writes reviewable SQL:
 *
 *   received_cards.organization_normalized  <- normalizeToTraditional(organization)
 *   organizations.name_normalized           <- ASCII-only ? lowercase : normalizeToTraditional(name)
 *
 * Only rows whose value actually changes are emitted, each with a rollback statement.
 * organizations has UNIQUE(user_email, name_normalized): rows whose new key would collide are
 * skipped and listed in report.md for manual handling.
 *
 * Usage:
 *   npx tsx scripts/renormalize-organizations.ts <cards.json> <orgs.json> <out-dir>
 *
 * Outputs (contain business data: keep out of git, e.g. under /tmp):
 *   apply.sql, rollback.sql, report.md
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeToTraditionalSync } from '../src/utils/chinese-converter';

interface CardRow { uuid: string; organization: string | null; organization_normalized: string | null }
interface OrgRow { uuid: string; user_email: string; name: string; name_normalized: string }

/** Accepts `wrangler d1 execute --json` output ([{results: [...]}]) or a bare array. */
function loadRows<T>(path: string): T[] {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (Array.isArray(data) && data.length && 'results' in data[0]) return data.flatMap((d: { results: T[] }) => d.results);
  if (Array.isArray(data)) return data as T[];
  throw new Error(`Unrecognised export format: ${path}`);
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Mirror of normalizeName() in src/handlers/mcp/org-tools.ts. */
function normalizeOrgName(name: string): string {
  const trimmed = name.trim();
  if (/^[\x00-\x7F]*$/.test(trimmed)) return trimmed.toLowerCase();
  return normalizeToTraditionalSync(trimmed) ?? trimmed;
}

function main() {
  const [cardsPath, orgsPath, outDir] = process.argv.slice(2);
  if (!cardsPath || !orgsPath || !outDir) {
    console.error('Usage: npx tsx scripts/renormalize-organizations.ts <cards.json> <orgs.json> <out-dir>');
    process.exit(1);
  }
  const cards = loadRows<CardRow>(cardsPath);
  const orgs = loadRows<OrgRow>(orgsPath);

  const apply: string[] = [];
  const rollback: string[] = [];
  const report: string[] = [];

  // ── received_cards ───────────────────────────────────────────────────────────
  let cardChanged = 0;
  const cardSamples: string[] = [];
  for (const c of cards) {
    if (!c.organization) continue;
    const next = normalizeToTraditionalSync(c.organization);
    if (next === c.organization_normalized) continue;
    cardChanged++;
    apply.push(`UPDATE received_cards SET organization_normalized = ${q(next ?? '')} WHERE uuid = ${q(c.uuid)};`);
    rollback.push(
      `UPDATE received_cards SET organization_normalized = ${c.organization_normalized === null ? 'NULL' : q(c.organization_normalized)} WHERE uuid = ${q(c.uuid)};`
    );
    if (cardSamples.length < 20) cardSamples.push(`- \`${c.organization_normalized}\` -> \`${next}\` (source: \`${c.organization}\`)`);
  }

  // ── organizations (UNIQUE user_email + name_normalized) ──────────────────────
  const proposed = new Map<string, OrgRow & { next: string }>();
  for (const o of orgs) proposed.set(o.uuid, { ...o, next: normalizeOrgName(o.name) });

  const byKey = new Map<string, string[]>();
  for (const o of proposed.values()) {
    const k = `${o.user_email}\u0000${o.next}`;
    byKey.set(k, [...(byKey.get(k) ?? []), o.uuid]);
  }

  let orgChanged = 0;
  const collisions: string[] = [];
  const orgSamples: string[] = [];
  for (const o of proposed.values()) {
    if (o.next === o.name_normalized) continue;
    const clash = byKey.get(`${o.user_email}\u0000${o.next}`)!;
    if (clash.length > 1) {
      collisions.push(`- ${o.user_email}: \`${o.name}\` (${o.uuid}) would become \`${o.next}\`, same as ${clash.filter(u => u !== o.uuid).join(', ')}`);
      continue;
    }
    orgChanged++;
    apply.push(`UPDATE organizations SET name_normalized = ${q(o.next)} WHERE uuid = ${q(o.uuid)};`);
    rollback.push(`UPDATE organizations SET name_normalized = ${q(o.name_normalized)} WHERE uuid = ${q(o.uuid)};`);
    if (orgSamples.length < 20) orgSamples.push(`- \`${o.name_normalized}\` -> \`${o.next}\` (name: \`${o.name}\`)`);
  }

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'apply.sql'), apply.join('\n') + '\n');
  writeFileSync(join(outDir, 'rollback.sql'), rollback.join('\n') + '\n');
  report.push(
    '# Re-normalization report',
    '',
    `- received_cards scanned: ${cards.length}, would change: ${cardChanged}`,
    `- organizations scanned: ${orgs.length}, would change: ${orgChanged}, skipped (UNIQUE collision): ${collisions.length}`,
    '',
    '## Sample received_cards changes (first 20)', ...(cardSamples.length ? cardSamples : ['(none)']),
    '',
    '## Sample organizations changes (first 20)', ...(orgSamples.length ? orgSamples : ['(none)']),
    '',
    '## UNIQUE collisions (need manual decision)', ...(collisions.length ? collisions : ['(none)']),
    ''
  );
  writeFileSync(join(outDir, 'report.md'), report.join('\n'));
  console.log(report.slice(2, 4).join('\n'));
  console.log(`Wrote apply.sql / rollback.sql / report.md to ${outDir}`);
}

main();
