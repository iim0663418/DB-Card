import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:workers';

describe('RateLimiterDO.consumeOnce (real Durable Object)', () => {
  it('lets exactly one of many concurrent callers claim a key', async () => {
    const stub = (env as any).RATE_LIMITER.get((env as any).RATE_LIMITER.idFromName(`t-${crypto.randomUUID()}`));
    const results = await Promise.all(Array.from({ length: 25 }, () => stub.consumeOnce('refresh:abc', 60)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('keys are independent, and a claimed key stays claimed', async () => {
    const stub = (env as any).RATE_LIMITER.get((env as any).RATE_LIMITER.idFromName(`t-${crypto.randomUUID()}`));
    expect(await stub.consumeOnce('a', 60)).toBe(true);
    expect(await stub.consumeOnce('b', 60)).toBe(true);
    expect(await stub.consumeOnce('a', 60)).toBe(false);
  });
});
