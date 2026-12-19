import type { Env } from '../../../types';
import { verifyOAuth } from '../../../middleware/oauth';
import { errorResponse, jsonResponse } from '../../../utils/response';
import { buildMinimizedSearchPayload, grokSearch, MAX_TOOL_CALLS, type GrokSearchResult } from '../../../utils/grok-client';
import { isValidSource } from './extract-contract';
import { toPlainSummary } from './summary-text';

const DAY = 86400;
const MIN_SUMMARY_CHARS = 60;
const MAX_SUMMARY_CHARS = 500;
const PERSON_CARD_DAILY_LIMIT = 0.5;
const SYSTEM_DAILY_LIMIT = 5;
export const PERSON_REQUEST_TIMEOUT_MS = 45_000;
// Approximate grok-4.x and search pricing; x_search calls proxy for billed posts.
const PRICING = {
  inputPerMillion: 2.0, // USD per 1M input tokens (grok-4.x, approximate)
  outputPerMillion: 6.0, // USD per 1M output tokens
  webSearchPerCall: 0.005, // USD per successful web_search call
  xSearchPerCall: 0.005, // USD per x_search call (proxy for posts)
} as const;

export function estimateCostUsd(usage: { inputTokens?: number; outputTokens?: number; webCalls?: number; xCalls?: number }): number {
  const cost = ((usage.inputTokens ?? 0) / 1e6) * PRICING.inputPerMillion
    + ((usage.outputTokens ?? 0) / 1e6) * PRICING.outputPerMillion
    + (usage.webCalls ?? 0) * PRICING.webSearchPerCall
    + (usage.xCalls ?? 0) * PRICING.xSearchPerCall;
  return Math.round(cost * 1e6) / 1e6;
}

function budgetKey(kind: 'card' | 'system', scope: string, cardUuid: string, day: string): string {
  return kind === 'card' ? `advintel:budget:v2:card:${scope}:${cardUuid}:${day}` : `advintel:budget:v2:system:${day}`;
}

function responseError(code: string, message: string, status: number): Response {
  return errorResponse(code, message, status);
}

type AttemptData = {
  cardUuid: string; scope: string; outcome: 'ok' | 'tool_not_executed' | 'usage_unverified' | 'no_sources' | 'cost_limit' | 'tool_call_limit' | 'timeout' | 'error';
  errorCode?: string; webCalls?: number; xCalls?: number; citationCount?: number; validSourceCount?: number;
  inputTokens?: number; outputTokens?: number; estimatedUsd?: number; elapsedMs?: number; rawTextLen?: number; rawLineCount?: number; outputTypes?: string; responseShape?: string;
};

