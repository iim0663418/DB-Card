// CSRF Protection Middleware
// Validates CSRF tokens for state-changing requests (POST/PUT/DELETE)
// Note: This middleware runs BEFORE authentication (industry standard)

import type { Env } from '../types';
import { errorResponse } from '../utils/response';

/**
 * CSRF middleware that validates tokens for state-changing requests
 * @param request - The incoming request
 * @param env - Cloudflare environment bindings
 * @returns null if validation passes, Response if validation fails
 */
export async function csrfMiddleware(request: Request, env: Env): Promise<Response | null> {
  const method = request.method;

  // Skip CSRF check for GET requests (safe methods)
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return null;
  }

  // Extract CSRF token from X-CSRF-Token header
  const csrfToken = request.headers.get('X-CSRF-Token');
  if (!csrfToken) {
    return errorResponse('csrf_token_missing', 'CSRF token is required', 403, request);
  }

  // Extract session token from cookie (for KV lookup only, not for auth)
  const cookieHeader = request.headers.get('Cookie');
  if (!cookieHeader) {
    // No cookie means no session, but we still need to check CSRF token exists
    // Let auth middleware handle the authentication failure
    return null;
  }

  const cookies = cookieHeader.split(';').reduce((acc, cookie) => {
    const trimmed = cookie.trim();
    const [key, ...valueParts] = trimmed.split('=');
    const value = valueParts.join('=');
    if (key) acc[key] = value || '';
    return acc;
  }, {} as Record<string, string>);

  // Select session token based on request path
  const url = new URL(request.url);
  const isAdminPath = url.pathname.startsWith('/api/admin');
  const sessionToken = isAdminPath
    ? (cookies['admin_token'] || cookies['auth_token'])
    : (cookies['auth_token'] || cookies['admin_token']);

  if (!sessionToken) {
    // No session token, let auth middleware handle it
    return null;
  }

  // Validate CSRF token against stored value
  const storedToken = await env.KV.get(`csrf_token:${sessionToken}`);
  if (!storedToken) {
    // No stored CSRF token. Every login path stores one alongside the session
    // (same TTL), so this is only legitimate when the session itself is gone —
    // in that case auth middleware answers 401. If the session is still valid
    // but its CSRF token is missing, fail closed instead of accepting any header value.
    if (await sessionExists(env, sessionToken)) {
      return errorResponse('csrf_token_invalid', 'CSRF token expired or unavailable', 403, request);
    }
    return null;
  }

  // Timing-safe comparison
  try {
    const encoder = new TextEncoder();
    const tokenBuffer = encoder.encode(csrfToken);
    const storedBuffer = encoder.encode(storedToken);

    if (tokenBuffer.length !== storedBuffer.length) {
      return errorResponse('csrf_token_invalid', 'Invalid CSRF token', 403, request);
    }

    const isValid = await crypto.subtle.timingSafeEqual(tokenBuffer, storedBuffer);
    if (!isValid) {
      return errorResponse('csrf_token_invalid', 'Invalid CSRF token', 403, request);
    }
  } catch (_error) {
    // Fallback to constant-time comparison
    const isValid = constantTimeEqual(csrfToken, storedToken);
    if (!isValid) {
      return errorResponse('csrf_token_invalid', 'Invalid CSRF token', 403, request);
    }
  }

  // CSRF validation passed, continue to auth middleware
  return null;
}

/**
 * Check whether the cookie value maps to a live session (admin passkey/setup-token or user OAuth).
 */
async function sessionExists(env: Env, sessionToken: string): Promise<boolean> {
  const [passkey, setup, oauth] = await Promise.all([
    env.KV.get(`passkey_session:${sessionToken}`),
    env.KV.get(`setup_token_session:${sessionToken}`),
    env.KV.get(`oauth_session:${sessionToken}`)
  ]);
  return Boolean(passkey || setup || oauth);
}

/**
 * Fallback constant-time comparison
 */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }

  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return result === 0;
}
