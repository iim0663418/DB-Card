import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  verifyOAuth: vi.fn(), rateLimit: vi.fn(), clairic: vi.fn(), gemini: vi.fn(),
  summaries: vi.fn(), flatten: vi.fn(),
  transcribe: vi.fn(),
}));

vi.mock('../src/middleware/oauth', () => ({ verifyOAuth: mocks.verifyOAuth }));
vi.mock('../src/middleware/rate-limit', () => ({ checkAiExtractRateLimit: mocks.rateLimit }));
vi.mock('../src/utils/clairic-client', () => ({
  extractWithClairic: mocks.clairic, flattenClairicAnswers: mocks.flatten,
  buildCardFields: vi.fn(),
}));
vi.mock('../src/utils/gemini-client', () => ({ geminiGenerateContent: mocks.gemini }));
vi.mock('../src/utils/card-ocr', () => ({ transcribeCard: mocks.transcribe }));
vi.mock('../src/handlers/user/received-cards/summary-enrich', () => ({ generateSummaries: mocks.summaries }));

import { EXTRACT_BUDGET, handleUnifiedExtract } from '../src/handlers/user/received-cards/unified-extract';

function setup(mode: string, sampleRate = '1') {
  mocks.verifyOAuth.mockResolvedValue({ email: 'test@example.test' });
  mocks.rateLimit.mockResolvedValue(null);
  const stmt = { bind: vi.fn(() => stmt), first: vi.fn(async () => ({ image_url: 'x.jpg' })), run: vi.fn(async () => ({})) };
  const env = {
     EXTRACT_MODE: mode, CLAIRIC_SAMPLE_RATE: sampleRate, GEMINI_API_KEY: 'test', GEMINI_LITE_MODEL: 'test',
    DB: { prepare: vi.fn(() => stmt) },
    PHYSICAL_CARDS: { get: vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(1) })) },
    AI: {},
  };
  const request = new Request('https://local/api', { method: 'POST', body: JSON.stringify({ upload_id: 'upload' }) });
  const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
  return { env, request, ctx };
}

function geminiResponse() {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({
    full_name: 'Test', organization: 'Example', personal_summary_status: 'card_only',
  }) }] } }] }), { status: 200 });
}

beforeEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  mocks.summaries.mockResolvedValue({ company_summary: null, personal_summary: null, personal_summary_status: 'card_only' });
  mocks.transcribe.mockResolvedValue({ text: 'mock transcription', latencyMs: 1 });
});

