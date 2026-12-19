import { describe, expect, it } from 'vitest';
import { resolveExtractFlags, shouldSample } from '../src/handlers/user/received-cards/extract-flags';
import type { Env } from '../src/types';

describe('extract flags', () => {
  it('defaults and safely handles unknown or unavailable modes', () => {
    expect(resolveExtractFlags({} as Env).mode).toBe('gemini');
    expect(resolveExtractFlags({ EXTRACT_MODE: 'gemini' } as Env).mode).toBe('gemini');
    expect(resolveExtractFlags({ EXTRACT_MODE: 'clairic_shadow', AI: {} as Ai } as Env).mode).toBe('clairic_shadow');
    expect(resolveExtractFlags({ EXTRACT_MODE: 'bad' } as Env).mode).toBe('gemini');
    expect(resolveExtractFlags({ EXTRACT_MODE: 'clairic', AI: undefined } as Env).mode).toBe('gemini');
  });
  it('samples stably and clamps rates', () => {
    const flags = resolveExtractFlags({ CLAIRIC_SAMPLE_RATE: '0.5' } as Env);
    expect(shouldSample(flags, 'same-key')).toBe(shouldSample(flags, 'same-key'));
    expect(shouldSample({ ...flags, clairicSampleRate: 1 }, 'x')).toBe(true);
  });
});
