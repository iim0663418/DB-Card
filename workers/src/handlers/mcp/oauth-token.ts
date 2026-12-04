import { SignJWT } from 'jose';
import type { Env } from '../../types';
import { anonymizeIP } from '../../utils/audit';
import { generateCodeChallenge } from '../../utils/pkce';
import { isUserDisabled } from '../../utils/user-security';

const MCP_AUTH_CODE_PREFIX = 'mcp_auth_code:';
const MCP_REFRESH_PREFIX = 'mcp_refresh:';
const MCP_FAMILY_REVOKED_PREFIX = 'mcp_family_revoked:';
const REFRESH_TOKEN_TTL = 2592000; // 30 days
const TOKEN_RL_WINDOW = 60_000; // 60 seconds in ms
const TOKEN_RL_LIMIT = 10;

interface AuthCodeData {
  client_id: string;
  email: string;
  scope: string;
  code_challenge: string;
  redirect_uri: string;
  resource: string;
}

interface RefreshTokenData {
  /** Rotation chain id; reuse of any consumed token revokes the whole family. Absent on pre-existing tokens. */
  family_id?: string;
  client_id: string;
  email: string;
  scope: string;
  resource: string;
}

function tokenError(error: string, description?: string): Response {
  const body: Record<string, string> = { error };
  if (description) body['error_description'] = description;
  return new Response(JSON.stringify(body), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  });
}

function temporarilyUnavailable(): Response {
  return new Response(JSON.stringify({ error: 'server_error', error_description: 'Temporarily unavailable' }), {
    status: 503,
    headers: { 'Content-Type': 'application/json', 'Retry-After': '5' },
  });
}

/**
 * Atomically claim a single-use credential (auth code / refresh token).
 * KV get-then-delete is racy: two concurrent requests can both pass. The Durable Object
 * serializes the claim so exactly one caller wins. Throws if the DO is unreachable
 * (callers fail closed).
 */
async function claimOnce(env: Env, key: string, ttlSeconds: number): Promise<boolean> {
  const stub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName('mcp_refresh_consume'));
  return await (stub as any).consumeOnce(key, ttlSeconds);
}

async function issueAccessToken(email: string, resource: string, scope: string, env: Env): Promise<string> {
  const secret = new TextEncoder().encode(env.JWT_SECRET);
  // Use origin only (strip path) for issuer/audience consistency
  let aud: string;
  try { aud = new URL(resource).origin; } catch { aud = resource; }
  return new SignJWT({ sub: email, email, scope })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setIssuer(aud)
    .setAudience(aud)
    .setExpirationTime('1h')
    .sign(secret);
}

async function issueRefreshToken(data: RefreshTokenData, env: Env): Promise<string> {
  const token = crypto.randomUUID();
  await env.KV.put(`${MCP_REFRESH_PREFIX}${token}`, JSON.stringify(data), {
    expirationTtl: REFRESH_TOKEN_TTL,
  });
  return token;
}

async function parseBody(request: Request): Promise<URLSearchParams> {
  const ct = request.headers.get('Content-Type') ?? '';
  if (ct.includes('application/json')) {
    const json = await request.json() as Record<string, string>;
    return new URLSearchParams(json);
  }
  const text = await request.text();
  return new URLSearchParams(text);
}

