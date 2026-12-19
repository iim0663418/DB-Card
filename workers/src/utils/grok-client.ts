export const XAI_API_BASE = 'https://api.x.ai/v1';

export interface MinimizedSearchInput {
  organization: string;
  organization_en?: string;
  title?: string;
  full_name?: string;
  allowPersonName: boolean;
  allowedXHandles?: string[];
  maxTurns: number;
}

export interface GrokSearchResult {
  citations: Array<{ uri: string; title: string }>;
  evidenceText: string | null;
  usage: { inputTokens?: number; outputTokens?: number; webSearchCalls: number; xSearchCalls: number; xPostsFetched?: number };
  latencyMs: number;
}

export function buildMinimizedSearchPayload(input: MinimizedSearchInput): { body: unknown; queryCount: { web: number; x: number } } {
  const query = [input.organization, input.organization_en, input.title, input.allowPersonName === true ? input.full_name : undefined]
    .filter((v): v is string => typeof v === 'string' && !!v.trim()).join(' ');
  return {
    body: {
      model: 'grok-4.7',
      input: [{ role: 'user', content: `Find public information and citations about: ${query}` }],
      tools: [
        { type: 'web_search' },
        { type: 'x_search', ...(input.allowedXHandles?.length ? { allowed_x_handles: input.allowedXHandles } : {}), max_turns: Math.min(1, Math.max(1, input.maxTurns)) },
      ],
    },
    queryCount: { web: 1, x: 1 },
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

const empty = (): GrokSearchResult => ({ citations: [], evidenceText: null, usage: { webSearchCalls: 0, xSearchCalls: 0 }, latencyMs: 0 });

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
      const root = data as Record<string, unknown>;
      const output = Array.isArray(root.output) ? root.output : [];
      result.evidenceText = output.flatMap(item => item && typeof item === 'object' && Array.isArray((item as Record<string, unknown>).content) ? (item as {content: unknown[]}).content : [])
        .map(x => x && typeof x === 'object' && typeof (x as Record<string, unknown>).text === 'string' ? (x as {text: string}).text : '').filter(Boolean).join('\n') || null;
      const usage = (root.usage && typeof root.usage === 'object' ? root.usage : {}) as Record<string, unknown>;
      const toolUsage = (usage.server_side_tool_usage && typeof usage.server_side_tool_usage === 'object' ? usage.server_side_tool_usage : {}) as Record<string, unknown>;
      result.usage = {
        inputTokens: typeof usage.input_tokens === 'number' ? usage.input_tokens : undefined,
        outputTokens: typeof usage.output_tokens === 'number' ? usage.output_tokens : undefined,
        webSearchCalls: typeof toolUsage.web_search_calls === 'number' ? toolUsage.web_search_calls : 0,
        xSearchCalls: typeof toolUsage.x_search_calls === 'number' ? toolUsage.x_search_calls : 0,
        xPostsFetched: typeof toolUsage.x_posts_fetched === 'number' ? toolUsage.x_posts_fetched : undefined,
      };
    }
  } catch { /* Return empty result; never expose response body or credentials. */ }
  finally { clearTimeout(timer); }
  result.latencyMs = Date.now() - start;
  return result;
}
