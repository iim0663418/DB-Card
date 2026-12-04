// GET /api/user/share-scope
// Tells the UI whether the caller may share cards (has a domain share scope), so the
// share toggle can be hidden instead of failing with 403 SHARE_NOT_ALLOWED when used.
// Authorization is still enforced server-side in the share/list handlers.

import type { Env } from '../../types';
import { verifyOAuth } from '../../middleware/oauth';
import { jsonResponse, errorResponse } from '../../utils/response';
import { getShareScopeDomain } from '../../utils/share-scope';

export async function handleGetShareScope(request: Request, env: Env): Promise<Response> {
  try {
    const userResult = await verifyOAuth(request, env);
    if (userResult instanceof Response) return userResult;

    const scopeDomain = await getShareScopeDomain(env.DB, userResult.email);
    return jsonResponse({ can_share: scopeDomain !== null }, 200, request);
  } catch (error) {
    console.error('Share scope error:', error);
    return errorResponse('SHARE_SCOPE_FAILED', 'Failed to resolve share scope', 500, request);
  }
}
