import type { Env } from '../../../types';
import { extractWithClairic, flattenClairicAnswers, CARD_INSTRUCTIONS } from '../../../utils/clairic-client';
import { transcribeCard } from '../../../utils/card-ocr';

export interface ShadowMeta {
  passes: number; inputTokens: number; outputTokens: number; stateTokens?: number;
  imageTokens?: number; schemaTokens?: number; latencyMs: number; truncated: boolean;
  fieldNonNullCount: number; spanCoverage: number; spanEligibleCount: number; spanHitCount: number; errorCode?: string;
  ocrChars?: number; ocrLatencyMs?: number;
}
const SPAN_ELIGIBLE = ['full_name', 'phone', 'email'] as const;
export function getSpanCoverage(spanMeta: Record<string, { hasSpan: boolean } | undefined>) {
  const eligible = SPAN_ELIGIBLE.map(k => spanMeta[k]).filter((s): s is { hasSpan: boolean } => Boolean(s));
  const hits = eligible.filter(s => s.hasSpan).length;
  return { spanCoverage: eligible.length ? hits / eligible.length : 0, spanEligibleCount: eligible.length, spanHitCount: hits };
}
export function logClairicShadow(meta: ShadowMeta | ({ errorCode: string; [k: string]: unknown })): void {
  console.log(JSON.stringify({ event: 'clairic_shadow', ...meta }));
}
export async function runClairicShadow(env: Env, input: { imageBase64: string; mimeType: string }, deadline: number): Promise<void> {
  if (!env.AI) return;
  const started = Date.now();
  let ocrChars = 0;
  let ocrLatencyMs = 0;
  let ocrErrorCode: string | undefined;
  let state: string | undefined;
  try {
    const ocr = await transcribeCard(env.AI, input, { timeoutMs: Math.max(1, deadline - Date.now()) });
    state = ocr.text;
    ocrChars = ocr.text.length;
    ocrLatencyMs = ocr.latencyMs;
  } catch (error) {
    ocrErrorCode = error instanceof Error && /^OCR_[A-Z_]+/.test(error.message) ? error.message.split(':')[0] : 'OCR_ERROR';
  }
  try {
    const raw = await extractWithClairic(env.AI, { ...input, instructions: CARD_INSTRUCTIONS, ...(state ? { state } : {}) }, { timeoutMs: Math.max(1, deadline - Date.now()) });
    const flattened = flattenClairicAnswers(raw);
    const spanMetrics = getSpanCoverage(flattened.spanMeta);
    logClairicShadow({
      passes: raw.usage.passes, inputTokens: raw.usage.inputTokens, outputTokens: raw.usage.outputTokens,
      stateTokens: raw.usage.stateTokens, imageTokens: raw.usage.imageTokens, schemaTokens: raw.usage.schemaTokens,
      ocrChars, ocrLatencyMs, ...(ocrErrorCode ? { ocrErrorCode } : {}),
      latencyMs: Date.now() - started, truncated: raw.truncated,
      fieldNonNullCount: Object.values(flattened.fields).filter(v => v != null).length,
      ...spanMetrics,
    });
  } catch (error) {
    const code = error instanceof Error && /^CLAIRIC_[A-Z_]+/.test(error.message) ? error.message : 'CLAIRIC_ERROR';
    const errorName = error instanceof Error ? error.name : typeof error;
    const rawMessage = String(
      error && typeof error === 'object' && 'message' in error ? error.message ?? '' : '',
    );
    const redactedMessage = /data:|base64|;base64,/i.test(rawMessage) ||
      (rawMessage.length > 200 && /^[A-Za-z0-9+/=]{100,}$/.test(rawMessage))
      ? '[redacted]'
      : rawMessage.replace(/\S+@\S+|\d{10,}/g, '[redacted]');
    logClairicShadow({
      errorCode: code,
      ocrChars, ocrLatencyMs, ...(ocrErrorCode ? { ocrErrorCode } : {}),
      errorName,
      errorMessage: redactedMessage.slice(0, 160),
      hasAi: Boolean(env.AI),
      modelId: '@cf/cloudflare/clairic',
      imageBytes: input.imageBase64 ? input.imageBase64.length : 0,
    });
  }
}
