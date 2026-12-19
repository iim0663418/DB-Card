import type { Env } from '../../../types';
import { buildMinimizedSearchPayload, grokSearch } from '../../../utils/grok-client';
import { isValidSource, type CardFieldKey } from './extract-contract';

export type GrokEnrichResult = {
  sources: Array<{ uri: string; title: string }>;
  evidence: string | null;
  cost: { webCalls: number; xCalls: number; inputTokens: number; outputTokens: number };
};

// Estimated per-card ceiling: web ≈ $0.03 + X ≈ $0.10 = $0.13.
export async function enrichWithGrok(
  fields: Partial<Record<CardFieldKey, unknown>>,
  env: Env,
  opts: { deadline: number; signal?: AbortSignal },
): Promise<GrokEnrichResult | null> {
  if (env.ENABLE_GROK_ENRICH !== 'true' || !env.XAI_API_KEY) return null;
  try {
    const pick = (key: CardFieldKey): string | undefined =>
      typeof fields[key] === 'string' && (fields[key] as string).trim() ? fields[key] as string : undefined;
    const { body } = buildMinimizedSearchPayload({
      organization: pick('organization') ?? '',
      organization_en: pick('organization_en'),
      title: pick('title'),
      full_name: pick('full_name'),
      allowPersonName: true,
      maxTurns: 1,
    });
    const timeoutMs = Math.max(0, opts.deadline - Date.now());
    if (!timeoutMs || opts.signal?.aborted) return null;
    const result = await grokSearch(env.XAI_API_KEY, body, { signal: opts.signal, timeoutMs });
    if (opts.signal?.aborted || Date.now() >= opts.deadline) return null;
    if (result.usage.webSearchCalls + result.usage.xSearchCalls === 0) {
      // tool_not_executed: model-generated prose without tool-call evidence is not intelligence.
      return null;
    }
    if (result.usage.usageUnverified && result.usage.usageConflict) {
      // usage_unverified: conflicting tool evidence cannot pass the evidence gate.
      return null;
    }
    const cost = {
      webCalls: Math.min(1, Math.max(0, result.usage.webSearchCalls)),
      xCalls: Math.min(1, Math.max(0, result.usage.xSearchCalls)),
      inputTokens: Math.max(0, result.usage.inputTokens ?? 0),
      outputTokens: Math.max(0, result.usage.outputTokens ?? 0),
    };
    const sources = result.citations.filter(isValidSource);
    // Treat missing/over-budget usage as unsafe; never permit additional searches.
    if (result.usage.webSearchCalls > 1 || result.usage.xSearchCalls > 1 || !sources.length) return null;
    return { sources, evidence: result.evidenceText, cost };
  } catch {
    return null;
  }
}
