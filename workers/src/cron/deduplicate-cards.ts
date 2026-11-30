import type { Env } from '../types';
import { cosineSimilarity, getVectorsByIds } from '../utils/vector-similarity';
import { EMBEDDING_DIMENSIONS } from '../utils/embedding';

/**
 * 漏斗式名片去重（每日 02:00 UTC 執行）
 * 階段 1: Blocking → 階段 2a: Email+姓名完全相同 → 階段 2b: String Matching → 階段 3: Vectorize（皆為本地計算，不呼叫 Gemini）
 */
export async function deduplicateCards(env: Env): Promise<{ merged: number }> {
  let merged = 0;
  const processedPairs = new Set<string>();
  const mergedCards = new Set<string>();

  const users = await env.DB.prepare(`
    SELECT DISTINCT user_email 
    FROM received_cards 
    WHERE deleted_at IS NULL AND merged_to IS NULL
  `).all();

  for (const user of users.results) {
    const cards = await env.DB.prepare(`
      SELECT * FROM received_cards
      WHERE user_email = ? 
        AND deleted_at IS NULL 
        AND merged_to IS NULL
      ORDER BY created_at DESC
    `).bind((user as any).user_email).all();

    // 階段 1: Blocking
    const blocks = groupByBlocking(cards.results);

    for (const block of blocks) {
      if (block.length < 2) continue;

      const activeCards = block.filter(c => !mergedCards.has((c as any).uuid));

      for (let i = 0; i < activeCards.length; i++) {
        for (let j = i + 1; j < activeCards.length; j++) {
          const cardA = activeCards[i] as any;
          const cardB = activeCards[j] as any;

          const pairKey = [cardA.uuid, cardB.uuid].sort().join('|');
          if (processedPairs.has(pairKey)) continue;
          processedPairs.add(pairKey);

          // 階段 2a: 確定性規則 - Email 與姓名皆相同即視為同一人
          if (isSameEmailAndName(cardA, cardB)) {
            await mergeCards(env, cardA, cardB, {
              score: 100,
              reason: 'Exact match: same email and name'
            });
            mergedCards.add(cardB.uuid);
            merged++;
            continue;
          }

          // 階段 2b: String Matching
          const stringSimilarity = calculateStringSimilarity(cardA, cardB);

          if (stringSimilarity.score > 90) {
            await mergeCards(env, cardA, cardB, stringSimilarity);
            mergedCards.add(cardB.uuid);
            merged++;
            continue;
          }

          if (stringSimilarity.score < 50) continue;

          // 階段 2.5: Vectorize 上下文增強（50-90 分數區間）
          if (stringSimilarity.score >= 50 && stringSimilarity.score <= 90) {
            // 1. 查詢公司關係
            const companyResult = await checkCompanyRelationship(
              env,
              cardA.organization || '',
              cardB.organization || ''
            );

            // 2. 查詢人名變體
            const personResult = await checkPersonIdentity(env, cardA, cardB);

            // 3. 綜合判斷
            if (companyResult.isSameCompany && personResult.isSamePerson) {
              // 同公司 + 同人 = 高信心度合併
              await mergeCards(env, cardA, cardB, {
                score: Math.max(95, personResult.confidence),
                reason: `Vectorize: same person, same company (${personResult.reason})`
              });
              mergedCards.add(cardB.uuid);
              merged++;
              continue;
            }

            if (personResult.isSamePerson && personResult.confidence > 85) {
              // 高信心度人名匹配（可能轉職）
              await mergeCards(env, cardA, cardB, {
                score: personResult.confidence,
                reason: `Vectorize: same person (${personResult.reason})`
              });
              mergedCards.add(cardB.uuid);
              merged++;
              continue;
            }

            if (companyResult.isSameCompany && stringSimilarity.score > 70) {
              // 同公司 + 中等字串相似度
              await mergeCards(env, cardA, cardB, {
                score: 90,
                reason: `Vectorize: same company + string match (${stringSimilarity.score})`
              });
              mergedCards.add(cardB.uuid);
              merged++;
              continue;
            }
          }

          // 階段 3: Vectorize Similarity
          const vectorSimilarity = await queryVectorizeSimilarity(
            env,
            cardA.uuid,
            cardB.uuid
          );

          if (vectorSimilarity.score > 0.85) {
            await mergeCards(env, cardA, cardB, vectorSimilarity);
            mergedCards.add(cardB.uuid);
            merged++;
            continue;
          }
        }
      }
    }
  }

  console.log(`[Deduplicate] Merged ${merged} cards`);
  return { merged };
}