export async function handleMcpToken(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  // Atomic rate limit via Durable Objects
  const ip = request.headers.get('CF-Connecting-IP') || '0.0.0.0';
  try {
    const doId = env.RATE_LIMITER.idFromName(`mcp_token:${ip}`);
    const stub = env.RATE_LIMITER.get(doId);
    const rl = await (stub as any).checkAndIncrement('mcp_token', ip, TOKEN_RL_WINDOW, TOKEN_RL_LIMIT);
    if (!rl.allowed) {
      return new Response(JSON.stringify({ error: 'rate_limit_exceeded' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': String(rl.retryAfter ?? 60) },
      });
    }
  } catch (e) {
    console.error('[MCP token rate limit error]', e);
    // Fail open — don't block on DO failure
  }

  const params = await parseBody(request);
  const grantType = params.get('grant_type');

  const ua = request.headers.get('User-Agent') || '';
  const anonIp = anonymizeIP(ip);
  const failToken = (error: string, description?: string): Response => {
    ctx.waitUntil(env.DB.prepare(`INSERT INTO audit_logs (event_type, user_agent, ip_address, timestamp, details) VALUES (?, ?, ?, ?, ?)`)
      .bind('mcp_token_failed', ua, anonIp, Date.now(), JSON.stringify({ error, grant_type: grantType ?? 'unknown' })).run().catch(() => {}));
    return tokenError(error, description);
  };

  if (grantType === 'authorization_code') {
    const code = params.get('code');
    const clientId = params.get('client_id');
    const redirectUri = params.get('redirect_uri');
    const codeVerifier = params.get('code_verifier');
    const resource = params.get('resource') || '';

    if (!code) return failToken('invalid_grant');

    const raw = await env.KV.get(`${MCP_AUTH_CODE_PREFIX}${code}`);
    if (!raw) return failToken('invalid_grant');

    // Atomic single-use claim: a code redeemed twice concurrently must yield tokens only once
    try {
      if (!(await claimOnce(env, `code:${code}`, 600))) return failToken('invalid_grant');
    } catch (e) {
      console.error('[MCP code consume error]', e);
      return temporarilyUnavailable();
    }
    await env.KV.delete(`${MCP_AUTH_CODE_PREFIX}${code}`);

    const data = JSON.parse(raw) as AuthCodeData;

    if (data.client_id !== clientId) return failToken('invalid_grant');
    if (data.redirect_uri !== redirectUri) return failToken('invalid_grant');
    // If client sends resource, it must match code data; otherwise fallback to stored resource
    if (resource && data.resource !== resource) return failToken('invalid_grant');
    const effectiveResource = resource || data.resource;

    const expectedChallenge = await generateCodeChallenge(codeVerifier ?? '');
    if (expectedChallenge !== data.code_challenge) return failToken('invalid_grant');

    const accessToken = await issueAccessToken(data.email, effectiveResource, data.scope, env);
    const refreshToken = await issueRefreshToken({
      family_id: crypto.randomUUID(),
      client_id: data.client_id,
      email: data.email,
      scope: data.scope,
      resource: effectiveResource,
    }, env);

    ctx.waitUntil(env.DB.prepare(`INSERT INTO audit_logs (event_type, user_agent, ip_address, timestamp, details) VALUES (?, ?, ?, ?, ?)`)
      .bind('mcp_token_issued', ua, anonIp, Date.now(), JSON.stringify({ email: data.email, grant_type: 'authorization_code' })).run().catch(() => {}));

    return new Response(JSON.stringify({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 3600,
      refresh_token: refreshToken,
      scope: data.scope,
    }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }

  if (grantType === 'refresh_token') {
    const refreshToken = params.get('refresh_token');
    const clientId = params.get('client_id');
    const resource = params.get('resource') ?? '';

    if (!refreshToken) return failToken('invalid_grant');

    const raw = await env.KV.get(`${MCP_REFRESH_PREFIX}${refreshToken}`);
    if (!raw) return failToken('invalid_grant');

    const data = JSON.parse(raw) as RefreshTokenData;
    // Tokens issued before families existed become the root of their own family
    const familyId = data.family_id ?? refreshToken;

    // Validate before consuming — don't burn the token on a fixable client error
    if (data.client_id !== clientId) return failToken('invalid_grant');
    if (resource && resource !== data.resource) return failToken('invalid_target', 'resource mismatch');
    if (await isUserDisabled(env.DB, data.email)) return failToken('invalid_grant');

    // A family is revoked once any of its tokens was replayed
    if (await env.KV.get(`${MCP_FAMILY_REVOKED_PREFIX}${familyId}`)) return failToken('invalid_grant');

    // Atomic single-use claim (see claimOnce)
    let claimed: boolean;
    try {
      claimed = await claimOnce(env, `refresh:${refreshToken}`, REFRESH_TOKEN_TTL);
    } catch (e) {
      console.error('[MCP refresh consume error]', e);
      return temporarilyUnavailable();
    }

    if (!claimed) {
      // Already used: either a concurrent duplicate or a replay of a stolen token. Revoke the family.
      await env.KV.put(`${MCP_FAMILY_REVOKED_PREFIX}${familyId}`, '1', { expirationTtl: REFRESH_TOKEN_TTL });
      ctx.waitUntil(env.DB.prepare(`INSERT INTO audit_logs (event_type, user_agent, ip_address, timestamp, details) VALUES (?, ?, ?, ?, ?)`)
        .bind('mcp_refresh_reuse_detected', ua, anonIp, Date.now(), JSON.stringify({ email: data.email, client_id: data.client_id })).run().catch(() => {}));
      return failToken('invalid_grant');
    }

    // The record is intentionally kept (it expires on its own) so that a later replay of this
    // token is recognised as reuse instead of looking like an unknown token.
    const accessToken = await issueAccessToken(data.email, data.resource, data.scope, env);
    const newRefreshToken = await issueRefreshToken({
      family_id: familyId,
      client_id: data.client_id,
      email: data.email,
      scope: data.scope,
      resource: data.resource,
    }, env);

    ctx.waitUntil(env.DB.prepare(`INSERT INTO audit_logs (event_type, user_agent, ip_address, timestamp, details) VALUES (?, ?, ?, ?, ?)`)
      .bind('mcp_token_refreshed', ua, anonIp, Date.now(), JSON.stringify({ email: data.email, grant_type: 'refresh_token' })).run().catch(() => {}));

    return new Response(JSON.stringify({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 3600,
      refresh_token: newRefreshToken,
      scope: data.scope,
    }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }

  return failToken('unsupported_grant_type');
}
