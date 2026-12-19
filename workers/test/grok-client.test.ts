import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildMinimizedSearchPayload, describeResponseShape, extractResponseText, grokSearch, MAX_TOOL_CALLS, parseGrokCitations, parseToolEvidence } from '../src/utils/grok-client';

afterEach(() => vi.unstubAllGlobals());

describe('Grok adapter', () => {
  it('extracts supported response text structures and reports the source', () => {
    const fixtures = [
      [{ output: [{ type: 'message', content: [{ type: 'output_text', text: 'A' }] }] }, 'output.content.text'],
      [{ output: [{ type: 'message', text: 'B' }] }, 'output.text'],
      [{ output_text: 'C' }, 'output_text'],
      [{ choices: [{ message: { content: 'D' } }] }, 'choices.message.content'],
    ] as const;
    for (const [fixture, source] of fixtures) expect(extractResponseText(fixture)).toMatchObject({ text: source === 'output.content.text' ? 'A' : source === 'output.text' ? 'B' : source === 'output_text' ? 'C' : 'D', usedSource: source });
    expect(extractResponseText({ output: [{ type: 'message', content: [{ type: 'refusal', text: 'ignore' }] }] })).toMatchObject({ text: '', usedSource: 'none' });
    expect(extractResponseText({ response: { output_text: 'wrapped' } })).toMatchObject({ text: 'wrapped', usedSource: 'response.output_text' });
  });
  it('reports candidate lengths and shape without exposing text', () => {
    const fixture = { output: [
      { type: 'reasoning', content: [{ type: 'summary_text', text: 'secret reasoning' }] },
      { type: 'web_search_call', content: [] },
      { type: 'custom_tool_call', content: [] },
      { type: 'message', content: [{ type: 'output_text', text: 'answer secret' }, { type: 'annotation', text: '' }] },
    ], output_text: 'answer secret', choices: [{ message: { content: 'choice' } }] };
    const shape = describeResponseShape(fixture);
    expect(JSON.parse(shape)).toEqual({
      output: [
        { type: 'reasoning', content: [{ type: 'summary_text', len: 16 }] },
        { type: 'web_search_call', content: [] }, { type: 'custom_tool_call', content: [] },
        { type: 'message', content: [{ type: 'output_text', len: 13 }, { type: 'annotation', len: 0 }] },
      ],
      topLevelKeys: ['choices', 'output', 'output_text'], outputTextLen: 13,
    });
    expect(shape).not.toContain('secret');
    expect(extractResponseText(fixture).candidateLens).toEqual({
      'output.content.text': 13, 'output.text': 0, output_text: 13,
      'choices.message.content': 6, 'response.output_text': 0,
    });
  });

  it('extracts text only from output_text or text content blocks', () => {
    expect(extractResponseText({ output: [{ content: [{ type: 'reasoning', text: 'not answer' }, { type: 'text', text: 'answer' }] }] }))
      .toMatchObject({ text: 'answer', usedSource: 'output.content.text' });
  });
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

  it('can select only x_search and defaults to both tools', () => {
    const xOnly = buildMinimizedSearchPayload({
      organization: 'Acme', full_name: 'Ada Lovelace', title: 'Engineer',
      allowPersonName: true, tools: ['x'], maxTurns: 5,
    });
    expect(xOnly.body).toMatchObject({ tools: [{ type: 'x_search', max_turns: 1 }] });
    expect((xOnly.body as { input: Array<{ content: string }> }).input[0].content).toContain('MUST');
    expect((xOnly.body as { input: Array<{ content: string }> }).input[0].content).toContain('x_search');
    expect((xOnly.body as { input: Array<{ content: string }> }).input[0].content).toContain(`at most ${MAX_TOOL_CALLS}`);
    expect((xOnly.body as { input: Array<{ content: string }> }).input[0].content).toContain('Cite available sources as [n]');
    expect((xOnly.body as { input: Array<{ content: string }> }).input[0].content).toContain('each on one line');
    expect((xOnly.body as { input: Array<{ content: string }> }).input[0].content).toContain('3–6');
    const xPrompt = (xOnly.body as { input: Array<{ content: string }> }).input[0].content;
    const currentRoleIndex = xPrompt.indexOf('現職與所屬組織');
    const recentActivityIndex = xPrompt.indexOf('近期公開動態');
    const networkIndex = xPrompt.indexOf('關聯人脈');
    expect(currentRoleIndex).toBeGreaterThanOrEqual(0);
    expect(recentActivityIndex).toBeGreaterThan(currentRoleIndex);
    expect(networkIndex).toBeGreaterThan(recentActivityIndex);
    expect(xPrompt).toContain('關聯人脈');
    expect(xPrompt).toContain('NEVER over 400 characters');
    expect(xPrompt).toContain('（未經來源確認）');
    expect(xOnly.queryCount).toEqual({ web: 0, x: 1 });
    const defaults = buildMinimizedSearchPayload({ organization: 'Acme', allowPersonName: false, maxTurns: 1 });
    expect(defaults.queryCount).toEqual({ web: 1, x: 1 });
  });

  it('requires web_search when only web is selected and both tools when both are selected', () => {
    const webOnly = buildMinimizedSearchPayload({ organization: 'Acme', allowPersonName: false, tools: ['web'], maxTurns: 1 });
    const webPrompt = (webOnly.body as { input: Array<{ content: string }> }).input[0].content;
    expect(webPrompt).toContain('MUST');
    expect(webPrompt).toContain('web_search');
    expect(webPrompt).toContain(`at most ${MAX_TOOL_CALLS}`);
    expect(webPrompt).toContain('industry, scale, official website, and recent events');
    const both = buildMinimizedSearchPayload({ organization: 'Acme', allowPersonName: false, maxTurns: 1 });
    const bothPrompt = (both.body as { input: Array<{ content: string }> }).input[0].content;
    expect((both.body as { tools: Array<{ type: string }> }).tools).toEqual([{ type: 'web_search' }, { type: 'x_search', max_turns: 1 }]);
    expect(bothPrompt).toContain('web_search first');
    expect(bothPrompt).toContain('at most 2 tool calls total');
    expect(bothPrompt).toContain('現職與所屬組織');
    expect(bothPrompt).toContain('近期公開動態');
    expect(bothPrompt).toContain('關聯人脈');
    expect(bothPrompt).toContain('each on one line');
    expect(bothPrompt).toContain('[n]');
    expect(bothPrompt).toContain('NEVER over 400 characters');
    expect(bothPrompt).toContain('（未經來源確認）');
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
