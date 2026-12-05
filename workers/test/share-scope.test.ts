import { describe, it, expect, beforeAll, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';

// Authenticate via a test header instead of real sessions
vi.mock('../src/middleware/oauth', () => ({
  verifyOAuth: async (request: Request) => {
    const email = request.headers.get('x-test-user');
    return email ? { email } : new Response(null, { status: 401 });
  }
}));

import { handleListSharedCards } from '../src/handlers/user/received-cards/list-shared';
import { handleListCards } from '../src/handlers/user/received-cards/crud';
import { handleGetImage } from '../src/handlers/user/received-cards/image';
import { handleGetThumbnail } from '../src/handlers/user/received-cards/thumbnail';
import { handleShareCard } from '../src/handlers/user/received-cards/share';
import type { Env } from '../src/types';

const env = workerEnv as unknown as Env;
const DB = env.DB;

const U1 = '11111111-1111-4111-8111-111111111111'; // owned by alice@moda.gov.tw, shared
const U2 = '22222222-2222-4222-8222-222222222222'; // owned by carol@other.gov.tw, shared
const U3 = '33333333-3333-4333-8333-333333333333'; // owned by dave@gmail.com (individual allowlist), "shared"
const U4 = '44444444-4444-4444-8444-444444444444'; // owned by alice, NOT shared

const req = (user: string, path: string, method = 'GET') =>
  new Request(`https://db-card.example${path}`, { method, headers: { 'x-test-user': user } });

async function uuids(res: Response): Promise<string[]> {
  const body = await res.json() as any;
  const list = Array.isArray(body) ? body : (body.data?.cards ?? body.data ?? []);
  return list.map((c: any) => c.uuid).sort();
}

beforeAll(async () => {
  await DB.batch([
    DB.prepare(`CREATE TABLE IF NOT EXISTS email_allowlist (domain TEXT, type TEXT)`),
    DB.prepare(`CREATE TABLE IF NOT EXISTS received_cards (
      uuid TEXT PRIMARY KEY, user_email TEXT, deleted_at TEXT, merged_to TEXT,
      name_prefix TEXT, full_name TEXT, first_name TEXT, last_name TEXT, name_suffix TEXT,
      organization TEXT, organization_en TEXT, organization_alias TEXT, department TEXT, title TEXT,
      phone TEXT, email TEXT, website TEXT, address TEXT, note TEXT, social_links TEXT,
      company_summary TEXT, personal_summary TEXT, ai_sources_json TEXT, ai_status TEXT,
      original_image_url TEXT, thumbnail_url TEXT, created_at TEXT, updated_at TEXT)`),
    DB.prepare(`CREATE TABLE IF NOT EXISTS shared_cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT, card_uuid TEXT, owner_email TEXT, shared_at INTEGER)`),
    DB.prepare(`CREATE TABLE IF NOT EXISTS card_tags (
      card_uuid TEXT, category TEXT, raw_value TEXT, normalized_value TEXT, tag_source TEXT, created_at INTEGER)`),
    DB.prepare(`DELETE FROM email_allowlist`), DB.prepare(`DELETE FROM received_cards`),
    DB.prepare(`DELETE FROM shared_cards`), DB.prepare(`DELETE FROM card_tags`),
    DB.prepare(`INSERT INTO email_allowlist (domain, type) VALUES ('moda.gov.tw','domain'), ('OTHER.gov.tw','domain'), ('dave@gmail.com','email'), ('erin@gmail.com','email')`),
    ...[[U1,'alice@moda.gov.tw'],[U2,'carol@other.gov.tw'],[U3,'dave@gmail.com'],[U4,'alice@moda.gov.tw']].map(([u, o]) =>
      DB.prepare(`INSERT INTO received_cards (uuid, user_email, full_name, created_at, updated_at, thumbnail_url, original_image_url)
                  VALUES (?, ?, 'N', '1000', '1000', NULL, NULL)`).bind(u, o)),
    ...[[U1,'alice@moda.gov.tw'],[U2,'carol@other.gov.tw'],[U3,'dave@gmail.com']].map(([u, o]) =>
      DB.prepare(`INSERT INTO shared_cards (card_uuid, owner_email, shared_at) VALUES (?, ?, 1)`).bind(u, o)),
  ]);
});

describe('shared-card visibility is limited to the caller\'s domain scope', () => {
  it('list-shared: same-domain user sees only same-domain shares', async () => {
    expect(await uuids(await handleListSharedCards(req('bob@moda.gov.tw', '/api/user/shared-cards'), env))).toEqual([U1]);
  });

  it('list-shared: domain match is case-insensitive and does not leak other domains', async () => {
    expect(await uuids(await handleListSharedCards(req('frank@other.gov.tw', '/api/user/shared-cards'), env))).toEqual([U2]);
  });

  it('list-shared: individually-allowlisted users see nothing (no share scope)', async () => {
    expect(await uuids(await handleListSharedCards(req('erin@gmail.com', '/api/user/shared-cards'), env))).toEqual([]);
  });

  it('list-shared: a user does not see their own shares in the shared list', async () => {
    expect(await uuids(await handleListSharedCards(req('alice@moda.gov.tw', '/api/user/shared-cards'), env))).toEqual([]);
  });

  it('merged cards are not listed as shared', async () => {
    await DB.prepare(`UPDATE received_cards SET merged_to = 'x' WHERE uuid = ?`).bind(U1).run();
    expect(await uuids(await handleListSharedCards(req('bob@moda.gov.tw', '/api/user/shared-cards'), env))).toEqual([]);
    await DB.prepare(`UPDATE received_cards SET merged_to = NULL WHERE uuid = ?`).bind(U1).run();
  });

  it('merged list (own + shared): same-domain shares only, plus own cards', async () => {
    const bob = await uuids(await handleListCards(req('bob@moda.gov.tw', '/api/user/received-cards'), env));
    expect(bob).toEqual([U1]); // bob owns nothing; sees alice's shared card, not carol's or dave's

    const alice = await uuids(await handleListCards(req('alice@moda.gov.tw', '/api/user/received-cards'), env));
    expect(alice).toEqual([U1, U4].sort()); // own cards only (nobody else in her domain shared)

    const erin = await uuids(await handleListCards(req('erin@gmail.com', '/api/user/received-cards'), env));
    expect(erin).toEqual([]);
  });

  it('merged list pagination path applies the same scope', async () => {
    const bob = await uuids(await handleListCards(req('bob@moda.gov.tw', '/api/user/received-cards?limit=10'), env));
    expect(bob).toEqual([U1]);
    const erin = await uuids(await handleListCards(req('erin@gmail.com', '/api/user/received-cards?limit=10'), env));
    expect(erin).toEqual([]);
  });

  it('image and thumbnail: out-of-scope shared cards are not found, in-scope ones are reachable', async () => {
    // In scope: card found (then "Image not available" because the test row has no image)
    const inScope = await handleGetImage(req('bob@moda.gov.tw', `/api/user/received-cards/${U1}/image`), env, U1);
    expect(((await inScope.json()) as any).error.message).toBe('Image not available');
    // Cross-domain and individual-allowlist users: card not found
    for (const [user, uuid] of [['bob@moda.gov.tw', U2], ['erin@gmail.com', U1], ['erin@gmail.com', U3]]) {
      const img = await handleGetImage(req(user, `/x/image`), env, uuid);
      expect(((await img.json()) as any).error.message).toBe('Card not found');
      const th = await handleGetThumbnail(req(user, `/x/thumbnail`), env, uuid);
      expect(((await th.json()) as any).error.message).toBe('Card not found');
    }
  });

  it('share: only users admitted by a domain rule may share', async () => {
    const ok = await handleShareCard(req('alice@moda.gov.tw', `/api/user/received-cards/${U4}/share`, 'POST'), env);
    expect(ok.status).toBe(200);

    const denied = await handleShareCard(req('dave@gmail.com', `/api/user/received-cards/${U3}/share`, 'POST'), env);
    expect(denied.status).toBe(403);
    expect(((await denied.json()) as any).error.code).toBe('SHARE_NOT_ALLOWED');
  });
});
