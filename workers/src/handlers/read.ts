// Read Handler: GET /api/read
// BDD Specification: Phase 2 Task 2.2
// Implements secure card data reading with session validation

import type { Env, ReadSession, CardData } from '../types';
import { EnvelopeEncryption } from '../crypto/envelope';
import { logEvent } from '../utils/audit';
import { errorResponse } from '../utils/response';

/**
 * Decrypt a card's payload.
 *
 * Decrypted card data is deliberately NOT cached in KV: KV would hold plaintext PII outside
 * the envelope encryption, and the cache saved almost nothing (the encrypted row is already
 * read from D1 on every request; only two AES-GCM operations were avoided).
 */
async function decryptCardData(
  env: Env,
  encryptedPayload: string,
  wrappedDek: string
): Promise<CardData> {
  const envelope = new EnvelopeEncryption();
  await envelope.initialize(env);
  return await envelope.decryptCard(encryptedPayload, wrappedDek) as CardData;
}

// CORS allowed origins whitelist
function getCardCorsHeaders(request: Request, env: Env): HeadersInit {
  const allowedOrigins = [
    'http://localhost:8788',
    'http://localhost:8787',
    env.WORKER_URL
  ];
  
  // Staging: support both worker and custom domain
  if (env.ENVIRONMENT === 'staging') {
    allowedOrigins.push('https://db-card.sfan-tech.com');
  }
  
  const origin = request.headers.get('Origin');
  if (origin && allowedOrigins.includes(origin)) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Credentials': 'true'
    };
  }
  return {};
}

/**
 * Session validation result
 */
interface SessionValidation {
  valid: boolean;
  reason?: 'session_expired' | 'session_revoked' | 'max_reads_exceeded' | 'session_not_found';
  message?: string;
}

/**
 * Validate ReadSession
 * Checks: expires_at, revoked_at, reads_used vs max_reads (concurrent limit)
 */
function validateSession(session: ReadSession | null): SessionValidation {
  if (!session) {
    return {
      valid: false,
      reason: 'session_not_found',
      message: 'Session 不存在'
    };
  }

  const now = Date.now();

  // Check expiration
  if (session.expires_at < now) {
    return {
      valid: false,
      reason: 'session_expired',
      message: '請再次碰卡以重新取得授權'
    };
  }

  // Check revocation
  if (session.revoked_at !== undefined && session.revoked_at !== null) {
    return {
      valid: false,
      reason: 'session_revoked',
      message: '此授權已被撤銷'
    };
  }

  // Check max_reads (concurrent read limit)
  if (session.reads_used >= session.max_reads) {
    return {
      valid: false,
      reason: 'max_reads_exceeded',
      message: '已達同時讀取數上限'
    };
  }

  return { valid: true };
}

/**
 * GET /api/read?uuid=card-123&session=sess-valid
 *
 * BDD Scenarios:
 * 1. Valid session -> 200 + decrypted card data
 * 2. Expired session -> 403 session_expired
 * 3. Revoked session -> 403 session_revoked
 * 4. Max reads exceeded -> 403 max_reads_exceeded
 * 5. Session not found -> 404 session_not_found
 */
export async function handleRead(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  try {
    const url = new URL(request.url);
    const card_uuid = url.searchParams.get('uuid');
    const session_id = url.searchParams.get('session');

    if (!card_uuid || !session_id) {
      ctx.waitUntil(logEvent(env, 'read', request, card_uuid || undefined, session_id || undefined, {
        error: 'missing_parameters'
      }));
      return errorResponse('invalid_request', '缺少必要參數 uuid 或 session', 400, request);
    }

    const session = await env.DB.prepare(`
      SELECT * FROM read_sessions
      WHERE session_id = ? AND card_uuid = ?
    `).bind(session_id, card_uuid).first<ReadSession>();

    const validation = validateSession(session);
    if (!validation.valid) {
      ctx.waitUntil(logEvent(env, 'read', request, card_uuid, session_id, {
        error: validation.reason
      }));
      const statusCode = validation.reason === 'session_not_found' ? 404 : 403;
      return errorResponse(validation.reason!, validation.message!, statusCode, request);
    }

    const card = await env.DB.prepare(`
      SELECT uuid, encrypted_payload, wrapped_dek, key_version
      FROM cards
      WHERE uuid = ?
    `).bind(card_uuid).first<{
      uuid: string;
      encrypted_payload: string;
      wrapped_dek: string;
      key_version: number;
    }>();

    if (!card) {
      ctx.waitUntil(logEvent(env, 'read', request, card_uuid, session_id, {
        error: 'card_not_found'
      }));
      return errorResponse('card_not_found', '名片不存在或已刪除', 404, request);
    }

    let cardData: CardData;
    try {
      cardData = await decryptCardData(env, card.encrypted_payload, card.wrapped_dek);
    } catch (error) {
      ctx.waitUntil(logEvent(env, 'read', request, card_uuid, session_id, {
        error: 'decryption_failed',
        message: error instanceof Error ? error.message : 'Unknown error'
      }));
      return errorResponse('internal_error', '解密失敗', 500, request);
    }

    const updateResult = await env.DB.prepare(`
      UPDATE read_sessions
      SET reads_used = reads_used + 1
      WHERE session_id = ?
        AND reads_used < max_reads
        AND expires_at > ?
        AND revoked_at IS NULL
      RETURNING reads_used, max_reads
    `).bind(session_id, Date.now()).first<{ reads_used: number; max_reads: number }>();

    if (!updateResult) {
      ctx.waitUntil(logEvent(env, 'read', request, card_uuid, session_id, {
        error: 'session_invalid_or_exhausted'
      }));
      return errorResponse('session_invalid', 'Session 已失效或達讀取上限', 403, request);
    }

    const reads_remaining = updateResult.max_reads - updateResult.reads_used;

    ctx.waitUntil(logEvent(env, 'read', request, card_uuid, session_id, {
      reads_used: session!.reads_used + 1,
      reads_remaining
    }));

    const responseData = {
      data: cardData,
      session_info: {
        reads_remaining,
        expires_at: session!.expires_at
      }
    };

    return new Response(JSON.stringify({
      success: true,
      ...responseData
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'max-age=10, stale-while-revalidate=30, private',
        'Vary': 'Accept-Encoding',
        ...(request ? getCardCorsHeaders(request, env) : {})
      }
    });

  } catch (error) {
    console.error('Read handler error:', error);
    ctx.waitUntil(logEvent(env, 'read', request, undefined, undefined, {
      error: 'internal_error',
      message: error instanceof Error ? error.message : 'Unknown error'
    }));
    return errorResponse('internal_error', '伺服器錯誤', 500, request);
  }
}
