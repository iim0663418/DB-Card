import { describe, it, expect } from 'vitest';
import { handleCsrfToken } from '../src/handlers/csrf-token';
import type { Env } from '../src/types';

function makeEnv(store: Record<string, string>): Env {
  return {
    KV: {
      get: async (k: string) => store[k] ?? null,
      put: async (k: string, v: string) => { store[k] = v; },
      delete: async (k: string) => { delete store[k]; }
    } as any
  } as Env;
}
const get = (cookie?: string) =>
  new Request('https://example.test/api/csrf-token', { headers: cookie ? { Cookie: cookie } : {} });

describe('GET /api/csrf-token', () => {
  it('401 without cookie or with unknown session', async () => {
    expect((await handleCsrfToken(get(), makeEnv({}))).status).toBe(401);
    expect((await handleCsrfToken(get('auth_token=nope'), makeEnv({}))).status).toBe(401);
  });

  it('returns existing token without rotating (user session)', async () => {
    const store = { 'oauth_session:s1': 'jwt', 'csrf_token:s1': 'existing' };
    const res = await handleCsrfToken(get('auth_token=s1'), makeEnv(store));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect((await res.json() as any).data.token).toBe('existing');
    expect(store['csrf_token:s1']).toBe('existing');
  });

  it('creates and stores a token when the session is live but token is missing', async () => {
    const store: Record<string, string> = { 'oauth_session:s1': 'jwt' };
    const res = await handleCsrfToken(get('auth_token=s1'), makeEnv(store));
    const token = (await res.json() as any).data.token;
    expect(token).toBeTruthy();
    expect(store['csrf_token:s1']).toBe(token);
  });

  it('supports admin passkey sessions', async () => {
    const store: Record<string, string> = { 'passkey_session:a1': 'admin@example.test' };
    const res = await handleCsrfToken(get('admin_token=a1'), makeEnv(store));
    expect(res.status).toBe(200);
    expect(store['csrf_token:a1']).toBeTruthy();
  });
});
