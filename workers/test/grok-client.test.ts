import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildMinimizedSearchPayload, grokSearch, parseGrokCitations, parseToolEvidence } from '../src/utils/grok-client';

afterEach(() => vi.unstubAllGlobals());

describe('Grok adapter', () => {
  it('minimizes fields and excludes private/PII and OCR content', () => {
    const payload = buildMinimizedSearchPayload({
      organization: 'Acme', organization_en: 'Acme Inc', title: 'Director', full_name: 'Person',
      allowPersonName: false, allowedXHandles: ['Acme'], maxTurns: 8,
    });
    const serialized = JSON.stringify(payload.body);
    for (const forbidden of ['+886-912-345-678', 'secret@example.test', '123 Secret Road', 'https://private.example',
      'data:image/png;base64,QUJDREVGRw==', 'OCR-SENTINEL-FULL-TEXT']) expect(serialized).not.toContain(forbidden);
    expect(serialized).not.toContain('Person');
    expect(payload.queryCount).toEqual({ web: 1, x: 1 });
  });

  it('retries 429 once then succeeds', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ output: [], usage: {} }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await grokSearch('test-key', { input: [] }, { timeoutMs: 1000 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.x.ai/v1/responses');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key');
  });

  it('does not retry 500 and returns empty result', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('private body', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await grokSearch('test-key', {}, { timeoutMs: 1000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.citations).toEqual([]);
    expect(result.evidenceText).toBeNull();
  });

  it('extracts three x citations from custom_tool_call and citations/annotations shapes', () => {
    const fixture = {
      output: [
        { type: 'custom_tool_call', name: 'x_keyword_search', citations: [
          { url: 'https://x.com/Cloudflare/status/2132547811174428915', title: 'one' },
          { url: 'https://x.com/Cloudflare/status/2129941694837846048', title: 'two' },
          { url: 'https://x.com/Cloudflare/status/2123346262288171129', title: 'three' },
        ] },
        { type: 'message', content: [{ annotations: [{ type: 'url_citation', url: 'javascript:alert(1)' }] }] },
      ],
    };
    expect(parseGrokCitations(fixture)).toHaveLength(3);
    expect(parseGrokCitations(fixture).every(c => c.uri.startsWith('https://x.com/'))).toBe(true);
  });

  it('uses output calls as primary evidence, verifies usage, and marks absent/conflicting evidence', async () => {
    const fixtures = [
      { output: [{ type: 'custom_tool_call', name: 'x_keyword_search' }, { type: 'custom_tool_call', name: 'x_semantic_search' }, { type: 'custom_tool_call', name: 'x_thread_fetch' }] },
      { output: [{ type: 'web_search_call' }], usage: { server_side_tool_usage: { web_search_calls: 1 } } },
      { output: [], usage: {} },
      { output: [{ type: 'custom_tool_call', name: 'x_keyword_search' }, { type: 'custom_tool_call', name: 'x_semantic_search' }, { type: 'custom_tool_call', name: 'x_thread_fetch' }], usage: { server_side_tool_usage: { x_search_calls: 0 } } },
    ];
    const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify(fixtures.shift()), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const missingUsage = await grokSearch('test-key', {}, { timeoutMs: 1000 });
    expect(parseToolEvidence({ output: [{ type: 'custom_tool_call', name: 'x_keyword_search' }] })).toEqual({ webCalls: 0, xCalls: 1, source: 'output' });
    expect(missingUsage.usage.xSearchCalls).toBe(3);
    expect(missingUsage.usage.usageUnverified).toBeUndefined();
    const matching = await grokSearch('test-key', {}, { timeoutMs: 1000 });
    expect(matching.usage.webSearchCalls).toBe(1);
    const absent = await grokSearch('test-key', {}, { timeoutMs: 1000 });
    expect(absent.usage).toMatchObject({ webSearchCalls: 0, xSearchCalls: 0, usageUnverified: true });
    const conflict = await grokSearch('test-key', {}, { timeoutMs: 1000 });
    expect(conflict.usage).toMatchObject({ xSearchCalls: 3, usageConflict: true, usageUnverified: true });
  });
});
