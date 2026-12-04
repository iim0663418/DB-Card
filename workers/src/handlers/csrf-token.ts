// GET /api/csrf-token
// Lets a client with a live session (re)obtain its CSRF token, e.g. in a new tab
// (sessionStorage is per-tab) or after the stored token was lost.
// Safe: it is a same-origin read of a value bound to the caller's own session cookie;
// cross-site pages cannot read the response. Existing token is reused (no rotation)
// so other tabs keep working.

import type { Env } from '../types';
import { generateCsrfToken, storeCsrfToken } from '../utils/csrf';

function parseCookies(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key) out[key] = rest.join('=');
  }
  return out;
}

async function resolveSessionToken(cookies: Record<string, string>, env: Env): Promise<string | null> {
  const userToken = cookies['auth_token'];
  if (userToken && await env.KV.get(`oauth_session:${userToken}`)) {
    return userToken;
  }

  const adminToken = cookies['admin_token'];
  if (adminToken) {
    const [passkey, setup] = await Promise.all([
      env.KV.get(`passkey_session:${adminToken}`),
      env.KV.get(`setup_token_session:${adminToken}`)
    ]);
    if (passkey || setup) return adminToken;
  }

  return null;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    }
  });
}

export async function handleCsrfToken(request: Request, env: Env): Promise<Response> {
  const cookieHeader = request.headers.get('Cookie');
  if (!cookieHeader) {
    return json({ success: false, error: { code: 'unauthorized', message: 'Missing session' } }, 401);
  }

  const sessionToken = await resolveSessionToken(parseCookies(cookieHeader), env);
  if (!sessionToken) {
    return json({ success: false, error: { code: 'unauthorized', message: 'Invalid or expired session' } }, 401);
  }

  let token = await env.KV.get(`csrf_token:${sessionToken}`);
  if (!token) {
    token = generateCsrfToken();
    await storeCsrfToken(sessionToken, token, env);
  }

  return json({ success: true, data: { token } }, 200);
}
