import type { Env, ReceivedCardData } from '../types';
import { geminiEmbedContent } from './gemini-client';

/**
 * Generates structured text for Vectorize embedding from a received card.
 *
 * Uses English field labels for universal compatibility, while preserving
 * the original language of field values (Chinese, Japanese, English, etc.).
 *
 * Example output:
 * ```
 * Name: 張三
 * Company: 台積電 (TSMC)
 * Title: Senior Engineer
 * Department: R&D
 * Company Summary: 全球最大半導體製造商
 * Personal Summary: 10年晶圓製程經驗
 * Contact: john@example.com, +886-2-1234-5678
 * Address: 台北市信義區信義路五段7號
 * Website: https://example.com
 * Note: 專精於先進製程技術
 * ```
 */
export function generateCardText(card: ReceivedCardData): string {
  const sections: string[] = [
    `Name: ${card.full_name}`,
  ];

  if (card.organization) {
    const orgLine = card.organization_en
      ? `Company: ${card.organization} (${card.organization_en})`
      : `Company: ${card.organization}`;
    sections.push(orgLine);
  }

  if (card.title)            sections.push(`Title: ${card.title}`);
  if (card.department)       sections.push(`Department: ${card.department}`);
  if (card.company_summary)  sections.push(`Company Summary: ${card.company_summary}`);
  if (card.personal_summary) sections.push(`Personal Summary: ${card.personal_summary}`);

  const contact = [card.email, card.phone].filter(Boolean).join(', ');
  if (contact) sections.push(`Contact: ${contact}`);

  if (card.address) sections.push(`Address: ${card.address}`);
  if (card.website) sections.push(`Website: ${card.website}`);
  if (card.note)    sections.push(`Note: ${card.note}`);

  return sections.join('\n');
}

/** Vector size shared by the Gemini embedding output and the Vectorize index. */
export const EMBEDDING_DIMENSIONS = 768;

/**
 * Calls the Gemini Embedding API to produce an EMBEDDING_DIMENSIONS-dim vector for `text`.
 * Used for both indexing and query-time embedding. Pass `signal` to bound latency.
 *
 * @throws {Error} when the API returns a non-OK status (or the signal aborts).
 */
export async function generateEmbedding(env: Env, text: string, signal?: AbortSignal): Promise<number[]> {
  const response = await geminiEmbedContent(env.GEMINI_API_KEY, env.GEMINI_EMBEDDING_MODEL, {
    content: { parts: [{ text }] },
    outputDimensionality: EMBEDDING_DIMENSIONS,
  }, signal);

  if (!response.ok) {
    const errorBody = await response.text().catch(() => '');
    let upstreamStatus = 'UNKNOWN';
    try { upstreamStatus = String((JSON.parse(errorBody) as any)?.error?.status ?? 'UNKNOWN'); } catch { /* non-JSON */ }
    // Never log the raw body: a 400 can echo the input text (card PII).
    console.error('[Embedding API Error]', {
      status: response.status,
      upstreamStatus,
      model: env.GEMINI_EMBEDDING_MODEL,
      inputTextLength: text.length,
    });
    throw new Error(`Embedding API failed: ${response.status}`);
  }

  const data = await response.json() as { embedding: { values: number[] } };
  return data.embedding.values;
}
