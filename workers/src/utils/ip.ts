// IP Extraction Utility
// Based on BDD Scenario 11: IP Extraction Priority

/**
 * Extract client IP from request headers
 * Priority: CF-Connecting-IP > X-Forwarded-For (first) > "unknown"
 *
 * @param request - Incoming request object
 * @returns Client IP address or "unknown"
 */
export function getClientIP(request: Request): string {
  // Priority 1: Cloudflare's CF-Connecting-IP header
  const cfIP = request.headers.get('CF-Connecting-IP');
  if (cfIP) {
    return cfIP;
  }

  // Priority 2: X-Forwarded-For header (take first IP)
  const xForwardedFor = request.headers.get('X-Forwarded-For');
  if (xForwardedFor) {
    const firstIP = xForwardedFor.split(',')[0].trim();
    if (firstIP) {
      return firstIP;
    }
  }

  // Fallback: unknown
  return 'unknown';
}

/**
 * Key to use when rate limiting by client IP.
 * IPv4 is used as is. IPv6 is reduced to its /64 prefix: one subscriber typically controls a whole
 * /64, so keying on the full address would let a client rotate through 2^64 addresses.
 * IPv4-mapped IPv6 (::ffff:a.b.c.d) is treated as the IPv4 address.
 */
export function rateLimitKeyForIp(ip: string): string {
  if (!ip.includes(':')) return ip;

  const mapped = ip.toLowerCase().match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return mapped[1];

  const halves = ip.toLowerCase().split('::');
  if (halves.length > 2) return ip; // malformed
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 0) return ip; // malformed

  const hextets = halves.length === 1 ? head : [...head, ...Array(missing).fill('0'), ...tail];
  if (!hextets.every(h => /^[0-9a-f]{1,4}$/.test(h))) return ip;

  return hextets.slice(0, 4).map(h => h.padStart(4, '0')).join(':') + '::/64';
}
