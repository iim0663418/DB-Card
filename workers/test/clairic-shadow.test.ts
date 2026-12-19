import { afterEach, describe, expect, it, vi } from 'vitest';
import { runClairicShadow, getSpanCoverage } from '../src/handlers/user/received-cards/clairic-shadow';
import fixture from './fixtures/clairic-sample-output.json';
import type { Env } from '../src/types';

vi.mock('../src/middleware/oauth', () => ({ verifyOAuth: vi.fn(async () => ({ email: 'test@example.invalid' })) }));
vi.mock('../src/middleware/rate-limit', () => ({ checkAiExtractRateLimit: vi.fn(async () => null) }));
vi.mock('../src/utils/gemini-client', () => ({
  geminiGenerateContent: vi.fn(async () => new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text: JSON.stringify({
      full_name: 'SENTINEL_PERSON', organization: 'Example Co', personal_summary_status: 'card_only',
    }) }] } }],
  }), { status: 200, headers: { 'content-type': 'application/json' } })),
}));

describe('Clairic shadow', () => {
  afterEach(() => vi.restoreAllMocks());
  it('measures coverage over eligible fields only and handles no eligible fields', () => {
    expect(getSpanCoverage({ full_name: { hasSpan: true }, phone: { hasSpan: true }, email: { hasSpan: false } }))
      .toEqual({ spanCoverage: 2 / 3, spanEligibleCount: 3, spanHitCount: 2 });
    expect(getSpanCoverage({ full_name: { hasSpan: false }, phone: { hasSpan: false }, email: { hasSpan: false } }))
      .toEqual({ spanCoverage: 0, spanEligibleCount: 3, spanHitCount: 0 });
    expect(getSpanCoverage({ organization: { hasSpan: true } }))
      .toEqual({ spanCoverage: 0, spanEligibleCount: 0, spanHitCount: 0 });
  });
  it('logs only metrics, retaining passes and excluding sentinel PII', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const ai = { run: vi.fn().mockImplementation((model: string) => model === '@cf/mistralai/mistral-small-3.1-24b-instruct' ? { response: 'SENTINEL OCR TEXT' } : fixture) };
    await runClairicShadow({ AI: ai as unknown as Ai } as Env, { imageBase64: 'synthetic', mimeType: 'image/png' }, Date.now() + 5000);
    const output = log.mock.calls.map(c => String(c[0])).join('\n');
    expect(output).toContain('"passes":2');
    expect(output).toContain('"ocrChars":17');
    expect(output).not.toContain('SENTINEL_PERSON');
    expect(output).not.toContain('SENTINEL_PHONE');
  });
  it('falls back to Clairic without state when OCR fails', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const ai = { run: vi.fn().mockImplementation((model: string) => model === '@cf/mistralai/mistral-small-3.1-24b-instruct' ? Promise.reject(new Error('offline')) : fixture) };
    await runClairicShadow({ AI: ai as unknown as Ai } as Env, { imageBase64: 'synthetic', mimeType: 'image/png' }, Date.now() + 5000);
    const call = ai.run.mock.calls.find(([model]) => model === '@cf/cloudflare/clairic');
    expect(call).toBeDefined();
    expect((call![1] as Record<string, unknown>).state).toBeUndefined();
    expect(log.mock.calls.map(c => String(c[0])).join('\n')).toContain('"ocrChars":0');
    expect(log.mock.calls.map(c => String(c[0])).join('\n')).not.toContain('SENTINEL OCR TEXT');
  });
  it('returns a response deep-equal to Gemini mode while scheduling shadow work', async () => {
    const { handleUnifiedExtract } = await import('../src/handlers/user/received-cards/unified-extract');
    const makeEnv = (mode: string, ai?: Ai) => {
      const db = { prepare: () => ({ bind: () => ({
        first: async () => ({ upload_id: 'upload', user_email: 'test@example.invalid', image_url: 'card.jpg' }),
        run: async () => ({}),
      }) }) };
      return {
        EXTRACT_MODE: mode, AI: ai, DB: db, PHYSICAL_CARDS: { get: async () => ({ arrayBuffer: async () => new Uint8Array([1, 2]).buffer }) },
        GEMINI_API_KEY: 'not-used', GEMINI_LITE_MODEL: 'mock',
      } as unknown as Env;
    };
    const execute = async (mode: string, ai?: Ai) => {
      const pending: Promise<unknown>[] = [];
      const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p) } as unknown as ExecutionContext;
      const response = await handleUnifiedExtract(new Request('https://worker.invalid', {
        method: 'POST', body: JSON.stringify({ upload_id: 'upload' }),
      }), makeEnv(mode, ai), ctx);
      await Promise.all(pending);
      return response.json();
    };
    const gemini = await execute('gemini');
    const ai = { run: vi.fn().mockResolvedValue(fixture) } as unknown as Ai;
    const shadow = await execute('clairic_shadow', ai);
    expect(shadow).toEqual(gemini);
  });
});
