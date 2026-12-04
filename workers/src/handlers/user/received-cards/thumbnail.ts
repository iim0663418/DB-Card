// Thumbnail Handler for Received Cards
// GET /api/user/received-cards/:uuid/thumbnail

import type { Env } from '../../../types';
import { verifyOAuth } from '../../../middleware/oauth';
import { errorResponse } from '../../../utils/response';
import { CARD_IMAGE_CACHE_CONTROL } from '../../../utils/card-image-cache';
import { getShareScopeDomain, ownerInScopeSql } from '../../../utils/share-scope';

/**
 * Handle GET /api/user/received-cards/:uuid/thumbnail
 */
export async function handleGetThumbnail(
  request: Request,
  env: Env,
  uuid: string
): Promise<Response> {
  try {
    // 1. Verify OAuth
    const userResult = await verifyOAuth(request, env);
    if (userResult instanceof Response) {
      return userResult;
    }
    const user = userResult;

    // Shared cards are only reachable from within the caller's own domain scope
    const scopeDomain = await getShareScopeDomain(env.DB, user.email);

    // 2. Fetch card from database (with tenant isolation)
    const card = await env.DB.prepare(`
      SELECT thumbnail_url
      FROM received_cards
      WHERE uuid = ? AND deleted_at IS NULL AND merged_to IS NULL
        AND (
          user_email = ?
          OR EXISTS (
            SELECT 1 FROM shared_cards WHERE card_uuid = ? AND owner_email != ?
              AND ${ownerInScopeSql('owner_email')}
          )
        )
    `)
      .bind(uuid, user.email, uuid, user.email, scopeDomain)
      .first();

    if (!card) {
      return errorResponse('NOT_FOUND', 'Card not found', 404);
    }

    if (!card.thumbnail_url) {
      return errorResponse('NOT_FOUND', 'Thumbnail not available', 404);
    }

    // 3. Fetch thumbnail from R2
    const thumbnailObj = await env.PHYSICAL_CARDS.get(card.thumbnail_url as string);

    if (!thumbnailObj) {
      return errorResponse('NOT_FOUND', 'Thumbnail not found in storage', 404);
    }

    // 4. Return thumbnail with cache headers
    // Note: Thumbnails are JPEG (Safari compatibility)
    return new Response(thumbnailObj.body, {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': CARD_IMAGE_CACHE_CONTROL,
        // No CORS header: the app loads these same-origin via <img>, and a wildcard would let any
        // site embed/read an authenticated resource response if cookies ever became cross-site.
      },
    });
  } catch (error) {
    console.error('[Thumbnail] Error:', error);
    return errorResponse('THUMBNAIL_FAILED', 'Failed to retrieve thumbnail', 500);
  }
}
