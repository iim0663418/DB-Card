import { describe, it, expect, beforeAll, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';

vi.mock('../src/middleware/oauth', () => ({
  verifyOAuth: async (request: Request) => {
    const email = request.headers.get('x-test-user');
    return email ? { email } : new Response(null, { status: 401 });
  }
}));

import { handleGetShareScope } from '../src/handlers/user/share-scope';
import type { Env } from '../src/types';

const env = workerEnv as unknown as Env;
const get = (user?: string) =>
  new Request('https://db-card.example/api/user/share-scope', { headers: user ? { 'x-test-user': user } : {} });

beforeAll(async () => {
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS email_allowlist (domain TEXT, type TEXT)`),
    env.DB.prepare(`DELETE FROM email_allowlist`),
    env.DB.prepare(`INSERT INTO email_allowlist (domain, type) VALUES ('moda.gov.tw','domain'), ('dave@gmail.com','email')`),
  ]);
});

describe('GET /api/user/share-scope', () => {
  it('can_share is true for a user covered by a domain rule (case-insensitive)', async () => {
    for (const user of ['bob@moda.gov.tw', 'Bob@MODA.gov.tw']) {
      const body = await (await handleGetShareScope(get(user), env)).json() as any;
      expect(body.data).toEqual({ can_share: true });
    }
  });

  it('can_share is false for a user admitted only by an individual-email rule', async () => {
    const body = await (await handleGetShareScope(get('dave@gmail.com'), env)).json() as any;
    expect(body.data).toEqual({ can_share: false });
  });

  it('rejects unauthenticated requests', async () => {
    expect((await handleGetShareScope(get(), env)).status).toBe(401);
  });

  it('does not reveal the domain', async () => {
    const text = await (await handleGetShareScope(get('bob@moda.gov.tw'), env)).text();
    expect(text).not.toContain('moda.gov.tw');
  });
});
