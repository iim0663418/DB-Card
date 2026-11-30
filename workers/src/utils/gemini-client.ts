/**
 * Shared Gemini REST client.
 *
 * Single place that knows the base URL, the auth header (`x-goog-api-key`, never a URL
 * query param so the key cannot leak into logs) and JSON serialisation.
 *
 * Deliberately thin: every function returns the raw `Response`. Error handling, retries,
 * timeouts and PII-safe logging differ per feature and stay with the caller.
 */

import { parseGeminiJSON } from './ocr-helpers';

export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

interface GeminiRequestInit {
  method?: 'POST' | 'GET' | 'DELETE';
  /** JSON-serialisable request body (omit for GET/DELETE). */
  body?: unknown;
  signal?: AbortSignal;
}

/** Low-level request. `path` is relative to the v1beta base, e.g. `models/x:generateContent`. */
export function geminiRequest(
  apiKey: string,
  path: string,
  { method = 'POST', body, signal }: GeminiRequestInit = {},
): Promise<Response> {
  const headers: Record<string, string> = { 'x-goog-api-key': apiKey };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(`${GEMINI_API_BASE}/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
}

export function geminiGenerateContent(
  apiKey: string,
  model: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  return geminiRequest(apiKey, `models/${model}:generateContent`, { body, signal });
}

export function geminiEmbedContent(
  apiKey: string,
  model: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  return geminiRequest(apiKey, `models/${model}:embedContent`, { body, signal });
}

export function geminiBatchGenerateContent(
  apiKey: string,
  model: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  return geminiRequest(apiKey, `models/${model}:batchGenerateContent`, { body, signal });
}

const SAFETY_FINISH_REASONS = new Set(['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII']);

/** Non-PII diagnostics only. Never put candidate text, prompts or card data in here. */
function diagnostics(data: any) {
  const candidate = data?.candidates?.[0];
  return {
    finishReason: candidate?.finishReason,
    blockReason: data?.promptFeedback?.blockReason,
    usageMetadata: data?.usageMetadata,
    modelVersion: data?.modelVersion,
  };
}

/**
 * Text of the first candidate: all non-thought text parts joined (the model may split one answer
 * across several parts, e.g. with grounding). Throws a classified Error (prefixes understood by
 * mapGeminiError) when there is no usable text, after logging non-PII diagnostics.
 */
export function extractCandidateText(data: any, label: string): string {
  const candidate = data?.candidates?.[0];
  const finishReason: string | undefined = candidate?.finishReason;
  const parts: any[] = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const text = parts.filter(p => typeof p?.text === 'string' && !p.thought).map(p => p.text).join('');

  if (finishReason === 'MAX_TOKENS') {
    console.error(`[${label}] Response truncated (MAX_TOKENS)`, JSON.stringify(diagnostics(data)));
    throw new Error('Response truncated due to token limit');
  }

  if (!text) {
    console.error(`[${label}] Gemini returned no text`, JSON.stringify(diagnostics(data)));
    const blockReason: string | undefined = data?.promptFeedback?.blockReason;
    if (blockReason === 'SAFETY' || (finishReason && SAFETY_FINISH_REASONS.has(finishReason))) {
      throw new Error('SAFETY_FILTER: Content blocked by safety filters');
    }
    if (blockReason === 'OTHER') {
      throw new Error('QUOTA_OR_LIMIT: Request blocked due to API quota, rate limit, or image quality issues');
    }
    if (blockReason) throw new Error(`UNKNOWN_BLOCK: Request blocked with reason: ${blockReason}`);
    throw new Error('No result from Gemini');
  }

  return text;
}

/**
 * extractCandidateText + tolerant JSON parsing (fences, trailing commas, surrounding prose,
 * truncated tails). On parse failure logs only non-PII diagnostics and throws
 * 'Invalid response format' (SyntaxError messages can echo card text).
 */
export function parseGeminiJsonResponse<T = unknown>(
  data: any,
  label: string,
  expect: 'object' | 'array' = 'object',
): T {
  const text = extractCandidateText(data, label);
  try {
    return parseGeminiJSON(text, expect) as T;
  } catch (error) {
    console.error(`[${label}] JSON parse failed`, JSON.stringify({
      errorName: error instanceof Error ? error.name : 'unknown',
      textLength: text.length,
      ...diagnostics(data),
    }));
    throw new Error('Invalid response format');
  }
}