describe('unified extract deadline and retry', () => {
  it('logs successful metrics without logging extracted field values', async () => {
    const sentinel = 'SENTINEL_PRIVATE_NAME_123';
    mocks.gemini.mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({
      full_name: sentinel, organization: 'SENTINEL_PRIVATE_COMPANY', personal_summary_status: 'card_only',
    }) }] } }] }), { status: 200 }));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { env, request, ctx } = setup('gemini');
    const response = await handleUnifiedExtract(request, env as never, ctx);
    expect(response.status).toBe(200);
    const metrics = log.mock.calls.find(([message]) => message === '[UnifiedExtract] metrics');
    expect(metrics).toBeDefined();
    expect(metrics?.[1]).toContain('"provider":"gemini"');
    expect(metrics?.[1]).not.toContain(sentinel);
    expect(metrics?.[1]).not.toContain('SENTINEL_PRIVATE_COMPANY');
    log.mockRestore();
  });

  it('defines bounded provider budgets', () => {
    expect(EXTRACT_BUDGET).toEqual({ clairicMs: 90_000, summaryMs: 90_000, grokMs: 60_000, totalMs: 320_000 });
    expect(EXTRACT_BUDGET.clairicMs + EXTRACT_BUDGET.summaryMs + EXTRACT_BUDGET.grokMs).toBeLessThan(EXTRACT_BUDGET.totalMs);
  });

  it('falls back to Gemini after Clairic timeout and returns 200 within total deadline', async () => {
    vi.useFakeTimers();
    mocks.clairic.mockImplementation((_ai, _input, opts) => new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(new Error('CLAIRIC_TIMEOUT')));
    }));
    mocks.gemini.mockResolvedValue(geminiResponse());
    const { env, request, ctx } = setup('clairic');
    const started = Date.now();
    const pending = handleUnifiedExtract(request, env as never, ctx);
    await vi.advanceTimersByTimeAsync(90_000);
    const response = await pending;
    expect(response.status).toBe(200);
    expect(mocks.gemini).toHaveBeenCalledTimes(1);
    expect(Date.now() - started).toBeLessThanOrEqual(320_000);
  });

  it('does not retry HTTP 400', async () => {
    mocks.gemini.mockResolvedValue(new Response('private body', { status: 400 }));
    const { env, request, ctx } = setup('gemini');
    const response = await handleUnifiedExtract(request, env as never, ctx);
    expect(response.status).toBe(502);
    expect(mocks.gemini).toHaveBeenCalledTimes(1);
  });

  it('retries HTTP 429 exactly once', async () => {
    vi.useFakeTimers();
    mocks.gemini.mockResolvedValueOnce(new Response('private body', { status: 429 }))
      .mockResolvedValueOnce(geminiResponse());
    const { env, request, ctx } = setup('gemini');
    const pending = handleUnifiedExtract(request, env as never, ctx);
    await vi.runAllTimersAsync();
    const response = await pending;
    expect(response.status).toBe(200);
    expect(mocks.gemini).toHaveBeenCalledTimes(2);
  });

  it('returns the same output key set in Clairic and Gemini modes', async () => {
    vi.useFakeTimers();
    mocks.clairic.mockResolvedValue({ answers: {}, truncated: false, usage: { passes: 1 } });
    mocks.flatten.mockReturnValue({ fields: {}, spanMeta: {} });
    mocks.gemini.mockResolvedValue(geminiResponse());
    const run = async (mode: string) => {
      const { env, request, ctx } = setup(mode);
      const response = await handleUnifiedExtract(request, env as never, ctx);
      expect(response.status).toBe(200);
      return Object.keys(await response.json() as object).sort();
    };
    const clairic = run('clairic');
    await vi.runAllTimersAsync();
    const clairicKeys = await clairic;
    const gemini = run('gemini');
    await vi.runAllTimersAsync();
    expect(clairicKeys).toEqual(await gemini);
  }, 15_000);

  it('sends OCR state on sampled clairic_canary requests', async () => {
    vi.useFakeTimers();
    mocks.clairic.mockResolvedValue({ answers: {}, truncated: false, usage: { passes: 1 } });
    mocks.flatten.mockReturnValue({ fields: {}, spanMeta: {} });
    const { env, request, ctx } = setup('clairic_canary');
    const pending = handleUnifiedExtract(request, env as never, ctx);
    await vi.runAllTimersAsync();
    expect((await pending).status).toBe(200);
    expect(mocks.clairic).toHaveBeenCalledTimes(1);
    expect(mocks.clairic.mock.calls[0][1].state).toBe('mock transcription');
  });

  it('continues Clairic without state when OCR fails', async () => {
    vi.useFakeTimers();
    mocks.transcribe.mockRejectedValue(new Error('OCR_REQUEST:failure'));
    mocks.clairic.mockResolvedValue({ answers: {}, truncated: false, usage: { passes: 1 } });
    mocks.flatten.mockReturnValue({ fields: {}, spanMeta: {} });
    const { env, request, ctx } = setup('clairic_canary');
    const pending = handleUnifiedExtract(request, env as never, ctx);
    await vi.runAllTimersAsync();
    expect((await pending).status).toBe(200);
    expect(mocks.clairic).toHaveBeenCalledTimes(1);
    expect(mocks.clairic.mock.calls[0][1]).not.toHaveProperty('state');
    expect(mocks.gemini).not.toHaveBeenCalled();
  });

  it('uses Gemini and does not call Clairic for an unsampled canary request', async () => {
    const { shouldSample } = await import('../src/handlers/user/received-cards/extract-flags');
    let uploadId = 'upload';
    while (shouldSample({ mode: 'clairic_canary', clairicSampleRate: 0.1, enableGrokEnrich: false }, uploadId)) uploadId += 'x';
    mocks.gemini.mockResolvedValue(geminiResponse());
    const { env, request: original, ctx } = setup('clairic_canary', '0.1');
    const request = new Request(original.url, { method: 'POST', body: JSON.stringify({ upload_id: uploadId }) });
    expect((await handleUnifiedExtract(request, env as never, ctx)).status).toBe(200);
    expect(mocks.clairic).not.toHaveBeenCalled();
    expect(mocks.gemini).toHaveBeenCalledTimes(1);
  });
});
