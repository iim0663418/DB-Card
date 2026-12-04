import { describe, it, expect } from 'vitest';
import { createOAuthBinding, buildBindingCookie, verifyOAuthBinding } from '../src/utils/oauth-binding';

const req = (cookie?: string) => new Request('https://x.test/oauth/callback', { headers: cookie ? { Cookie: cookie } : {} });

describe('oauth-binding', () => {
  it('verifies a request carrying the cookie created for the state', async () => {
    const b = await createOAuthBinding();
    expect(await verifyOAuthBinding(req(`oauth_bind=${b.token}`), b.hash)).toBe(true);
  });

  it('is found among other cookies', async () => {
    const b = await createOAuthBinding();
    expect(await verifyOAuthBinding(req(`a=1; oauth_bind=${b.token}; auth_token=z`), b.hash)).toBe(true);
  });

  it('rejects missing cookie, wrong cookie, and a state without binding', async () => {
    const a = await createOAuthBinding();
    const other = await createOAuthBinding();
    expect(await verifyOAuthBinding(req(), a.hash)).toBe(false);
    expect(await verifyOAuthBinding(req(`oauth_bind=${other.token}`), a.hash)).toBe(false);
    expect(await verifyOAuthBinding(req(`oauth_bind=${a.token}`), undefined)).toBe(false);
  });

  it('never stores the raw token in the state hash', async () => {
    const b = await createOAuthBinding();
    expect(b.hash).not.toContain(b.token);
    expect(b.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('builds an HttpOnly, SameSite=Lax, path-scoped cookie; Secure except on localhost', () => {
    const prod = buildBindingCookie('tok', 'https://db-card.example/api/oauth/init', '/oauth/callback');
    expect(prod).toContain('HttpOnly');
    expect(prod).toContain('SameSite=Lax');
    expect(prod).toContain('Path=/oauth/callback');
    expect(prod).toContain('Secure');
    expect(buildBindingCookie('tok', 'http://localhost:8787/api/oauth/init', '/oauth/callback')).not.toContain('Secure');
  });
});