/**
 * 確定性規則：兩張名片都有 Email，且 Email 與姓名在正規化後完全相同。
 * 正規化 = 去頭尾空白 + 小寫 + 合併連續空白。任一方 Email 或姓名為空則不成立。
 */
export function isSameEmailAndName(cardA: any, cardB: any): boolean {
  const norm = (v: unknown) =>
    typeof v === 'string' ? v.trim().toLowerCase().replace(/\s+/g, ' ') : '';
  const emailA = norm(cardA?.email);
  const nameA = norm(cardA?.full_name);
  return emailA !== '' && nameA !== '' && emailA === norm(cardB?.email) && nameA === norm(cardB?.full_name);
}

/**
 * Blocking: 按 Email domain 或 Phone 分組
 */
function groupByBlocking(cards: any[]): any[][] {
  const blocks = new Map<string, any[]>();

  for (const card of cards) {
    if (card.email) {
      const domain = card.email.split('@')[1];
      if (!blocks.has(domain)) blocks.set(domain, []);
      blocks.get(domain)!.push(card);
    }

    if (card.phone) {
      const normalized = card.phone.replace(/[-\s+]/g, '');
      if (!blocks.has(normalized)) blocks.set(normalized, []);
      blocks.get(normalized)!.push(card);
    }
  }

  return Array.from(blocks.values());
}

/**
 * String Similarity (簡化版 Levenshtein)
 */
export function calculateStringSimilarity(cardA: any, cardB: any): { score: number; reason: string } {
  // 空值（null / undefined / ''）一律視為「無資料」：不相等、也不互相包含。
  // 否則 null === null 與 ''.includes('') 都會誤得分。
  const has = (v: unknown): v is string => typeof v === 'string' && v !== '';
  const same = (x: unknown, y: unknown) => has(x) && has(y) && x === y;
  const contains = (x: unknown, y: unknown) => has(x) && has(y) && (x.includes(y) || y.includes(x));

  const emailMatch = same(cardA.email, cardB.email) ? 100 : 0;
  const phoneMatch = same(cardA.phone, cardB.phone) ? 100 : 0;

  // 簡化：使用字串包含判斷
  const nameSim = same(cardA.full_name, cardB.full_name) ? 100 :
                  contains(cardA.full_name, cardB.full_name) ? 70 : 0;
  const orgSim = same(cardA.organization, cardB.organization) ? 100 :
                 contains(cardA.organization, cardB.organization) ? 70 : 0;

  const weighted = 
    emailMatch * 0.4 +
    nameSim * 0.3 +
    phoneMatch * 0.2 +
    orgSim * 0.1;

  return {
    score: weighted,
    reason: `String similarity: ${weighted.toFixed(1)}%`
  };
}

/**
 * 查詢 Vectorize 相似度（使用 getByIds + 本地計算，零 Gemini API 呼叫）
 */
async function queryVectorizeSimilarity(
  env: Env,
  uuidA: string,
  uuidB: string
): Promise<{ score: number; reason: string }> {
  const vectors = await getVectorsByIds(env, [uuidA, uuidB]);

  if (vectors.length !== 2) {
    return { score: 0, reason: 'Vector not found in Vectorize' };
  }

  const similarity = cosineSimilarity(vectors[0].values, vectors[1].values);

  return {
    score: similarity,
    reason: `Local cosine: ${similarity.toFixed(3)}`
  };
}

/**
 * 使用 Vectorize 判斷公司關係（metadata filter，零 Gemini API 呼叫）
 */
export async function checkCompanyRelationship(
  env: Env,
  orgA: string,
  orgB: string
): Promise<{ isSameCompany: boolean; reason: string }> {
  if (!env.VECTORIZE || !orgA || !orgB) {
    return { isSameCompany: false, reason: 'Missing data' };
  }

  try {
    // Vectorize API requires a valid 768-dim vector even for metadata-only queries.
    // We use a dummy zero vector since we only need the filter functionality.
    // Reference: https://community.cloudflare.com/t/589968
    const dummyVector = new Array(EMBEDDING_DIMENSIONS).fill(0);
    const matches = await env.VECTORIZE.query(
      dummyVector,
      {
        topK: 50,
        returnMetadata: 'all',
        filter: { organization_normalized: orgA }
      }
    );

    const hasOrgB = matches.matches.some(m => {
      const org = m.metadata?.organization_normalized as string;
      return org === orgB || org?.includes(orgB) || orgB.includes(org);
    });

    if (hasOrgB) {
      return {
        isSameCompany: true,
        reason: 'Found in same organization cluster'
      };
    }

    return { isSameCompany: false, reason: 'Different organizations' };

  } catch (error) {
    console.error('[checkCompanyRelationship] Failed:', error);
    return { isSameCompany: false, reason: 'Query error' };
  }
}

