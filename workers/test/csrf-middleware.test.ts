/**
 * CSRF middleware: fail-closed behaviour when a live session has no stored CSRF token,
 * and PATCH coverage at the router level is verified separately via index.ts.
 */

import { describe, it, expect } from 'vitest';
import { csrfMiddleware } from '../src/middleware/csrf';
import type { Env } from '../src/types';

function makeEnv(store: Record<string, string>): Env {
  return {
    KV: {
      get: async (key: string) => store[key] ?? null,
      put: async () => undefined,
      delete: async () => undefined
    } as any
  } as Env;
}

function req(method: string, path: string, headers: Record<string, string>): Request {
  return new Request(`https://example.test${path}`, { method, headers });
}

async function codeOf(res: Response | null): Promise<string | null> {
  if (!res) return null;
  const body = await res.json() as any;
  return body?.error?.code ?? body?.error ?? null;
}

describe('csrfMiddleware', () => {
  it('rejects state-changing request without X-CSRF-Token header', async () => {
    const res = await csrfMiddleware(req('PATCH', '/api/user/received-cards/x', { Cookie: 'auth_token=s1' }), makeEnv({}));
    expect(res?.status).toBe(403);
  });

  it('accepts a matching token', async () => {
    const env = makeEnv({ 'oauth_session:s1': 'jwt', 'csrf_token:s1': 'tok' });
    const res = await csrfMiddleware(req('PATCH', '/api/user/received-cards/x', { Cookie: 'auth_token=s1', 'X-CSRF-Token': 'tok' }), env);
    expect(res).toBeNull();
  });

  it('rejects a mismatching token', async () => {
    const env = makeEnv({ 'oauth_session:s1': 'jwt', 'csrf_token:s1': 'tok' });
    const res = await csrfMiddleware(req('POST', '/api/user/cards', { Cookie: 'auth_token=s1', 'X-CSRF-Token': 'bad' }), env);
    expect(res?.status).toBe(403);
  });

  it('fails closed when user session is live but CSRF token is missing', async () => {
    const env = makeEnv({ 'oauth_session:s1': 'jwt' });
    const res = await csrfMiddleware(req('DELETE', '/api/user/received-cards/x', { Cookie: 'auth_token=s1', 'X-CSRF-Token': 'anything' }), env);
    expect(res?.status).toBe(403);
    expect(await codeOf(res)).toBe('csrf_token_invalid');
  });

  it('fails closed when admin passkey session is live but CSRF token is missing', async () => {
    const env = makeEnv({ 'passkey_session:a1': 'admin@example.test' });
    const res = await csrfMiddleware(req('POST', '/api/admin/cards', { Cookie: 'admin_token=a1', 'X-CSRF-Token': 'anything' }), env);
    expect(res?.status).toBe(403);
  });

  it('lets expired/unknown sessions through so auth can answer 401', async () => {
    const res = await csrfMiddleware(req('POST', '/api/user/cards', { Cookie: 'auth_token=gone', 'X-CSRF-Token': 'anything' }), makeEnv({}));
    expect(res).toBeNull();
  });

  it('lets cookie-less (Bearer) requests through', async () => {
    const res = await csrfMiddleware(req('POST', '/api/user/cards', { 'X-CSRF-Token': 'anything', Authorization: 'Bearer x' }), makeEnv({}));
    expect(res).toBeNull();
  });

  it('skips GET requests', async () => {
    const res = await csrfMiddleware(req('GET', '/api/user/cards', { Cookie: 'auth_token=s1' }), makeEnv({ 'oauth_session:s1': 'jwt' }));
    expect(res).toBeNull();
  });
});
