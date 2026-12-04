// Authentication Middleware
// Provides timing-safe token verification for admin endpoints

import type { Env } from '../types';
import { getClientIP, rateLimitKeyForIp } from '../utils/ip';

/**
 * Verify SETUP_TOKEN from Cookie (preferred) or Authorization header (fallback)
 * Supports backward compatibility by checking both authentication methods
 *
 * BDD Scenarios:
 * - Scenario 1: Valid Cookie -> return true
 * - Scenario 2: Valid Authorization header -> return true
 * - Scenario 3: Missing both -> return false
 * - Scenario 4: Invalid token -> return false
 *
 * @param request - Incoming HTTP request
 * @param env - Worker environment bindings
 * @returns Promise<boolean> - true if token is valid
 */
/**
 * Verify admin authentication.
 * Returns the authenticated admin email, or null if not authenticated.
 */
export async function verifySetupToken(request: Request, env: Env): Promise<string | null> {
  const expectedToken = env.SETUP_TOKEN;

  if (!expectedToken) {
    console.error('SETUP_TOKEN not configured in environment');
    return null;
  }

  // Priority 1: Check HttpOnly Cookie (Phase 2)
  const cookieHeader = request.headers.get('Cookie');
  if (cookieHeader) {
    const cookies = parseCookies(cookieHeader);
    const tokenFromCookie = cookies['admin_token']; // Only admin_token, never auth_token

    if (tokenFromCookie) {
      // Check if it's a Passkey session (KV value = admin email)
      const passkeyEmail = await env.KV.get(`passkey_session:${tokenFromCookie}`);
      if (passkeyEmail) {
        return passkeyEmail;
      }

      // Check if it's a SETUP_TOKEN session (KV value = admin email)
      const setupEmail = await env.KV.get(`setup_token_session:${tokenFromCookie}`);
      if (setupEmail) {
        return setupEmail;
      }

      // No more fallbacks — only passkey sessions, setup_token sessions, or exact SETUP_TOKEN match
      // JWT tokens in auth_token are for user APIs only, never admin

      // Fallback: Check if cookie value equals SETUP_TOKEN (backward compatibility)
      const isValid = timingSafeEqual(tokenFromCookie, expectedToken);
      if (isValid) {
        if (await isRawTokenDisabled(env)) return null;
        return '__setup_token__'; // No specific email for raw token auth
      }
    }
  }

  // Priority 2: Fallback to Authorization header (backward compatibility)
  const authHeader = request.headers.get('Authorization');
  if (authHeader) {
    const parts = authHeader.split(' ');
    if (parts.length === 2 && parts[0] === 'Bearer') {
      const providedToken = parts[1];
      const ip = rateLimitKeyForIp(getClientIP(request));

      const isValid = timingSafeEqual(providedToken, expectedToken);

      // Brute-force protection. The limiter gates and records in ONE atomic call, so a burst of
      // concurrent guesses cannot all slip past a check made before any failure was recorded.
      // A blocked IP is refused even when the token is correct.
      if (await isBearerBlocked(env, ip, isValid)) {
        console.warn('[Auth] Bearer SETUP_TOKEN attempts blocked (too many failures)');
        return null;
      }

      if (isValid) {
        if (await isRawTokenDisabled(env)) return null;
        return '__setup_token__';
      }
    }
  }

  return null;
}

// Failed Bearer SETUP_TOKEN attempts per client (same budget as the admin login: 5 per 15 minutes).
// A client is an IPv4 address or an IPv6 /64. Counted in a Durable Object so concurrent guesses
// cannot race past the limit.
const BEARER_FAIL_DIMENSION = 'admin_bearer_fail';
const BEARER_FAIL_WINDOW_MS = 15 * 60 * 1000;
const BEARER_FAIL_LIMIT = 5;

/**
 * Gates this attempt and records it if it failed, atomically (see RateLimiterDO.recordAttempt).
 * Returns true when the caller is blocked.
 * The limiter fails open: if the Durable Object is unreachable the comparison result stands
 * (availability over lockout).
 */
async function isBearerBlocked(env: Env, ip: string, succeeded: boolean): Promise<boolean> {
  try {
    const stub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(`${BEARER_FAIL_DIMENSION}:${ip}`));
    const result = await (stub as any).recordAttempt(
      BEARER_FAIL_DIMENSION, ip, BEARER_FAIL_WINDOW_MS, BEARER_FAIL_LIMIT, succeeded
    );
    return Boolean(result.blocked);
  } catch (error) {
    console.error('[Auth] Bearer rate limit unavailable (fail-open):', error);
    return false;
  }
}

/**
 * The raw SETUP_TOKEN (Bearer header / raw cookie) carries no admin identity, so it cannot be
 * attributed to a specific admin. Once any active admin has enabled Passkey, the raw token must
 * stop working as a standalone credential (otherwise it bypasses Passkey enforcement).
 * Admins then authenticate only through sessions (Passkey login, or email+token login for
 * admins that have not enabled Passkey yet).
 *
 * Fails closed: if the check itself errors, the raw token is rejected.
 * Recovery: `wrangler d1 execute ... "UPDATE admin_users SET passkey_enabled = 0 WHERE username = '...'"`.
 */
async function isRawTokenDisabled(env: Env): Promise<boolean> {
  try {
    const row = await env.DB.prepare(
      'SELECT 1 AS found FROM admin_users WHERE is_active = 1 AND passkey_enabled = 1 LIMIT 1'
    ).first<{ found: number }>();
    if (row) {
      console.warn('[Auth] Raw SETUP_TOKEN rejected: Passkey is enabled for at least one admin');
      return true;
    }
    return false;
  } catch (error) {
    console.error('[Auth] Passkey enforcement check failed, rejecting raw SETUP_TOKEN:', error);
    return true;
  }
}

/**
 * Parse Cookie header into key-value pairs
 *
 * @param cookieHeader - Cookie header string
 * @returns Record of cookie name-value pairs
 */
function parseCookies(cookieHeader: string): Record<string, string> {
  return cookieHeader.split(';').reduce((acc, cookie) => {
    const trimmed = cookie.trim();
    const [key, ...valueParts] = trimmed.split('=');
    const value = valueParts.join('='); // Handle cookies with = in value
    if (key) {
      acc[key] = value || '';
    }
    return acc;
  }, {} as Record<string, string>);
}

/**
 * Timing-safe string comparison using crypto.subtle.timingSafeEqual
 * Falls back to constant-time comparison if not available
 *
 * @param a - First string to compare
 * @param b - Second string to compare
 * @returns boolean - true if strings are equal
 */
function timingSafeEqual(a: string, b: string): boolean {
  // Early length check (length is not secret)
  if (a.length !== b.length) {
    return false;
  }

  try {
    // Use Web Crypto API's timing-safe comparison
    const encoder = new TextEncoder();
    const aBuffer = encoder.encode(a);
    const bBuffer = encoder.encode(b);

    // crypto.subtle.timingSafeEqual is available in Cloudflare Workers
    return crypto.subtle.timingSafeEqual(aBuffer, bBuffer);
  } catch (_error) {
    // Fallback to constant-time comparison if crypto.subtle.timingSafeEqual is not available
    console.warn('crypto.subtle.timingSafeEqual not available, using fallback');
    return constantTimeEqual(a, b);
  }
}

/**
 * Fallback constant-time string comparison
 * Ensures comparison takes the same time regardless of where strings differ
 *
 * @param a - First string to compare
 * @param b - Second string to compare
 * @returns boolean - true if strings are equal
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
