import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildMinimizedSearchPayload, grokSearch, parseGrokCitations } from '../src/utils/grok-client';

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
});
