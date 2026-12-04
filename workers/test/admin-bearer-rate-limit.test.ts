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

  it('a burst of concurrent attempts is gated atomically: exactly 5 failures are recorded, the rest are blocked', async () => {
    const stub = (workerEnv as any).RATE_LIMITER.get((workerEnv as any).RATE_LIMITER.idFromName(`burst-${crypto.randomUUID()}`));
    const results = await Promise.all(
      Array.from({ length: 60 }, () => stub.recordAttempt('admin_bearer_fail', 'x', 900_000, 5, false))
    );
    expect(results.filter(r => !r.blocked)).toHaveLength(5); // check-then-record would let all 60 through
    expect(results.filter(r => r.blocked)).toHaveLength(55);
  });

  it('successful attempts are never recorded, even in a concurrent burst', async () => {
    const stub = (workerEnv as any).RATE_LIMITER.get((workerEnv as any).RATE_LIMITER.idFromName(`ok-${crypto.randomUUID()}`));
    const results = await Promise.all(
      Array.from({ length: 40 }, () => stub.recordAttempt('admin_bearer_fail', 'x', 900_000, 5, true))
    );
    expect(results.every(r => !r.blocked)).toBe(true);
  });

  it('IPv6 clients share one budget per /64, so rotating addresses inside a prefix does not help', async () => {
    const env = makeEnv(); const prefix = `2001:db8:${octet().toString(16)}:${octet().toString(16)}`;
    for (let i = 0; i < 5; i++) await verifySetupToken(bearer(WRONG, `${prefix}::${i + 1}`), env);
    expect(await verifySetupToken(bearer(TOKEN, `${prefix}:aaaa:bbbb:cccc:dddd`), env)).toBeNull();
    // a different /64 is unaffected
    expect(await verifySetupToken(bearer(TOKEN, `2001:db8:${octet().toString(16)}:ffff::1`), env)).toBe('__setup_token__');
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
    const broken = { idFromName: () => ({}), get: () => ({ recordAttempt: async () => { throw new Error('do down'); } }) };
    const env = makeEnv(broken); const ip = newIp();
    expect(await verifySetupToken(bearer(TOKEN, ip), env)).toBe('__setup_token__');
    expect(await verifySetupToken(bearer(WRONG, ip), env)).toBeNull();
  });
});
