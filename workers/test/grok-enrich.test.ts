import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/types';
import { enrichWithGrok } from '../src/handlers/user/received-cards/grok-enrich';

const fields = {
  organization: 'Example Corp', title: 'Founder', full_name: 'Sentinel Person',
  phone: 'SENTINEL_PHONE_555', email: 'sentinel@example.test',
  address: 'SENTINEL_ADDRESS', website: 'https://sentinel.invalid',
  note: 'data:image/png;base64,U0VOVElORUxfQkFTRTY0',
} as any;
const env = (extra: Partial<Env> = {}): Env => ({
  ENABLE_GROK_ENRICH: 'true', XAI_API_KEY: 'test-key', ...extra,
} as Env);
const response = (status: number, data?: unknown) => new Response(
  data === undefined ? '' : JSON.stringify(data),
  { status, headers: { 'Content-Type': 'application/json' } },
);

afterEach(() => vi.unstubAllGlobals());

describe('enrichWithGrok', () => {
  it.each([undefined, 'false', 'TRUE'])('disabled flag %s returns null without fetch', async flag => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await enrichWithGrok(fields, env({ ENABLE_GROK_ENRICH: flag }), { deadline: Date.now() + 5000 })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('missing key returns null without fetch', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await enrichWithGrok(fields, env({ XAI_API_KEY: undefined }), { deadline: Date.now() + 5000 })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('Grok 500 returns null without throwing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(500)));
    await expect(enrichWithGrok(fields, env(), { deadline: Date.now() + 5000 })).resolves.toBeNull();
  });

  it('returns validated HTTP citations and sends only allowed fields', async () => {
    const fetch = vi.fn().mockResolvedValue(response(200, {
      output: [{ type: 'web_search_call' }, { type: 'custom_tool_call', name: 'x_keyword_search' }, { content: [{ text: 'Public company evidence' }] }],
      citations: [{ url: 'https://example.com/source', title: 'Source' }, { url: 'javascript:alert(1)' }],
      usage: { input_tokens: 12, output_tokens: 5, server_side_tool_usage: { web_search_calls: 1, x_search_calls: 1 } },
    }));
    vi.stubGlobal('fetch', fetch);
    const result = await enrichWithGrok(fields, env(), { deadline: Date.now() + 5000 });
    expect(result?.sources).toEqual([{ uri: 'https://example.com/source', title: 'Source' }]);
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    const serialized = JSON.stringify(payload);
    expect(serialized).toContain('Sentinel Person');
    expect(serialized).toContain('Example Corp');
    for (const sentinel of ['SENTINEL_PHONE', 'sentinel@example.test', 'SENTINEL_ADDRESS', 'sentinel.invalid', 'U0VOVElORUxfQkFTRTY0']) {
      expect(serialized).not.toContain(sentinel);
    }
    expect(result?.cost).toEqual({ webCalls: 1, xCalls: 1, inputTokens: 12, outputTokens: 5 });
  });

  it('never allows more than one web and one X search', async () => {
    const fetch = vi.fn().mockResolvedValue(response(200, {
      output: [{ type: 'web_search_call' }, { type: 'web_search_call' }, { type: 'custom_tool_call', name: 'x_keyword_search' }, { content: [{ text: 'Evidence' }] }],
      citations: [{ url: 'https://example.com/source', title: 'Source' }],
      usage: { server_side_tool_usage: { web_search_calls: 2, x_search_calls: 1 } },
    }));
    vi.stubGlobal('fetch', fetch);
    expect(await enrichWithGrok(fields, env(), { deadline: Date.now() + 5000 })).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload.tools.find((tool: any) => tool.type === 'x_search').max_turns).toBe(1);
    expect(payload.tools.filter((tool: any) => tool.type === 'web_search')).toHaveLength(1);
  });

  it('rejects model prose when output has zero tool calls', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(200, {
      output: [{ type: 'message', content: [{ text: 'Unsupported generated claim' }] }],
      citations: [{ url: 'https://example.com/source', title: 'Source' }],
      usage: {},
    })));
    await expect(enrichWithGrok(fields, env(), { deadline: Date.now() + 5000 })).resolves.toBeNull();
  });
});
