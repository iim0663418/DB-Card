import { describe, it, expect } from 'vitest';
import { env as workerEnv } from 'cloudflare:workers';
import { verifySetupToken } from '../src/middleware/auth';
import type { Env } from '../src/types';

const TOKEN = 'setup-token-value-0123456789abcdef';
const WRONG = 'wrong-token-wrong-token-wrong-tokn';

/** Real Durable Object for the limiter; fake KV/DB so only the Bearer path is exercised. */
function makeEnv(rateLimiter: unknown = (workerEnv as any).RATE_LIMITER): Env {
  return {
    SETUP_TOKEN: TOKEN,
    RATE_LIMITER: rateLimiter,
    KV: { get: async () => null } as any,
    DB: { prepare: () => ({ first: async () => null }) } as any
  } as unknown as Env;
}

const octet = () => Math.floor(Math.random() * 250) + 1;
// Unique per test: the limiter state lives in a Durable Object keyed by IP
const newIp = () => `198.51.${octet()}.${octet()}`;
const bearer = (token: string, ip: string) =>
  new Request('https://x.test/api/admin/cards', { headers: { Authorization: `Bearer ${token}`, 'CF-Connecting-IP': ip } });

describe('Bearer SETUP_TOKEN brute-force protection', () => {
  it('blocks an IP after 5 failed attempts, even for the correct token', async () => {
    const env = makeEnv(); const ip = newIp();
    for (let i = 0; i < 5; i++) {
      expect(await verifySetupToken(bearer(WRONG, ip), env)).toBeNull();
    }
    // Locked out: the correct token is refused too
    expect(await verifySetupToken(bearer(TOKEN, ip), env)).toBeNull();
  });

  it('only failures count: many successful Bearer calls never lock the IP', async () => {
    const env = makeEnv(); const ip = newIp();
    for (let i = 0; i < 15; i++) {
      expect(await verifySetupToken(bearer(TOKEN, ip), env)).toBe('__setup_token__');
    }
  });

  it('a few failures followed by the right token still works (under the limit)', async () => {
    const env = makeEnv(); const ip = newIp();
    for (let i = 0; i < 4; i++) await verifySetupToken(bearer(WRONG, ip), env);
    expect(await verifySetupToken(bearer(TOKEN, ip), env)).toBe('__setup_token__');
  });

  it('limits are per IP: one IP being blocked does not affect another', async () => {
    const env = makeEnv(); const attacker = newIp(); const admin = newIp();
    for (let i = 0; i < 5; i++) await verifySetupToken(bearer(WRONG, attacker), env);
    expect(await verifySetupToken(bearer(TOKEN, attacker), env)).toBeNull();
    expect(await verifySetupToken(bearer(TOKEN, admin), env)).toBe('__setup_token__');
  });

  it('concurrent guesses cannot race past the limit', async () => {
    const env = makeEnv(); const ip = newIp();
    await Promise.all(Array.from({ length: 30 }, () => verifySetupToken(bearer(WRONG, ip), env)));
    expect(await verifySetupToken(bearer(TOKEN, ip), env)).toBeNull();
  });

  it('does not count or block session-cookie authentication', async () => {
    const env = makeEnv(); const ip = newIp();
    (env.KV as any).get = async (k: string) => (k === 'passkey_session:abc' ? 'admin@example.test' : null);
    for (let i = 0; i < 10; i++) {
      const req = new Request('https://x.test/api/admin/cards', { headers: { Cookie: 'admin_token=abc', 'CF-Connecting-IP': ip } });
      expect(await verifySetupToken(req, env)).toBe('admin@example.test');
    }
  });

  it('fails open (token still compared) when the limiter is unavailable', async () => {
    const broken = { idFromName: () => ({}), get: () => ({ peekRateLimit: async () => { throw new Error('do down'); }, checkAndIncrement: async () => { throw new Error('do down'); } }) };
    const env = makeEnv(broken); const ip = newIp();
    expect(await verifySetupToken(bearer(TOKEN, ip), env)).toBe('__setup_token__');
    expect(await verifySetupToken(bearer(WRONG, ip), env)).toBeNull();
  });
});
