// Enrich Handler for Received Cards
// POST /api/user/received-cards/enrich

import type { Env } from '../../../types';
import { verifyOAuth } from '../../../middleware/oauth';
import { jsonResponse, errorResponse } from '../../../utils/response';
import { throwGeminiHttpError } from '../../../utils/ocr-helpers';
import { parseGeminiJsonResponse } from '../../../utils/gemini-client';
import { geminiGenerateContent } from '../../../utils/gemini-client';
import { sanitizeWebsite } from './website';

interface EnrichRequest {
  upload_id?: string;      // Optional: for upload flow
  card_uuid?: string;      // Optional: for post-enrichment
  organization: string;
  full_name: string;
  title?: string;
}

interface EnrichResult {
  // 摘要資訊
  company_summary: string | null;
  sources: Array<{ uri: string; title: string }>;
  // 公司欄位補全
  organization_full: string | null;  // 公司全稱
  organization_en: string | null;    // 公司英文名
  organization_alias: string | null; // 公司別名
  website: string | null;            // 公司網站
  address: string | null;            // 公司地址
}

const ENRICH_SCHEMA = {
  type: 'object',
  properties: {
    company_summary: { type: ['string', 'null'] },
    organization_full: { type: ['string', 'null'] },
    organization_en: { type: ['string', 'null'] },
    organization_alias: { type: ['string', 'null'] },
    website: { type: ['string', 'null'] },
    address: { type: ['string', 'null'] }
  },
  required: ['company_summary', 'organization_full', 'organization_en', 'organization_alias', 'website', 'address']
};

/**
 * Call Gemini API with Google Search Grounding
 */
async function performEnrichment(
  organization: string,
  fullName: string,
  title: string | undefined,
  apiKey: string,
  model: string
): Promise<EnrichResult> {
  const prompt = `請搜尋以下公司的詳細資訊：
公司：${organization}
聯絡人：${fullName}（${title || '職稱未知'}）

請用繁體中文回答，並回傳純 JSON 格式（不要 markdown 標記）：
{
  "company_summary": "公司摘要（100-200字：產業、主要業務、成立年份、規模、營運狀況）",
  "organization_full": "公司完整正式名稱（工商登記全稱）",
  "organization_en": "公司英文正式名稱",
  "organization_alias": "公司常用簡稱或品牌名",
  "website": "官方網站（完整 URL 含 https://）",
  "address": "總部地址（完整地址含郵遞區號）"
}

要求：
- 優先使用官方來源（公司官網、政府登記、證交所）
- 使用近 2 年內資料
- 無法確認的欄位填 null
- organization_full 必須是工商登記的正式全稱
- 不要包含個人隱私
- 不要添加解釋文字`;

  const response = await geminiGenerateContent(apiKey, model, {
    contents: [{ parts: [{ text: prompt }] }],
    tools: [{ google_search: {} }],
    // Constrain output to JSON (same combination as unified-extract: grounding + schema).
    // Thinking tokens count against maxOutputTokens, so cap them to avoid truncation.
    generationConfig: {
      responseMimeType: 'application/json',
      responseJsonSchema: ENRICH_SCHEMA,
      maxOutputTokens: 4096,
      thinkingConfig: { thinkingLevel: 'LOW' }
    }
  });

  if (!response.ok) {
    await throwGeminiHttpError(response, 'Enrich');
  }

  const data = await response.json() as any;
  const candidate = data.candidates?.[0];
  const metadata = candidate?.groundingMetadata;

  // Extract sources
  const sources = metadata?.groundingChunks?.map((chunk: any) => ({
    uri: chunk.web?.uri || '',
    title: chunk.web?.title || ''
  })).filter((s: any) => s.uri) || [];

  const empty: EnrichResult = {
    company_summary: null,
    sources,
    organization_full: null,
    organization_en: null,
    organization_alias: null,
    website: null,
    address: null
  };

  // Enrichment is best-effort: on blocked / truncated / unparseable output return the sources only.
  // parseGeminiJsonResponse logs non-PII diagnostics (finishReason, usage, model) for each failure.
  let result: Record<string, unknown>;
  try {
    result = parseGeminiJsonResponse<Record<string, unknown>>(data, 'Enrich');
  } catch {
    return empty;
  }

  const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
  return {
    company_summary: str(result.company_summary),
    sources,
    organization_full: str(result.organization_full),
    organization_en: str(result.organization_en),
    organization_alias: str(result.organization_alias),
    website: sanitizeWebsite(result.website),
    address: str(result.address)
  };
}

/**
 * Handle POST /api/user/received-cards/enrich
 */
export async function handleEnrich(request: Request, env: Env): Promise<Response> {
  try {
    // 1. Verify OAuth
    const userResult = await verifyOAuth(request, env);
    if (userResult instanceof Response) {
      return userResult;
    }
    const user = userResult;

    // 2. Parse request body
    const body = await request.json() as EnrichRequest;
    
    // Validate: either upload_id or card_uuid must be provided
    if (!body.upload_id && !body.card_uuid) {
      return errorResponse('INVALID_REQUEST', 'upload_id or card_uuid is required', 400);
    }
    
    if (!body.organization || !body.full_name) {
      return errorResponse('INVALID_REQUEST', 'organization and full_name are required', 400);
    }

    // 3. Verify ownership
    if (body.card_uuid) {
      // Post-enrichment: verify card ownership
      const card = await env.DB.prepare(`
        SELECT uuid FROM received_cards 
        WHERE uuid = ? AND user_email = ? AND deleted_at IS NULL AND merged_to IS NULL
      `).bind(body.card_uuid, user.email).first();
      
      if (!card) {
        return errorResponse('CARD_NOT_FOUND', 'Card not found', 404);
      }
    } else if (body.upload_id) {
      // Upload flow: verify upload_id exists and not consumed
      const upload = await env.DB.prepare(`
        SELECT upload_id, user_email, consumed, expires_at
        FROM temp_uploads
        WHERE upload_id = ? AND user_email = ? AND consumed = 0
      `).bind(body.upload_id, user.email).first();

      if (!upload) {
        return errorResponse('INVALID_UPLOAD_ID', 'Upload not found or already consumed', 404);
      }

      // Check expiration
      const now = Date.now();
      const expiresAt = parseInt(upload.expires_at as string);
      if (expiresAt < now) {
        return errorResponse('UPLOAD_EXPIRED', 'Upload has expired', 410);
      }
    }

    // 4. Perform enrichment (best-effort, don't fail on error)
    let enrichResult: EnrichResult;
    try {
      enrichResult = await performEnrichment(
        body.organization,
        body.full_name,
        body.title,
        env.GEMINI_API_KEY,
        env.GEMINI_LITE_MODEL
      );
    } catch (error) {
      // FAILED_PRECONDITION (412) 為帳號/計費/區域層前置條件，屬持續性問題。
      // enrich 設計為 best-effort 可降級，此處吞掉例外並回傳空結果。
      // 若 412 持續出現，應從 console log 告警追查根因，不應對使用者重試。
      console.error('Enrichment error (non-fatal):', error);
      // Return empty result on error (best-effort)
      enrichResult = {
        company_summary: null,
        
        sources: [],
        organization_full: null,
        organization_en: null,
        organization_alias: null,
        website: null,
        address: null
      };
    }

    // 5. Return result
    return jsonResponse(enrichResult);

  } catch (error) {
    console.error('Enrich handler error:', error);
    const message = error instanceof Error ? error.message : 'Failed to enrich card data';
    return errorResponse('ENRICH_FAILED', message, 500);
  }
}
