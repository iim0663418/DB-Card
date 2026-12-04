import { describe, it, expect } from 'vitest';
import { addMinimalSecurityHeaders, addSecurityHeaders, generateNonce } from '../src/utils/security-headers';

function withCookies(cookies: string[], init: ResponseInit = {}): Response {
  const headers = new Headers({ 'Content-Type': 'text/html' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response('<p>x</p>', { ...init, headers });
}

const A = 'auth_token=abc; HttpOnly; Secure; SameSite=Lax; Path=/';
const B = 'oauth_bind=; Max-Age=0; Path=/oauth/callback';

describe('security header helpers keep every Set-Cookie header separate', () => {
  it('addMinimalSecurityHeaders: two cookies stay two cookies', () => {
    const out = addMinimalSecurityHeaders(withCookies([A, B]));
    expect(out.headers.getSetCookie()).toEqual([A, B]);
    expect(out.headers.get('Permissions-Policy')).toContain('camera=()');
  });

  it('addSecurityHeaders: two cookies stay two cookies and CSP/nonce are applied', () => {
    const nonce = generateNonce();
    const out = addSecurityHeaders(withCookies([A, B]), nonce);
    expect(out.headers.getSetCookie()).toEqual([A, B]);
    expect(out.headers.get('Content-Security-Policy')).toContain(`'nonce-${nonce}'`);
    expect(out.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('a single cookie and a response without cookies still work', () => {
    expect(addMinimalSecurityHeaders(withCookies([A])).headers.getSetCookie()).toEqual([A]);
    expect(addMinimalSecurityHeaders(withCookies([])).headers.getSetCookie()).toEqual([]);
  });

  it('status, body and other headers are preserved', async () => {
    const out = addMinimalSecurityHeaders(withCookies([A], { status: 302, statusText: 'Found' }));
    expect(out.status).toBe(302);
    expect(out.headers.get('Content-Type')).toBe('text/html');
    expect(await out.text()).toBe('<p>x</p>');
  });
});
