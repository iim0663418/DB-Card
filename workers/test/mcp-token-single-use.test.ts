import { describe, it, expect, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import { handleMcpToken } from '../src/handlers/mcp/oauth-token';
import { generateCodeChallenge } from '../src/utils/pkce';
import type { Env } from '../src/types';

vi.mock('../src/utils/user-security', () => ({ isUserDisabled: async () => false }));

const ctx = { waitUntil: () => {} } as unknown as ExecutionContext;

/** In-memory KV + audit DB, real Durable Object for the atomic claim. */
function makeEnv(store: Record<string, string>, rateLimiter: unknown = (workerEnv as any).RATE_LIMITER) {
  const audit: string[] = [];
  const env = {
    JWT_SECRET: 'test-jwt-secret-32-chars-long!!!!!',
    RATE_LIMITER: rateLimiter,
    KV: {
      get: async (k: string) => store[k] ?? null,
      put: async (k: string, v: string) => { store[k] = v; },
      delete: async (k: string) => { delete store[k]; }
    } as any,
    DB: { prepare: () => ({ bind: (...a: any[]) => ({ run: async () => { audit.push(a[0]); return {}; } }) }) } as any
  } as unknown as Env;
  return { env, audit };
}

const refreshReq = (token: string, client = 'c1') => new Request('https://db-card.example/mcp/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': `203.0.113.${Math.floor(Math.random() * 200)}` },
  body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: token, client_id: client })
});

const record = (extra: Record<string, unknown> = {}) => JSON.stringify({
  client_id: 'c1', email: 'u@example.test', scope: 'received_cards:read', resource: 'https://db-card.example', ...extra
});

describe('MCP refresh token is single-use, even under concurrency', () => {
  it('N concurrent refreshes with the same token yield exactly one new token pair', async () => {
    const tok = `rt-${crypto.randomUUID()}`;
    const store = { [`mcp_refresh:${tok}`]: record({ family_id: 'fam1' }) };
    const { env } = makeEnv(store);

    const results = await Promise.all(Array.from({ length: 8 }, () => handleMcpToken(refreshReq(tok), env, ctx)));
    const ok = results.filter(r => r.status === 200);
    expect(ok).toHaveLength(1);
    expect(results.filter(r => r.status === 400)).toHaveLength(7);

    // Duplicate use revoked the family, so even the winner's new refresh token is dead
    const newToken = (await ok[0].json() as any).refresh_token;
    expect((await handleMcpToken(refreshReq(newToken), env, ctx)).status).toBe(400);
  });

  it('rotates normally and carries the family forward', async () => {
    const tok = `rt-${crypto.randomUUID()}`;
    const store: Record<string, string> = { [`mcp_refresh:${tok}`]: record({ family_id: 'fam2' }) };
    const { env } = makeEnv(store);

    const res = await handleMcpToken(refreshReq(tok), env, ctx);
    expect(res.status).toBe(200);
    const next = (await res.json() as any).refresh_token;
    expect(JSON.parse(store[`mcp_refresh:${next}`]).family_id).toBe('fam2');

    // the rotated token works once
    expect((await handleMcpToken(refreshReq(next), env, ctx)).status).toBe(200);
  });

  it('replaying an already-rotated token is detected and revokes the family', async () => {
    const tok = `rt-${crypto.randomUUID()}`;
    const store: Record<string, string> = { [`mcp_refresh:${tok}`]: record({ family_id: 'fam3' }) };
    const { env, audit } = makeEnv(store);

    const first = await handleMcpToken(refreshReq(tok), env, ctx);
    const next = (await first.json() as any).refresh_token;

    const replay = await handleMcpToken(refreshReq(tok), env, ctx);
    expect(replay.status).toBe(400);
    expect(store['mcp_family_revoked:fam3']).toBe('1');
    expect(audit).toContain('mcp_refresh_reuse_detected');

    // the legitimate successor is now revoked too
    expect((await handleMcpToken(refreshReq(next), env, ctx)).status).toBe(400);
  });

  it('does not burn the token on a fixable client error (wrong client_id)', async () => {
    const tok = `rt-${crypto.randomUUID()}`;
    const { env } = makeEnv({ [`mcp_refresh:${tok}`]: record({ family_id: 'fam4' }) });

    expect((await handleMcpToken(refreshReq(tok, 'other'), env, ctx)).status).toBe(400);
    expect((await handleMcpToken(refreshReq(tok), env, ctx)).status).toBe(200);
  });

  it('accepts tokens issued before families existed', async () => {
    const tok = `rt-${crypto.randomUUID()}`;
    const store: Record<string, string> = { [`mcp_refresh:${tok}`]: record() };
    const { env } = makeEnv(store);

    const res = await handleMcpToken(refreshReq(tok), env, ctx);
    expect(res.status).toBe(200);
    const next = (await res.json() as any).refresh_token;
    expect(JSON.parse(store[`mcp_refresh:${next}`]).family_id).toBe(tok);
  });

  it('fails closed (503) when the atomic claim is unavailable', async () => {
    const tok = `rt-${crypto.randomUUID()}`;
    const broken = {
      idFromName: () => ({}),
      get: () => ({
        checkAndIncrement: async () => ({ allowed: true }),
        consumeOnce: async () => { throw new Error('do down'); }
      })
    };
    const { env } = makeEnv({ [`mcp_refresh:${tok}`]: record({ family_id: 'fam5' }) }, broken);

    expect((await handleMcpToken(refreshReq(tok), env, ctx)).status).toBe(503);
  });
});

describe('MCP authorization code is single-use, even under concurrency', () => {
  it('concurrent redemptions of one code yield tokens only once', async () => {
    const verifier = 'v'.repeat(64);
    const code = `code-${crypto.randomUUID()}`;
    const store: Record<string, string> = {
      [`mcp_auth_code:${code}`]: JSON.stringify({
        client_id: 'c1', email: 'u@example.test', scope: 'received_cards:read',
        code_challenge: await generateCodeChallenge(verifier),
        redirect_uri: 'http://localhost:9999/cb', resource: 'https://db-card.example'
      })
    };
    const { env } = makeEnv(store);
    const req = () => new Request('https://db-card.example/mcp/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': `198.51.100.${Math.floor(Math.random() * 200)}` },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: 'c1', redirect_uri: 'http://localhost:9999/cb', code_verifier: verifier })
    });

    const results = await Promise.all(Array.from({ length: 6 }, () => handleMcpToken(req(), env, ctx)));
    expect(results.filter(r => r.status === 200)).toHaveLength(1);
    expect(results.filter(r => r.status === 400)).toHaveLength(5);
  });
});
