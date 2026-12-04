import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Env } from '../src/types';

const jwtVerifyMock = vi.fn();
vi.mock('jose', () => ({
  jwtVerify: (...a: unknown[]) => jwtVerifyMock(...a),
  createLocalJWKSet: () => ({})
}));
vi.mock('../src/utils/jwks-manager', () => ({ getJWKS: async () => ({ keys: [] }) }));

import { validateIDToken } from '../src/utils/oidc-validator';

const CLIENT_ID = 'client-id';

function env(nonceStore: Record<string, string>): Env {
  return {
    GOOGLE_CLIENT_ID: CLIENT_ID,
    KV: {
      get: async (k: string) => nonceStore[k] ?? null,
      delete: async (k: string) => { delete nonceStore[k]; }
    } as any
  } as Env;
}

function claims(over: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: '1',
    email: 'user@example.test', email_verified: true, name: 'U', picture: '',
    iat: now, exp: now + 3600, nonce: 'n1', ...over
  };
}

describe('validateIDToken — nonce binding and email_verified', () => {
  beforeEach(() => jwtVerifyMock.mockReset());

  it('accepts a matching nonce, consumes it, and returns claims', async () => {
    const store = { 'oauth_nonce:n1': '1' };
    jwtVerifyMock.mockResolvedValue({ payload: claims() });
    const p = await validateIDToken('t', env(store), 'n1');
    expect(p.email).toBe('user@example.test');
    expect(store['oauth_nonce:n1']).toBeUndefined();
  });

  it('rejects a token without nonce claim', async () => {
    jwtVerifyMock.mockResolvedValue({ payload: claims({ nonce: undefined }) });
    await expect(validateIDToken('t', env({}), 'n1')).rejects.toThrow('Missing nonce');
  });

  it('rejects when expected nonce is not provided (state without nonce)', async () => {
    jwtVerifyMock.mockResolvedValue({ payload: claims() });
    await expect(validateIDToken('t', env({ 'oauth_nonce:n1': '1' }), undefined)).rejects.toThrow('Missing expected nonce');
  });

  it('rejects a nonce that differs from the one bound to the state', async () => {
    jwtVerifyMock.mockResolvedValue({ payload: claims({ nonce: 'other' }) });
    await expect(validateIDToken('t', env({ 'oauth_nonce:other': '1', 'oauth_nonce:n1': '1' }), 'n1')).rejects.toThrow('Nonce mismatch');
  });

  it('rejects a replayed (already consumed) nonce', async () => {
    jwtVerifyMock.mockResolvedValue({ payload: claims() });
    await expect(validateIDToken('t', env({}), 'n1')).rejects.toThrow('Invalid nonce');
  });

  it('rejects unverified email', async () => {
    jwtVerifyMock.mockResolvedValue({ payload: claims({ email_verified: false }) });
    await expect(validateIDToken('t', env({ 'oauth_nonce:n1': '1' }), 'n1')).rejects.toThrow('Email not verified');
  });
});
