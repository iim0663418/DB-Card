export const XAI_API_BASE = 'https://api.x.ai/v1';
// Shared maximum in advanced intel prompt and enforcement.
export const MAX_TOOL_CALLS = 2;

export interface MinimizedSearchInput {
  organization: string;
  organization_en?: string;
  title?: string;
  full_name?: string;
  allowPersonName: boolean;
  allowedXHandles?: string[];
  tools?: Array<'web' | 'x'>;
  maxTurns: number;
}

export interface GrokSearchResult {
  citations: Array<{ uri: string; title: string }>;
  evidenceText: string | null;
  usage: { inputTokens?: number; outputTokens?: number; webSearchCalls: number; xSearchCalls: number; xPostsFetched?: number; usageUnverified?: boolean; usageConflict?: boolean };
  latencyMs: number;
  usedSource?: string;
  outputTypes?: string;
  responseShape?: string;
  candidateLens?: Record<string, number>;
}

export function describeResponseShape(data: unknown): string {
  const root = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  const get = (obj: unknown, key: string): unknown => obj && typeof obj === 'object' ? (obj as Record<string, unknown>)[key] : undefined;
  const length = (v: unknown): number | null => typeof v === 'string' ? v.length : null;
  const output = Array.isArray(root.output) ? root.output : null;
  return JSON.stringify({
    output: output?.map(item => ({
      type: typeof get(item, 'type') === 'string' ? get(item, 'type') : null,
      content: Array.isArray(get(item, 'content')) ? (get(item, 'content') as unknown[]).map(part => ({
        type: typeof get(part, 'type') === 'string' ? get(part, 'type') : null,
        len: length(get(part, 'text')),
      })) : null,
    })) ?? null,
    topLevelKeys: data && typeof data === 'object' ? Object.keys(root).sort() : null,
    outputTextLen: length(root.output_text),
  });
}

export function extractResponseText(data: unknown): { text: string; usedSource: string; candidateLens: Record<string, number> } {
  const root = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  const get = (obj: unknown, key: string): unknown => obj && typeof obj === 'object' ? (obj as Record<string, unknown>)[key] : undefined;
  const joinTexts = (values: unknown[]): string => values.filter((v): v is string => typeof v === 'string' && !!v.trim()).join('\n');
  const output = Array.isArray(root.output) ? root.output : [];
  const contentText = joinTexts(output.flatMap(item => {
    const content = get(item, 'content');
    return Array.isArray(content) ? content.filter(part => {
      const type = get(part, 'type');
      return type === 'output_text' || type === 'text';
    }).map(part => get(part, 'text')) : [];
  }));
  const outputText = joinTexts(output.map(item => get(item, 'text')));
  const direct = joinTexts([root.output_text]);
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const choice = joinTexts([get(get(choices[0], 'message'), 'content')]);
  const wrappedText = get(root.response, 'output_text');
  const wrappedResult = typeof wrappedText === 'string' ? wrappedText : '';
  const candidateLens = {
    'output.content.text': contentText.length,
    'output.text': outputText.length,
    output_text: direct.length,
    'choices.message.content': choice.length,
    'response.output_text': wrappedResult.length,
  };
  for (const [text, usedSource] of [[contentText, 'output.content.text'], [outputText, 'output.text'], [direct, 'output_text'], [choice, 'choices.message.content'], [wrappedResult, 'response.output_text']] as const)
    if (text.trim()) return { text, usedSource, candidateLens };
  return { text: '', usedSource: 'none', candidateLens };
}

export function buildMinimizedSearchPayload(input: MinimizedSearchInput): { body: unknown; queryCount: { web: number; x: number } } {
  const selectedTools = input.tools ?? ['web', 'x'];
  const query = [input.organization, input.organization_en, input.title, input.allowPersonName === true ? input.full_name : undefined]
    .filter((v): v is string => typeof v === 'string' && !!v.trim()).join(' ');
  const tools: Array<Record<string, unknown>> = [];
  if (selectedTools.includes('web')) tools.push({ type: 'web_search' });
  if (selectedTools.includes('x')) tools.push({
    type: 'x_search', ...(input.allowedXHandles?.length ? { allowed_x_handles: input.allowedXHandles } : {}),
    max_turns: Math.min(1, Math.max(1, input.maxTurns)),
  });
  const hasWeb = selectedTools.includes('web');
  const hasX = selectedTools.includes('x');
  const instruction = hasX && hasWeb
    ? `You MUST use web_search first (at most 1 call), then x_search (at most 1 call); at most 2 tool calls total. Only reply NO_RESULTS if tools find absolutely nothing. For a person, write 3–6 concise bullet points in Traditional Chinese, each on one line, 200–400 Chinese characters total and NEVER over 400 characters. Follow this order: ① 現職與所屬組織 ② 近期公開動態 ③ 關聯人脈 ④ 經歷與專長 (may combine with earlier points). Synthesize tool results and existing knowledge; mark any detail not confirmed by sources at sentence end with 「（未經來源確認）」. Cite available sources as [n]; citations are optional where none is available.`
    : hasX
        ? `You MUST use the x_search tool (at most ${MAX_TOOL_CALLS} calls). Only reply NO_RESULTS if tools find absolutely nothing. For a person, write 3–6 concise bullet points in Traditional Chinese, each on one line, 200–400 Chinese characters total and NEVER over 400 characters. Follow this order: ① 現職與所屬組織 ② 近期公開動態 ③ 關聯人脈 ④ 經歷與專長 (may combine with earlier points). Synthesize tool results and existing knowledge; mark any detail not confirmed by sources at sentence end with 「（未經來源確認）」. Cite available sources as [n]; citations are optional where none is available.`
      : hasWeb
         ? `You MUST use the web_search tool (at most ${MAX_TOOL_CALLS} calls). Then write 3-5 concise bullet facts in Traditional Chinese about the company’s industry, scale, official website, and recent events, grounded ONLY in what the sources say. Each bullet must end with [n] referencing the source index. Do not speculate. If nothing verifiable is found, reply exactly NO_RESULTS.`
        : 'Find public information and citations about:';
  return {
    body: {
      model: 'grok-4.7',
      input: [{ role: 'user', content: `${instruction} ${query}` }],
      tools,
    },
    queryCount: { web: selectedTools.includes('web') ? 1 : 0, x: selectedTools.includes('x') ? 1 : 0 },
  };
}

