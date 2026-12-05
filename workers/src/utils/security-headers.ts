// Security headers applied to Worker responses

/**
 * Generate cryptographic nonce for CSP
 */
export function generateNonce(): string {
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  return btoa(String.fromCharCode(...array));
}

/**
 * Add security headers to HTML responses
 * Includes CSP, X-Content-Type-Options, X-Frame-Options, etc.
 */
export function addSecurityHeaders(response: Response, nonce: string): Response {
  const headers = new Headers(response.headers);

  // Content Security Policy: inline <script>/<style> need this request's nonce (src/index.ts adds it
  // to served pages); no 'unsafe-inline', so style="…" attributes and inline handlers are blocked.
  headers.set('Content-Security-Policy',
    "default-src 'self'; " +
    `script-src 'self' 'nonce-${nonce}' cdn.tailwindcss.com cdn.jsdelivr.net static.cloudflareinsights.com; ` +
    `style-src 'self' 'nonce-${nonce}' fonts.googleapis.com cdn.tailwindcss.com; ` +
    "font-src 'self' fonts.gstatic.com; " +
    "img-src 'self' data: https://cdn.jsdelivr.net https://static.cloudflareinsights.com https://*.googleusercontent.com https://*.r2.cloudflarestorage.com https://www.gstatic.com; " +
    "connect-src 'self' https://oauth2.googleapis.com https://www.googleapis.com accounts.google.com cloudflareinsights.com; " +
    // browser-image-compression runs in a Worker created from a blob: URL
    "worker-src 'self' blob:; " +
    "object-src 'none'; " +
    "base-uri 'self'; " +
    "form-action 'self'; " +
    "frame-ancestors 'none'; " +
    "report-uri /api/csp-report"
  );

  // Additional security headers
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('X-XSS-Protection', '1; mode=block');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  
  // HSTS (Strict-Transport-Security) - Force HTTPS for 1 year
  headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  
  // Permissions Policy - Disable unnecessary browser features
  headers.set('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  
  // Spectre vulnerability mitigation
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');

  // Set-Cookie: `new Headers(response.headers)` already keeps every Set-Cookie entry separately.
  // Do NOT re-set it from get('Set-Cookie') — that joins multiple cookies into one invalid header.

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

/**
 * Add minimal security headers to non-HTML responses
 * Includes only Permissions-Policy header required by OWASP ZAP
 */
export function addMinimalSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);

  // Permissions Policy - Required for all responses
  headers.set('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');

  // Set-Cookie: `new Headers(response.headers)` already keeps every Set-Cookie entry separately.
  // Do NOT re-set it from get('Set-Cookie') — that joins multiple cookies into one invalid header.

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}
