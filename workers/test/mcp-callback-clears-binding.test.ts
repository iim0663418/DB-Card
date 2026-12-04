import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/utils/oidc-validator', () => ({
  validateIDToken: async () => ({ email: 'user@example.test', email_verified: true, name: 'U', picture: '' })
}));
vi.mock('../src/utils/user-security', () => ({ isUserDisabled: async () => false }));

import { handleMcpAuthorize, handleMcpCallback } from '../src/handlers/mcp/oauth-authorize';
import { addMinimalSecurityHeaders } from '../src/utils/security-headers';
import type { Env } from '../src/types';

function makeEnv(store: Record<string, string>): Env {
  return {
    GOOGLE_CLIENT_ID: 'gid',
    GOOGLE_CLIENT_SECRET: 'gsecret',
    WORKER_URL: 'https://db-card.example',
    RATE_LIMITER: { idFromName: () => ({}), get: () => ({ checkAndIncrement: async () => ({ allowed: true }) }) } as any,
    KV: {
      get: async (k: string) => store[k] ?? null,
      put: async (k: string, v: string) => { store[k] = v; },
      delete: async (k: string) => { delete store[k]; }
    } as any,
    DB: {
      prepare: () => ({ bind: () => ({ first: async () => ({ 1: 1 }), run: async () => ({}) }) })
    } as any
  } as unknown as Env;
}
const ctx = { waitUntil: () => {} } as unknown as ExecutionContext;
const REDIRECT = 'http://localhost:9999/cb';

async function startFlow(store: Record<string, string>, env: Env) {
  store['mcp_client:c1'] = JSON.stringify({
    client_id: 'c1', client_name: 'x', redirect_uris: [REDIRECT], grant_types: [], token_endpoint_auth_method: 'none'
  });
  const auth = await handleMcpAuthorize(new Request(
    `https://db-card.example/mcp/authorize?client_id=c1&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=abc&code_challenge_method=S256&state=client-state`
  ), env, ctx);
  const token = auth.headers.get('Set-Cookie')!.match(/^oauth_bind=([^;]+)/)![1];
  const googleState = new URL(auth.headers.get('Location')!).searchParams.get('state')!;
  return { token, googleState };
}

describe('MCP callback expires the browser-binding cookie after a successful login', () => {
  it('redirects to the client with the code and clears oauth_bind with matching path/flags', async () => {
    const store: Record<string, string> = {};
    const env = makeEnv(store);
    const { token, googleState } = await startFlow(store, env);

    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ id_token: 'id' }), { status: 200 })) as any;

    const res = await handleMcpCallback(new Request(
      `https://db-card.example/mcp/callback?state=${googleState}&code=gcode`,
      { headers: { Cookie: `oauth_bind=${token}` } }
    ), env, ctx);

    expect(res.status).toBe(302);
    const dest = new URL(res.headers.get('Location')!);
    expect(dest.origin + dest.pathname).toBe(REDIRECT);
    expect(dest.searchParams.get('code')).toBeTruthy();
    expect(dest.searchParams.get('state')).toBe('client-state');
    expect(dest.searchParams.get('iss')).toBe('https://db-card.example');
    expect(res.headers.get('Cache-Control')).toBe('no-store');

    // Same path as production: index.ts wraps the response with addMinimalSecurityHeaders
    expect(addMinimalSecurityHeaders(res).headers.getSetCookie()).toEqual([
      'oauth_bind=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/mcp/callback; Secure'
    ]);
  });

  it('does not issue a code or clear anything when the binding does not match', async () => {
    const store: Record<string, string> = {};
    const env = makeEnv(store);
    const { googleState } = await startFlow(store, env);

    const res = await handleMcpCallback(new Request(
      `https://db-card.example/mcp/callback?state=${googleState}&code=gcode`,
      { headers: { Cookie: 'oauth_bind=wrong' } }
    ), env, ctx);

    expect(res.status).toBe(400);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(Object.keys(store).some(k => k.startsWith('mcp_auth_code:'))).toBe(false);
  });
});