/**
 * 使用 Vectorize 判斷人名變體（getByIds + 本地計算，零 Gemini API 呼叫）
 */
export async function checkPersonIdentity(
  env: Env,
  cardA: any,
  cardB: any
): Promise<{ isSamePerson: boolean; reason: string; confidence: number }> {
  if (!env.VECTORIZE) {
    return { isSamePerson: false, reason: 'Vectorize not configured', confidence: 0 };
  }

  try {
    const vectors = await getVectorsByIds(env, [cardA.uuid, cardB.uuid]);

    if (vectors.length !== 2) {
      return { isSamePerson: false, reason: 'Vector not found', confidence: 0 };
    }

    const similarity = cosineSimilarity(vectors[0].values, vectors[1].values);
    const confidence = Math.round(similarity * 100);

    if (similarity > 0.90) {
      return {
        isSamePerson: true,
        confidence,
        reason: `High similarity: ${similarity.toFixed(3)}`
      };
    }

    return {
      isSamePerson: false,
      confidence,
      reason: `Low similarity: ${similarity.toFixed(3)}`
    };

  } catch (error) {
    console.error('[checkPersonIdentity] Failed:', error);
    return { isSamePerson: false, reason: 'Query error', confidence: 0 };
  }
}

/**
 * 合併名片（保留職位歷史）
 */
async function mergeCardsWithHistory(
  env: Env, 
  cardA: any, 
  cardB: any, 
  result: { score: number; reason: string }
) {
  const [newer, older] = cardA.created_at > cardB.created_at ? [cardA, cardB] : [cardB, cardA];

  // 判斷變動類型
  let changeType: 'promotion' | 'transfer' | 'duplicate' = 'duplicate';
  
  if (newer.organization === older.organization && newer.title !== older.title) {
    changeType = 'promotion'; // 同公司職位變動
  } else if (newer.organization !== older.organization) {
    changeType = 'transfer'; // 公司轉職
  }

  // 解析現有職位歷史
  let jobHistory: Array<{
    organization: string;
    title: string;
    department?: string;
    date: number;
    type: string;
  }> = [];

  try {
    if (newer.job_history) {
      jobHistory = JSON.parse(newer.job_history);
    }
  } catch (error) {
    console.error('[Merge] Failed to parse job_history:', error);
  }

  // 添加舊名片的職位記錄
  jobHistory.push({
    organization: older.organization || '',
    title: older.title || '',
    department: older.department || undefined,
    date: older.created_at,
    type: changeType
  });

  // 按時間排序（最新的在前）
  jobHistory.sort((a, b) => b.date - a.date);

  // 補充舊名片的資訊到新名片
  const updates: Record<string, any> = {
    job_history: JSON.stringify(jobHistory)
  };

  for (const field of ['phone', 'email', 'website', 'address']) {
    if (!newer[field] && older[field]) {
      updates[field] = older[field];
    }
  }

  // 更新新名片
  const setClause = Object.keys(updates).map(k => `${k} = ?`).join(', ');
  const values = Object.values(updates);
  await env.DB.prepare(`
    UPDATE received_cards 
    SET ${setClause}, updated_at = ?
    WHERE uuid = ?
  `).bind(...values, Date.now(), newer.uuid).run();

  // 標記舊名片為已合併
  await env.DB.prepare(`
    UPDATE received_cards
    SET merged_to = ?, merge_reason = ?, merge_confidence = ?, updated_at = ?
    WHERE uuid = ?
  `).bind(
    newer.uuid,
    result.reason,
    Math.round(result.score),
    Date.now(),
    older.uuid
  ).run();

  console.log(`[Merge] ${older.uuid} → ${newer.uuid} (${changeType}, confidence: ${result.score})`);
}

/**
 * 合併名片（舊版，向後相容）
 */
async function mergeCards(
  env: Env, 
  cardA: any, 
  cardB: any, 
  result: { score: number; reason: string }
) {
  // 直接調用新版函數
  return mergeCardsWithHistory(env, cardA, cardB, result);
}
