import { describe, it, expect } from 'vitest';
import { createOAuthBinding, buildBindingCookie, buildClearBindingCookie, verifyOAuthBinding, withBindingCleared } from '../src/utils/oauth-binding';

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

  it('the clearing cookie targets exactly the cookie that was set (same name, path, flags)', () => {
    for (const url of ['https://db-card.example/x', 'http://localhost:8787/x']) {
      const set = buildBindingCookie('tok', url, '/oauth/callback').split('; ');
      const clear = buildClearBindingCookie(url, '/oauth/callback').split('; ');
      expect(clear[0]).toBe('oauth_bind=');
      expect(clear).toContain('Max-Age=0');
      for (const attr of set.filter(a => !a.startsWith('oauth_bind=') && !a.startsWith('Max-Age='))) {
        expect(clear).toContain(attr); // Path / HttpOnly / SameSite / Secure must match or the browser keeps the old cookie
      }
    }
  });

  it('withBindingCleared appends the clearing cookie to an immutable Response.redirect() and keeps existing cookies', () => {
    const redirect = Response.redirect('https://x.test/next', 302); // immutable headers
    const out = withBindingCleared(redirect, 'https://x.test/oauth/callback', '/oauth/callback');
    expect(out.status).toBe(302);
    expect(out.headers.get('Location')).toBe('https://x.test/next');
    expect(out.headers.getSetCookie()).toEqual(['oauth_bind=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/oauth/callback; Secure']);

    const withSession = new Response(null, { status: 302, headers: [['Set-Cookie', 'auth_token=a; Path=/']] as any });
    const both = withBindingCleared(withSession, 'https://x.test/oauth/callback', '/oauth/callback').headers.getSetCookie();
    expect(both).toHaveLength(2);
    expect(both[0]).toBe('auth_token=a; Path=/');
  });
});
