import { describe, it, expect, beforeAll, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';

vi.mock('../src/middleware/oauth', () => ({
  verifyOAuth: async (request: Request) => {
    const email = request.headers.get('x-test-user');
    return email ? { email } : new Response(null, { status: 401 });
  }
}));

import { handleGetImage } from '../src/handlers/user/received-cards/image';
import { handleGetThumbnail } from '../src/handlers/user/received-cards/thumbnail';
import type { Env } from '../src/types';

const env = workerEnv as unknown as Env;
const UUID = '55555555-5555-4555-8555-555555555555';
const req = () => new Request('https://db-card.example/x', { headers: { 'x-test-user': 'owner@example.test' } });

beforeAll(async () => {
  await env.PHYSICAL_CARDS.put('orig/test.jpg', new Uint8Array([1, 2, 3]), { httpMetadata: { contentType: 'image/jpeg' } });
  await env.PHYSICAL_CARDS.put('thumb/test.jpg', new Uint8Array([4, 5, 6]), { httpMetadata: { contentType: 'image/jpeg' } });
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS email_allowlist (domain TEXT, type TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS shared_cards (id INTEGER PRIMARY KEY AUTOINCREMENT, card_uuid TEXT, owner_email TEXT, shared_at INTEGER)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS received_cards (
      uuid TEXT PRIMARY KEY, user_email TEXT, deleted_at TEXT, merged_to TEXT, original_image_url TEXT, thumbnail_url TEXT)`),
    env.DB.prepare(`DELETE FROM received_cards WHERE uuid = ?`).bind(UUID),
    env.DB.prepare(`INSERT INTO received_cards (uuid, user_email, original_image_url, thumbnail_url) VALUES (?, 'owner@example.test', 'orig/test.jpg', 'thumb/test.jpg')`).bind(UUID),
  ]);
});

describe('authenticated card images are not publicly cacheable', () => {
  it('original image: Cache-Control is private', async () => {
    const res = await handleGetImage(req(), env, UUID);
    expect(res.status).toBe(200);
    const cc = res.headers.get('Cache-Control')!;
    expect(cc).toContain('private');
    expect(cc).not.toContain('public');
  });

  it('thumbnail: Cache-Control is private', async () => {
    const res = await handleGetThumbnail(req(), env, UUID);
    expect(res.status).toBe(200);
    const cc = res.headers.get('Cache-Control')!;
    expect(cc).toContain('private');
    expect(cc).not.toContain('public');
  });
});
