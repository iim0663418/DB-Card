/**
 * Retriever: Semantic Search via Vectorize + Gemini embeddings
 * Extracted from SearchAgent (Phase 2 modularization)
 */

import type { Env } from '../../../types';
import type { SearchResult } from '../types';
import { EMBEDDING_DIMENSIONS, generateEmbedding } from '../../../utils/embedding';

const SCORE_THRESHOLD = 0.7;

/**
 * Semantic search using Vectorize ANN + Gemini text embeddings.
 * Returns an empty array if Vectorize or GEMINI_API_KEY is unavailable.
 */
export async function semanticSearch(
  env: Env,
  userEmail: string,
  query: string,
  limit: number,
): Promise<SearchResult[]> {
  if (!env.VECTORIZE || !env.GEMINI_API_KEY) {
    return [];
  }

  try {
    // Generate embedding (throws on API error -> caught below; 2s budget for query latency)
    const queryVector = await generateEmbedding(env, query, AbortSignal.timeout(2000));

    if (!queryVector || queryVector.length !== EMBEDDING_DIMENSIONS) {
      console.error('Invalid embedding dimension');
      return [];
    }

    // Query Vectorize
    const desiredTopK = Math.min(100, limit);
    const useAllMetadata = desiredTopK <= 50;

    const matches = await env.VECTORIZE.query(queryVector, {
      topK: desiredTopK,
      returnMetadata: useAllMetadata ? 'all' : 'indexed',
      filter: { user_email: userEmail },
    });

    const results: SearchResult[] = [];

    for (const match of matches.matches) {
      const card = await env.DB.prepare(
        `SELECT uuid, full_name, organization, title, email, phone, thumbnail_url
         FROM received_cards
         WHERE uuid = ? AND user_email = ? AND deleted_at IS NULL AND merged_to IS NULL`,
      ).bind(match.id, userEmail).first();

      if (card) {
        results.push({
          uuid: card.uuid as string,
          full_name: card.full_name as string,
          organization: card.organization as string,
          title: card.title as string,
          email: card.email as string,
          phone: card.phone as string,
          thumbnail_url: card.thumbnail_url as string | undefined,
          score: match.score,
          match_reason: `semantic: score ${match.score.toFixed(3)}`,
          result_source: 'semantic',
        });
      }
    }

    return results.filter(r => r.score >= SCORE_THRESHOLD);
  } catch (error) {
    console.error('Semantic search failed:', error);
    return [];
  }
}
