/**
 * Shared Gemini REST client.
 *
 * Single place that knows the base URL, the auth header (`x-goog-api-key`, never a URL
 * query param so the key cannot leak into logs) and JSON serialisation.
 *
 * Deliberately thin: every function returns the raw `Response`. Error handling, retries,
 * timeouts and PII-safe logging differ per feature and stay with the caller.
 */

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

/** Text of the first part of the first candidate, or undefined if absent. */
export function firstCandidateText(data: any): string | undefined {
  return data?.candidates?.[0]?.content?.parts?.[0]?.text;
}
