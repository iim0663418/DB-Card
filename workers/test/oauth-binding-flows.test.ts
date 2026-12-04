import { describe, it, expect } from 'vitest';
import { handleOAuthInit } from '../src/handlers/oauth-init';
import { handleMcpAuthorize, handleMcpCallback } from '../src/handlers/mcp/oauth-authorize';
import type { Env } from '../src/types';

function makeEnv(store: Record<string, string>): Env {
  return {
    GOOGLE_CLIENT_ID: 'gid',
    WORKER_URL: 'https://db-card.example',
    // RATE_LIMITER intentionally absent: init fails open, authorize is mocked below
    RATE_LIMITER: {
      idFromName: () => ({}),
      get: () => ({ checkAndIncrement: async () => ({ allowed: true }) })
    } as any,
    KV: {
      get: async (k: string) => store[k] ?? null,
      put: async (k: string, v: string) => { store[k] = v; },
      delete: async (k: string) => { delete store[k]; }
    } as any,
    DB: { prepare: () => ({ bind: () => ({ run: async () => ({}) }) }) } as any
  } as unknown as Env;
}
const ctx = { waitUntil: () => {} } as unknown as ExecutionContext;

describe('OAuth init sets a browser binding', () => {
  it('sets an HttpOnly cookie and stores only its hash in the state', async () => {
    const store: Record<string, string> = {};
    const res = await handleOAuthInit(
      new Request('https://db-card.example/api/oauth/init', { method: 'POST', headers: { 'User-Agent': 'Mozilla/5.0' } }),
      makeEnv(store)
    );
    expect(res.status).toBe(200);

    const setCookie = res.headers.get('Set-Cookie')!;
    expect(setCookie).toMatch(/^oauth_bind=[^;]+; HttpOnly; SameSite=Lax; Max-Age=600; Path=\/oauth\/callback; Secure$/);
    const token = setCookie.match(/^oauth_bind=([^;]+)/)![1];

    const { state } = await res.json() as { state: string };
    const stored = JSON.parse(store[`oauth_state:${state}`]);
    expect(stored.bindingHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(token);
  });
});

describe('MCP authorize/callback browser binding', () => {
  it('authorize sets the cookie; callback rejects a different browser', async () => {
    const store: Record<string, string> = {
      'mcp_client:c1': JSON.stringify({
        client_id: 'c1', client_name: 'x', redirect_uris: ['http://localhost:9999/cb'],
        grant_types: [], token_endpoint_auth_method: 'none'
      })
    };
    const env = makeEnv(store);

    const auth = await handleMcpAuthorize(new Request(
      'https://db-card.example/mcp/authorize?client_id=c1&redirect_uri=' + encodeURIComponent('http://localhost:9999/cb') +
      '&code_challenge=abc&code_challenge_method=S256&state=cs'
    ), env, ctx);
    expect(auth.status).toBe(302);
    const setCookie = auth.headers.get('Set-Cookie')!;
    expect(setCookie).toContain('Path=/mcp/callback');
    expect(setCookie).toContain('HttpOnly');
    const token = setCookie.match(/^oauth_bind=([^;]+)/)![1];

    const googleState = new URL(auth.headers.get('Location')!).searchParams.get('state')!;
    const key = `mcp_auth_state:${googleState}`;
    const saved = store[key];
    expect(JSON.parse(saved).binding_hash).toMatch(/^[0-9a-f]{64}$/);

    // Attacker-initiated state delivered to a victim browser (no / wrong cookie) is refused
    const victim = await handleMcpCallback(
      new Request(`https://db-card.example/mcp/callback?state=${googleState}&code=gcode`, { headers: { Cookie: 'oauth_bind=wrong' } }),
      env, ctx
    );
    expect(victim.status).toBe(400);
    expect(store[key]).toBeUndefined(); // state was consumed, cannot be retried

    // Same state with the right cookie would have passed the binding check
    store[key] = saved;
    const genuine = await handleMcpCallback(
      new Request(`https://db-card.example/mcp/callback?state=${googleState}&error=access_denied`, { headers: { Cookie: `oauth_bind=${token}` } }),
      env, ctx
    );
    expect(genuine.status).toBe(302);
    expect(genuine.headers.get('Location')).toContain('error=access_denied');
    // A failed MCP login also expires the one-time binding cookie
    expect(genuine.headers.getSetCookie()).toEqual([
      'oauth_bind=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/mcp/callback; Secure'
    ]);
  });
});
