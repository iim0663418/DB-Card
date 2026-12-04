import { describe, it, expect } from 'vitest';
import { rateLimitKeyForIp } from '../src/utils/ip';

describe('rateLimitKeyForIp', () => {
  it('leaves IPv4 and unknown unchanged', () => {
    expect(rateLimitKeyForIp('203.0.113.7')).toBe('203.0.113.7');
    expect(rateLimitKeyForIp('unknown')).toBe('unknown');
  });

  it('reduces IPv6 to its /64 prefix regardless of the host part or notation', () => {
    const k = '2001:0db8:0000:0042::/64';
    expect(rateLimitKeyForIp('2001:db8:0:42::1')).toBe(k);
    expect(rateLimitKeyForIp('2001:db8:0:42:aaaa:bbbb:cccc:dddd')).toBe(k);
    expect(rateLimitKeyForIp('2001:DB8:0:42:0:0:0:9')).toBe(k);
    expect(rateLimitKeyForIp('2001:db8:0:43::1')).not.toBe(k);
  });

  it('expands :: correctly at the start, middle and end', () => {
    expect(rateLimitKeyForIp('::1')).toBe('0000:0000:0000:0000::/64');
    expect(rateLimitKeyForIp('fe80::1')).toBe('fe80:0000:0000:0000::/64');
    expect(rateLimitKeyForIp('2001:db8:1:2:3::')).toBe('2001:0db8:0001:0002::/64');
  });

  it('treats IPv4-mapped IPv6 as the IPv4 address', () => {
    expect(rateLimitKeyForIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
  });

  it('returns malformed input unchanged instead of throwing', () => {
    for (const bad of ['1::2::3', '1:2:3', 'gggg::1', '1:2:3:4:5:6:7:8:9']) {
      expect(rateLimitKeyForIp(bad)).toBe(bad);
    }
  });
});
