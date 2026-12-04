import { describe, it, expect } from 'vitest';
import { verifySetupToken } from '../src/middleware/auth';
import type { Env } from '../src/types';

const TOKEN = 'setup-token-value-0123456789abcdef';

function makeEnv(opts: { kv?: Record<string, string>; passkeyAdmin?: boolean; dbThrows?: boolean }): Env {
  const kv = opts.kv ?? {};
  return {
    SETUP_TOKEN: TOKEN,
    KV: { get: async (k: string) => kv[k] ?? null } as any,
    DB: {
      prepare: () => ({
        first: async () => {
          if (opts.dbThrows) throw new Error('db down');
          return opts.passkeyAdmin ? { found: 1 } : null;
        }
      })
    } as any
  } as Env;
}

const bearer = (t: string) => new Request('https://x.test/api/admin/cards', { headers: { Authorization: `Bearer ${t}` } });
const cookie = (c: string) => new Request('https://x.test/api/admin/cards', { headers: { Cookie: `admin_token=${c}` } });

describe('verifySetupToken — raw SETUP_TOKEN vs Passkey enforcement', () => {
  it('accepts raw Bearer token while no admin has Passkey enabled', async () => {
    expect(await verifySetupToken(bearer(TOKEN), makeEnv({}))).toBe('__setup_token__');
  });

  it('accepts raw cookie token while no admin has Passkey enabled', async () => {
    expect(await verifySetupToken(cookie(TOKEN), makeEnv({}))).toBe('__setup_token__');
  });

  it('rejects raw Bearer token once any admin has Passkey enabled', async () => {
    expect(await verifySetupToken(bearer(TOKEN), makeEnv({ passkeyAdmin: true }))).toBeNull();
  });

  it('rejects raw cookie token once any admin has Passkey enabled', async () => {
    expect(await verifySetupToken(cookie(TOKEN), makeEnv({ passkeyAdmin: true }))).toBeNull();
  });

  it('fails closed when the enforcement check errors', async () => {
    expect(await verifySetupToken(bearer(TOKEN), makeEnv({ dbThrows: true }))).toBeNull();
  });

  it('still accepts a Passkey session even when Passkey is enforced', async () => {
    const env = makeEnv({ passkeyAdmin: true, kv: { 'passkey_session:abc': 'admin@example.test' } });
    expect(await verifySetupToken(cookie('abc'), env)).toBe('admin@example.test');
  });

  it('still accepts a setup_token session (non-Passkey admin login) when another admin enforces Passkey', async () => {
    const env = makeEnv({ passkeyAdmin: true, kv: { 'setup_token_session:def': 'other@example.test' } });
    expect(await verifySetupToken(cookie('def'), env)).toBe('other@example.test');
  });

  it('rejects wrong tokens regardless', async () => {
    expect(await verifySetupToken(bearer('wrong-token-wrong-token-wrong-tokn'), makeEnv({}))).toBeNull();
  });
});