export function parseGrokCitations(data: unknown): Array<{ uri: string; title: string }> {
  const found = new Map<string, string>();
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(visit); return; }
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    const candidate = typeof o.url === 'string' ? o.url : typeof o.uri === 'string' ? o.uri : undefined;
    if (candidate) {
      try {
        const u = new URL(candidate);
        if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.') && !found.has(u.href))
          found.set(u.href, typeof o.title === 'string' ? o.title : '');
      } catch { /* invalid citation */ }
    }
    Object.values(o).forEach(visit);
  };
  visit(data);
  return [...found].map(([uri, title]) => ({ uri, title }));
}

export function parseToolEvidence(data: unknown): { webCalls: number; xCalls: number; source: 'output' } {
  const root = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  const output = Array.isArray(root.output) ? root.output : [];
  let webCalls = 0;
  let xCalls = 0;
  for (const item of output) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const type = typeof entry.type === 'string' ? entry.type : '';
    const name = typeof entry.name === 'string' ? entry.name : '';
    if (type === 'custom_tool_call' && name.includes('x_')) xCalls++;
    if (type === 'web_search_call' || type.includes('web_search') || name.includes('web_search')) webCalls++;
  }
  return { webCalls, xCalls, source: 'output' };
}

const empty = (): GrokSearchResult => ({ citations: [], evidenceText: null, usage: { webSearchCalls: 0, xSearchCalls: 0 }, latencyMs: 0, usedSource: 'none' });

export async function grokSearch(apiKey: string, payload: unknown, opts: { signal?: AbortSignal; timeoutMs: number }): Promise<GrokSearchResult> {
  const start = Date.now();
  const result = empty();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(0, opts.timeoutMs));
  const signal = opts.signal ? AbortSignal.any([opts.signal, controller.signal]) : controller.signal;
  try {
    let response: Response | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal.aborted) break;
      try {
        response = await fetch(`${XAI_API_BASE}/responses`, {
          method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload), signal,
        });
      } catch { break; }
      if (![429, 502, 503].includes(response.status) || attempt === 1) break;
    }
    if (response?.ok) {
      const data: unknown = await response.json();
      result.citations = parseGrokCitations(data);
      const root = data && typeof data === 'object' ? data as Record<string, unknown> : {};
      const output = Array.isArray(root.output) ? root.output : [];
      const extracted = extractResponseText(data);
      result.evidenceText = extracted.text || null;
      result.usedSource = extracted.usedSource;
      result.candidateLens = extracted.candidateLens;
      result.responseShape = describeResponseShape(data);
      result.outputTypes = output.map(item => item && typeof item === 'object' && typeof (item as Record<string, unknown>).type === 'string' ? (item as Record<string, unknown>).type as string : '').filter(Boolean).join(',');
      const usage = (root.usage && typeof root.usage === 'object' ? root.usage : {}) as Record<string, unknown>;
      const toolUsage = (usage.server_side_tool_usage && typeof usage.server_side_tool_usage === 'object' ? usage.server_side_tool_usage : {}) as Record<string, unknown>;
      const evidence = parseToolEvidence(data);
      const reportedWeb = typeof toolUsage.web_search_calls === 'number' ? toolUsage.web_search_calls : undefined;
      const reportedX = typeof toolUsage.x_search_calls === 'number' ? toolUsage.x_search_calls : undefined;
      const usageConflict = (reportedWeb !== undefined && reportedWeb !== evidence.webCalls) ||
        (reportedX !== undefined && reportedX !== evidence.xCalls);
      const usageUnverified = (reportedWeb === undefined && evidence.webCalls === 0 &&
        reportedX === undefined && evidence.xCalls === 0) || usageConflict;
      result.usage = {
        inputTokens: typeof usage.input_tokens === 'number' ? usage.input_tokens : undefined,
        outputTokens: typeof usage.output_tokens === 'number' ? usage.output_tokens : undefined,
        webSearchCalls: evidence.webCalls,
        xSearchCalls: evidence.xCalls,
        xPostsFetched: typeof toolUsage.x_posts_fetched === 'number' ? toolUsage.x_posts_fetched : undefined,
        ...(usageUnverified ? { usageUnverified: true } : {}),
        ...(usageConflict ? { usageConflict: true } : {}),
      };
    }
  } catch { /* Return empty result; never expose response body or credentials. */ }
  finally { clearTimeout(timer); }
  result.latencyMs = Date.now() - start;
  return result;
}
