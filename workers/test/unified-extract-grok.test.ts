import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  verifyOAuth: vi.fn(), rateLimit: vi.fn(), gemini: vi.fn(), summaries: vi.fn(), enrich: vi.fn(),
}));

vi.mock('../src/middleware/oauth', () => ({ verifyOAuth: mocks.verifyOAuth }));
vi.mock('../src/middleware/rate-limit', () => ({ checkAiExtractRateLimit: mocks.rateLimit }));
vi.mock('../src/utils/gemini-client', () => ({ geminiGenerateContent: mocks.gemini }));
vi.mock('../src/handlers/user/received-cards/summary-enrich', () => ({ generateSummaries: mocks.summaries }));
vi.mock('../src/handlers/user/received-cards/grok-enrich', () => ({ enrichWithGrok: mocks.enrich }));

import { EXTRACT_BUDGET, handleUnifiedExtract } from '../src/handlers/user/received-cards/unified-extract';

function setup(flag?: string, key?: string) {
  mocks.verifyOAuth.mockResolvedValue({ email: 'test@example.test' });
  mocks.rateLimit.mockResolvedValue(null);
  const stmt = { bind: vi.fn(() => stmt), first: vi.fn(async () => ({ image_url: 'x.jpg' })), run: vi.fn(async () => ({})) };
  const env = {
    EXTRACT_MODE: 'gemini', ENABLE_GROK_ENRICH: flag, XAI_API_KEY: key,
    GEMINI_API_KEY: 'test', GEMINI_LITE_MODEL: 'test', DB: { prepare: vi.fn(() => stmt) },
    PHYSICAL_CARDS: { get: vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(1) })) },
  };
  mocks.gemini.mockResolvedValue(new Response(JSON.stringify({ candidates: [{ groundingMetadata: {
    groundingChunks: [{ web: { uri: 'https://gemini.example/source', title: 'Gemini source' } }],
  }, content: { parts: [{ text: JSON.stringify({
    full_name: 'Test', organization: 'Example', personal_summary_status: 'card_only',
  }) }] } }] }), { status: 200 }));
  mocks.summaries.mockResolvedValue({ company_summary: null, personal_summary: null, personal_summary_status: 'card_only' });
  const request = new Request('https://local/api', { method: 'POST', body: JSON.stringify({ upload_id: 'upload' }) });
  return { env, request, ctx: { waitUntil: vi.fn() } as unknown as ExecutionContext };
}

describe('unified extract Grok enrichment', () => {
  beforeEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

  it('does not invoke Grok when flag is unset and returns 200', async () => {
    const { env, request, ctx } = setup(undefined, 'secret');
    const response = await handleUnifiedExtract(request, env as never, ctx);
    expect(response.status).toBe(200);
    expect(mocks.enrich).not.toHaveBeenCalled();
  });

  it('preserves Gemini sources and returns 200 when Grok returns null', async () => {
    mocks.enrich.mockResolvedValue(null);
    const { env, request, ctx } = setup('true', 'secret');
    const response = await handleUnifiedExtract(request, env as never, ctx);
    expect(response.status).toBe(200);
    expect((await response.json() as { data: { sources: unknown[] } }).data.sources)
      .toEqual([{ uri: 'https://gemini.example/source', title: 'Gemini source' }]);
  });

  it('replaces Gemini sources with valid Grok http/https citations', async () => {
    mocks.enrich.mockResolvedValue({ evidence: 'private evidence text', cost: { webCalls: 1, xCalls: 1, inputTokens: 2, outputTokens: 3 }, sources: [
      { uri: 'https://example.com/a', title: 'HTTPS' }, { uri: 'http://example.org', title: 'HTTP' },
      { uri: 'javascript:alert(1)', title: 'Bad' }, { uri: '/relative', title: 'Relative' },
    ] });
    const { env, request, ctx } = setup('true', 'secret');
    const response = await handleUnifiedExtract(request, env as never, ctx);
    expect(response.status).toBe(200);
    const data = (await response.json() as { data: { sources: Array<{ uri: string }>; personal_summary: string | null } }).data;
    expect(data.sources.map(s => s.uri))
      .toEqual(['https://example.com/a', 'http://example.org']);
    expect(data.personal_summary).toBeNull();
  });

  it('bounds Grok stage to grokMs and preserves the primary 200 response on timeout', async () => {
    vi.useFakeTimers();
    mocks.enrich.mockImplementation((_fields, _env, opts) =>
      new Promise((_resolve, reject) => setTimeout(() => reject(new Error('late')), opts.deadline - Date.now() + 1)));
    const { env, request, ctx } = setup('true', 'secret');
    const pending = handleUnifiedExtract(request, env as never, ctx);
    await vi.advanceTimersByTimeAsync(EXTRACT_BUDGET.grokMs + 1);
    const response = await pending;
    expect(response.status).toBe(200);
    expect((await response.json() as { data: { sources: unknown[] } }).data.sources)
      .toEqual([{ uri: 'https://gemini.example/source', title: 'Gemini source' }]);
    expect(Date.now() - (mocks.enrich.mock.calls[0][2].deadline - EXTRACT_BUDGET.grokMs)).toBe(EXTRACT_BUDGET.grokMs + 1);
  });
});
