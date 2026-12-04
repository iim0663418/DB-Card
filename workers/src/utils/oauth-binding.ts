/**
 * OAuth state ↔ browser binding (login CSRF protection)
 *
 * A state stored only server-side proves nothing about WHICH browser started the flow,
 * so an attacker could start a flow, complete it with their own Google account, and trick
 * a victim's browser into the callback. We bind the flow to the initiating browser:
 *   - at init: set an HttpOnly cookie with a random token; store SHA-256(token) in the state
 *   - at callback: the cookie must hash to the value stored in the state
 *
 * The cookie is SameSite=Lax so it is still sent on the top-level GET navigation back
 * from Google, scoped to the callback path, and cleared as soon as the callback has verified it.
 */

export const OAUTH_BINDING_COOKIE = 'oauth_bind';
const BINDING_TTL_SECONDS = 600; // same as state TTL

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

/** Create a binding: `token` goes into the cookie, `hash` goes into the stored state. */
export async function createOAuthBinding(): Promise<{ token: string; hash: string }> {
  const token = randomToken();
  return { token, hash: await sha256Hex(token) };
}

/** Build the Set-Cookie value for a binding, scoped to the callback path. */
export function buildBindingCookie(token: string, requestUrl: string, callbackPath: string): string {
  const isLocalhost = new URL(requestUrl).hostname === 'localhost';
  return [
    `${OAUTH_BINDING_COOKIE}=${token}`,
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${BINDING_TTL_SECONDS}`,
    `Path=${callbackPath}`,
    ...(isLocalhost ? [] : ['Secure'])
  ].join('; ');
}

/** Set-Cookie value that expires the binding cookie (same Path/flags as the one that set it). */
export function buildClearBindingCookie(requestUrl: string, callbackPath: string): string {
  const isLocalhost = new URL(requestUrl).hostname === 'localhost';
  return [
    `${OAUTH_BINDING_COOKIE}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    `Path=${callbackPath}`,
    ...(isLocalhost ? [] : ['Secure'])
  ].join('; ');
}

/**
 * Copy of `response` that also expires the binding cookie. Used once the binding has been
 * verified, whatever the outcome (success or failure), so the one-time cookie never lingers.
 * Response.redirect() headers are immutable, hence the copy.
 */
export function withBindingCleared(response: Response, requestUrl: string, callbackPath: string): Response {
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', buildClearBindingCookie(requestUrl, callbackPath));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('Cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=') || null;
  }
  return null;
}

/** True only if the request carries the cookie whose hash equals the one stored in the state. */
export async function verifyOAuthBinding(request: Request, expectedHash: string | undefined): Promise<boolean> {
  if (!expectedHash) return false; // state created without a binding (e.g. before deploy): fail closed
  const token = readCookie(request, OAUTH_BINDING_COOKIE);
  if (!token) return false;

  const actual = await sha256Hex(token);
  if (actual.length !== expectedHash.length) return false;

  let diff = 0;
  for (let i = 0; i < actual.length; i++) {
    diff |= actual.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  }
  return diff === 0;
}