export async function recordAttempt(env: Env, data: AttemptData): Promise<void> {
  try {
    const errorCode = data.errorCode && /^[A-Z][A-Z0-9_]{0,63}$/.test(data.errorCode) ? data.errorCode : null;
    await env.DB.prepare(`INSERT INTO advanced_intel_attempts
      (card_uuid, scope, outcome, error_code, web_calls, x_calls, citation_count, valid_source_count, input_tokens, output_tokens, estimated_usd, elapsed_ms, raw_text_len, raw_line_count, output_types, response_shape, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(data.cardUuid, data.scope, data.outcome, errorCode, data.webCalls ?? 0, data.xCalls ?? 0,
        data.citationCount ?? 0, data.validSourceCount ?? 0, data.inputTokens ?? 0, data.outputTokens ?? 0,
        data.estimatedUsd ?? 0, data.elapsedMs ?? 0, data.rawTextLen ?? 0, data.rawLineCount ?? 0, data.outputTypes ?? '', data.responseShape ?? '', new Date().toISOString()).run();
  } catch (error) {
    console.warn('[AdvancedIntel] attempt insert failed', error instanceof Error ? error.name : 'UnknownError');
  }
}

async function handleAdvancedIntelInternal(request: Request, env: Env, uuid: string): Promise<Response> {
  const userResult = await verifyOAuth(request, env);
  if (userResult instanceof Response) return userResult;
  if (request.method === 'GET') {
    const scopeParam = new URL(request.url).searchParams.get('scope') ?? 'person';
    if (scopeParam !== 'company' && scopeParam !== 'person') return responseError('INVALID_SCOPE', 'Invalid scope', 400);
    if (scopeParam === 'company') return responseError('SCOPE_REMOVED', '公司情報已停用', 410);
    if (scopeParam === 'person') return responseError('SCOPE_DISABLED', '個人情報暫停服務', 410);
    const owner = await env.DB.prepare(`SELECT uuid FROM received_cards WHERE uuid = ? AND user_email = ? AND deleted_at IS NULL`)
      .bind(uuid, userResult.email).first();
    if (!owner) return responseError('FORBIDDEN', 'Card access denied', 403);
    const stored = await env.DB.prepare(`SELECT scope, summary, sources_json, cost_json, updated_at FROM card_advanced_intel WHERE card_uuid = ? AND scope = ?`)
      .bind(uuid, scopeParam).first<{ scope: string; summary: string; sources_json: string; cost_json: string; updated_at: string }>();
    if (!stored) return responseError('NO_STORED_INTEL', 'No stored intelligence', 404);
    return jsonResponse({ scope: stored.scope, summary: stored.summary, sources: JSON.parse(stored.sources_json), cost: JSON.parse(stored.cost_json), updatedAt: stored.updated_at, cached: true });
  }
  if (request.method !== 'POST') return responseError('METHOD_NOT_ALLOWED', 'Method not allowed', 405);
  let body: { scope?: unknown };
  try { body = await request.json() as { scope?: unknown }; }
  catch { return responseError('INVALID_SCOPE', 'Invalid scope', 400); }
  if (body.scope !== 'company' && body.scope !== 'person') return responseError('INVALID_SCOPE', 'Invalid scope', 400);
  const scope = body.scope;
  if (scope === 'company') return responseError('SCOPE_REMOVED', '公司情報已停用', 410);
  if (scope === 'person') return responseError('SCOPE_DISABLED', '個人情報暫停服務', 410);

  const card = await env.DB.prepare(`SELECT organization, organization_en, full_name, title FROM received_cards WHERE uuid = ? AND deleted_at IS NULL`)
    .bind(uuid).first<{ organization?: string; organization_en?: string; full_name?: string; title?: string; user_email?: string }>();
  if (!card) return responseError('CARD_NOT_FOUND', 'Card not found', 404);
  const owner = await env.DB.prepare(`SELECT uuid FROM received_cards WHERE uuid = ? AND user_email = ? AND deleted_at IS NULL`)
    .bind(uuid, userResult.email).first();
  if (!owner) return responseError('FORBIDDEN', 'Card access denied', 403);

  const organization = typeof card.organization === 'string' ? card.organization : '';
  const organizationEn = typeof card.organization_en === 'string' ? card.organization_en : undefined;
  const fullName = typeof card.full_name === 'string' ? card.full_name : '';
  const title = typeof card.title === 'string' ? card.title : undefined;
  if (scope === 'person' && !fullName.trim()) return responseError('NO_PERSON_NAME', 'Person information unavailable', 422);

  // KV supports expiring counters, but no atomic increment/transaction. This
  // reservation is conservative and not concurrency-safe; schema changes are prohibited.
  const dayKey = new Date().toISOString().slice(0, 10);
  const cardDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(uuid));
  const cardRef = Array.from(new Uint8Array(cardDigest).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
  const cardCounter = budgetKey('card', scope, cardRef, dayKey);
  const systemCounter = budgetKey('system', scope, cardRef, dayKey);
  const cardSpent = Number(await env.KV.get(cardCounter) ?? '0');
  const systemSpent = Number(await env.KV.get(systemCounter) ?? '0');
  const cardLimit = PERSON_CARD_DAILY_LIMIT;
  const reserveEstimate = estimateCostUsd({ xCalls: 1 });
  if (cardSpent + reserveEstimate > cardLimit || systemSpent + reserveEstimate > SYSTEM_DAILY_LIMIT)
    return responseError('BUDGET_EXCEEDED', 'Daily intelligence budget exceeded', 429);
  await Promise.all([
    env.KV.put(cardCounter, String(cardSpent + reserveEstimate), { expirationTtl: DAY * 2 }),
    env.KV.put(systemCounter, String(systemSpent + reserveEstimate), { expirationTtl: DAY * 2 }),
  ]);

  if (!env.XAI_API_KEY) return responseError('SERVICE_DISABLED', 'Intelligence unavailable', 503);
  const { body: payload } = buildMinimizedSearchPayload({
    full_name: fullName, organization, title, allowPersonName: true, tools: ['x' as const, 'web' as const],
    maxTurns: 1,
  });
  const startedAt = Date.now();
  let result: GrokSearchResult;
  const xCallHistory: number[] = [];
  let attempts = 0;
  const maxElapsedMs = 60000;
  const searchTimeoutMs = () => Math.max(0, Math.min(PERSON_REQUEST_TIMEOUT_MS, maxElapsedMs - (Date.now() - startedAt)));
  try {
    attempts = 1;
    result = await grokSearch(env.XAI_API_KEY, payload, { timeoutMs: searchTimeoutMs() });
    if (scope === 'person') {
      xCallHistory.push(result.usage.xSearchCalls);
      if (result.usage.xSearchCalls + result.usage.webSearchCalls === 0 && searchTimeoutMs() > 0) {
        attempts = 2;
        const retryPayload = structuredClone(payload) as { input?: Array<{ content?: string }> };
        if (retryPayload.input?.[0]) {
           retryPayload.input[0].content = `You have not used either tool yet. You MUST follow the required web_search then x_search sequence before answering. ${retryPayload.input[0].content ?? ''}`;
        }
        result = await grokSearch(env.XAI_API_KEY, retryPayload, { timeoutMs: searchTimeoutMs() });
        xCallHistory.push(result.usage.xSearchCalls);
      }
    }
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'AbortError' || /timeout|timed out/i.test(error.message));
    const errorCode = timedOut ? 'UPSTREAM_TIMEOUT' : error instanceof Error ? 'ERROR' : 'UNKNOWN_ERROR';
    const outcome = timedOut ? 'timeout' : 'error';
    await recordAttempt(env, { cardUuid: uuid, scope, outcome, errorCode, elapsedMs: Date.now() - startedAt,
      webCalls: 0, xCalls: 0, citationCount: 0, validSourceCount: 0, estimatedUsd: reserveEstimate });
    console.log('[AdvancedIntel] metrics', JSON.stringify({
      scope, outcome,
      inputTokens: 0, outputTokens: 0,
      webCalls: 0, xCalls: 1,
      estimatedUsd: reserveEstimate,
      usageUnverified: false, usageConflict: false,
      citationCount: 0, validSourceCount: 0,
      toolTypes: ['x_search', 'web_search'],
      usedSource: 'none',
      outputTypes: '',
      attempts, xCallHistory,
      elapsedMs: Date.now() - startedAt, errorCode,
    }));
    if (timedOut) return responseError('UPSTREAM_TIMEOUT', '查詢逾時，請再試一次', 504);
    throw error;
  }
  const emitMetrics = async (outcome: AttemptData['outcome'], errorCode?: string, validSourceCount = 0) => {
    const metrics = {
      scope, outcome,
      inputTokens: result.usage.inputTokens ?? 0,
      outputTokens: result.usage.outputTokens ?? 0,
      estimatedUsd: estimateCostUsd({ inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, webCalls: result.usage.webSearchCalls, xCalls: result.usage.xSearchCalls }),
      webCalls: result.usage.webSearchCalls,
      xCalls: result.usage.xSearchCalls,
      usageUnverified: Boolean(result.usage.usageUnverified),
      usageConflict: Boolean(result.usage.usageConflict),
      citationCount: result.citations?.length ?? 0,
      validSourceCount,
      toolTypes: ['x_search', 'web_search'],
      usedSource: result.usedSource ?? 'none',
       outputTypes: result.outputTypes ?? '', candidateLens: result.candidateLens ?? {},
      attempts, xCallHistory,
      elapsedMs: Date.now() - startedAt, errorCode,
    };
    console.log('[AdvancedIntel] metrics', JSON.stringify(metrics));
    await recordAttempt(env, { cardUuid: uuid, scope, outcome, errorCode,
      webCalls: metrics.webCalls, xCalls: metrics.xCalls, citationCount: metrics.citationCount,
      validSourceCount, inputTokens: metrics.inputTokens, outputTokens: metrics.outputTokens,
      estimatedUsd: metrics.estimatedUsd, elapsedMs: metrics.elapsedMs,
      rawTextLen: result.evidenceText?.length ?? 0,
      rawLineCount: result.evidenceText?.split(/\r\n|\r|\n/).filter(line => line.trim()).length ?? 0,
      outputTypes: result.outputTypes ?? '', responseShape: JSON.stringify({
        shape: result.responseShape ? JSON.parse(result.responseShape) : null,
        candidateLens: result.candidateLens ?? {},
        usedSource: result.usedSource ?? 'none',
      }) });
  };
  const toolCalls = scope === 'person'
    ? result.usage.webSearchCalls + result.usage.xSearchCalls
    : result.usage.webSearchCalls;
  if (toolCalls === 0) {
    await emitMetrics('tool_not_executed', 'TOOL_NOT_EXECUTED');
    return responseError('TOOL_NOT_EXECUTED', 'Search tool was not executed', 422);
  }
  if (result.usage.usageUnverified || result.usage.usageConflict) {
    await emitMetrics('usage_unverified', 'USAGE_UNVERIFIED');
    return responseError('USAGE_UNVERIFIED', 'Search usage could not be verified', 422);
  }
  const sources = result.citations.filter(isValidSource).filter(s => {
    try { return new URL(s.uri).protocol === 'https:'; } catch { return false; }
  });
  if (toolCalls > MAX_TOOL_CALLS) {
    await emitMetrics('tool_call_limit', 'COST_LIMIT_EXCEEDED', sources.length);
    return responseError('COST_LIMIT_EXCEEDED', `Tool call limit exceeded (max ${MAX_TOOL_CALLS})`, 422);
  }
  let summary = toPlainSummary(result.evidenceText, MAX_SUMMARY_CHARS);
  const hasContent = (value: string | null, raw: string | null) => typeof value === 'string' && typeof raw === 'string'
    && value.trim().toUpperCase() !== 'NO_RESULTS' && value.trim().length >= MIN_SUMMARY_CHARS;
  if (!hasContent(summary, result.evidenceText) && searchTimeoutMs() > 0) {
    attempts++;
    const retryPayload = structuredClone(payload) as { input?: Array<{ content?: string }> };
    if (retryPayload.input?.[0]) {
      retryPayload.input[0].content = `Your previous response did not contain usable cited information. Search again and provide cited facts. ${retryPayload.input[0].content ?? ''}`;
    }
    result = await grokSearch(env.XAI_API_KEY, retryPayload, { timeoutMs: searchTimeoutMs() });
    summary = toPlainSummary(result.evidenceText, MAX_SUMMARY_CHARS);
  }
  if (!hasContent(summary, result.evidenceText)) {
    await emitMetrics('no_sources', 'NO_CONTENT', sources.length);
    return responseError('NO_CONTENT', '查無可用情報', 422);
  }
  const data = {
    scope, summary, sources,
    cost: {
      webCalls: result.usage.webSearchCalls, xCalls: result.usage.xSearchCalls,
      inputTokens: result.usage.inputTokens ?? 0, outputTokens: result.usage.outputTokens ?? 0,
      estimatedUsd: estimateCostUsd({ inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, webCalls: result.usage.webSearchCalls, xCalls: result.usage.xSearchCalls }),
    },
  };
  const updatedAt = new Date().toISOString();
  if (scope === 'person') {
    await env.DB.prepare(`INSERT INTO card_advanced_intel (card_uuid, scope, summary, sources_json, model, cost_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(card_uuid, scope) DO UPDATE SET summary=excluded.summary, sources_json=excluded.sources_json, model=excluded.model, cost_json=excluded.cost_json, updated_at=excluded.updated_at`)
      .bind(uuid, scope, summary, JSON.stringify(sources), 'grok-4.7', JSON.stringify(data.cost), updatedAt, updatedAt).run();
  }
  await emitMetrics('ok', undefined, sources.length);
  return jsonResponse({ ...data, cached: false, updatedAt });
}

export async function handleAdvancedIntel(request: Request, env: Env, uuid: string): Promise<Response> {
  let scope = 'unknown';
  try {
    if (request.method === 'POST') {
      try {
        const body = await request.clone().json() as { scope?: unknown };
        if (body.scope === 'person' || body.scope === 'company') scope = body.scope;
      } catch { /* Internal handler returns the established invalid-body response. */ }
    } else if (request.method === 'GET') {
      const query = new URL(request.url).searchParams.get('scope') ?? 'person';
      if (query === 'person' || query === 'company') scope = query;
    }
    const response = await handleAdvancedIntelInternal(request, env, uuid);
    // Search attempts are recorded at their diagnostic emission site. Early gates
    // (auth, validation, ownership, cache, budget) have no search metrics.
    if (request.method === 'POST') {
      const body = await response.clone().json().catch(() => null) as any;
      const code = typeof body?.error?.code === 'string' ? body.error.code : '';
      if (code === 'SCOPE_REMOVED' || code === 'SCOPE_DISABLED') return response;
      if (response.status !== 200 || body?.data?.cached === true) {
        if (!['TOOL_NOT_EXECUTED', 'USAGE_UNVERIFIED', 'NO_VERIFIED_SOURCES', 'NO_CONTENT', 'COST_LIMIT_EXCEEDED'].includes(code)) {
          const outcome = code === 'BUDGET_EXCEEDED' ? 'cost_limit' : code === 'UPSTREAM_TIMEOUT' ? 'timeout' : 'error';
          await recordAttempt(env, { cardUuid: uuid, scope, outcome, errorCode: code || 'REQUEST_REJECTED' });
        }
      }
    }
    return response;
  } catch (error) {
    await recordAttempt(env, { cardUuid: uuid, scope, outcome: 'error', errorCode: error instanceof Error ? 'ERROR' : 'UNKNOWN_ERROR' });
    throw error;
  }
}
