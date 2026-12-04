/**
 * BDD Test: OAuth Handler Integration with ID Token Validation
 * Tests Scenario 10 & 11 from OIDC Phase 1 Day 3
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleOAuthCallback } from '../src/handlers/oauth';
import { addMinimalSecurityHeaders } from '../src/utils/security-headers';
import type { Env } from '../src/types';

// Mock oidc-validator at module level (Vitest 4 requires this for ESM in Workers pool)
const mockValidateIDToken = vi.fn();
vi.mock('../src/utils/oidc-validator', () => ({
  validateIDToken: (...args: unknown[]) => mockValidateIDToken(...args),
}));

vi.mock('../src/utils/user-security', () => ({
  isUserDisabled: vi.fn().mockResolvedValue(false),
}));

vi.mock('../src/utils/oauth-session-index', () => ({
  addOAuthSessionForUser: vi.fn().mockResolvedValue(undefined),
}));

describe('Feature 3: OAuth Handler Integration', () => {
  let mockEnv: Env;

  beforeEach(() => {
    mockValidateIDToken.mockReset();
    mockEnv = {
      GOOGLE_CLIENT_ID: 'test-client-id',
      GOOGLE_CLIENT_SECRET: 'test-client-secret',
      JWT_SECRET: 'test-jwt-secret-32-chars-long!!!',
      WORKER_URL: 'https://db-card.moda.gov.tw',
      ENVIRONMENT: 'staging',
      KV: {
        get: vi.fn(),
        put: vi.fn(),
        delete: vi.fn()
      } as any,
      DB: {
        prepare: vi.fn().mockReturnValue({
          bind: vi.fn().mockReturnValue({
            first: vi.fn().mockResolvedValue({ 1: 1 }),
            run: vi.fn().mockResolvedValue({}),
            all: vi.fn().mockResolvedValue({ results: [] }),
          }),
        }),
      } as any
    };

    // Mock validateAndConsumeOAuthState to return true
    vi.mock('../src/utils/oauth-state', () => ({
      validateAndConsumeOAuthState: vi.fn().mockResolvedValue(true),
      getAndConsumeOAuthState: vi.fn().mockResolvedValue({ nonce: 'test-nonce', codeVerifier: 'test-verifier', bindingHash: '618c91ec9e2a3fd99a1c9b3ce26725e6534701874ff42f68480228efe59e1da4' }),
      generateOAuthState: vi.fn().mockReturnValue('test-state'),
      storeOAuthState: vi.fn().mockResolvedValue(undefined),
    }));

    // Mock CSRF functions
    vi.mock('../src/utils/csrf', () => ({
      generateCsrfToken: vi.fn().mockReturnValue('test-csrf-token'),
      storeCsrfToken: vi.fn().mockResolvedValue(undefined)
    }));
  });

  /**
   * Scenario 10: 優先使用 ID Token，不呼叫 UserInfo API
   */
  describe('Scenario 10: Priority path - ID Token validation', () => {
    it('should validate ID Token and extract user info without calling UserInfo API', async () => {
      // Given: Token response includes id_token
      const mockIDTokenPayload = {
        iss: 'https://accounts.google.com',
        aud: 'test-client-id',
        sub: 'google-user-123',
        email: 'user@moda.gov.tw',
        email_verified: true,
        name: 'Test User',
        picture: 'https://example.com/photo.jpg',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600
      };

      // Mock validateIDToken to succeed
      mockValidateIDToken.mockResolvedValue(mockIDTokenPayload);

      // Mock token exchange response with id_token
      global.fetch = vi.fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            access_token: 'mock-access-token',
            id_token: 'mock-id-token',
            expires_in: 3600
          })
        }) as any;

      const request = new Request('https://db-card.moda.gov.tw/oauth/callback?code=test-code&state=valid-state', { headers: { Cookie: 'oauth_bind=test-binding' } });

      // When: Handle OAuth callback
      const response = await handleOAuthCallback(request, mockEnv);

      // Then: ID Token should be validated
      expect(mockValidateIDToken).toHaveBeenCalledWith('mock-id-token', mockEnv, 'test-nonce');

      // Then: UserInfo API should NOT be called
      expect(global.fetch).toHaveBeenCalledTimes(1); // Only token exchange, not UserInfo

      // Then: Response should be a redirect to user portal
      expect(response.status).toBe(302);
      expect(response.headers.get('Location')).toContain('login=success');
    });

    it('should log success message when ID Token validation succeeds', async () => {
      const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const mockIDTokenPayload = {
        iss: 'https://accounts.google.com',
        aud: 'test-client-id',
        sub: 'google-user-123',
        email: 'user@moda.gov.tw',
        email_verified: true,
        name: 'Test User',
        picture: 'https://example.com/photo.jpg',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600
      };

      mockValidateIDToken.mockResolvedValue(mockIDTokenPayload);

      global.fetch = vi.fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            access_token: 'mock-access-token',
            id_token: 'mock-id-token'
          })
        }) as any;

      const request = new Request('https://db-card.moda.gov.tw/oauth/callback?code=test-code&state=valid-state', { headers: { Cookie: 'oauth_bind=test-binding' } });

      await handleOAuthCallback(request, mockEnv);

      expect(consoleLogSpy).toHaveBeenCalledWith('ID Token validation successful');

      consoleLogSpy.mockRestore();
    });
  });

  /**
   * Scenario 11: ID Token 缺少時降級到 UserInfo API (向後相容)
   */
  describe('Scenario 11: Fallback to UserInfo API (backward compatibility)', () => {
    it('should log warning and use UserInfo API when id_token is missing', async () => {
      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      // Mock token exchange response WITHOUT id_token
      global.fetch = vi.fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            access_token: 'mock-access-token',
            expires_in: 3600
            // No id_token field
          })
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            email: 'user@moda.gov.tw',
            verified_email: true,
            name: 'Test User',
            picture: 'https://example.com/photo.jpg'
          })
        }) as any;

      const request = new Request('https://db-card.moda.gov.tw/oauth/callback?code=test-code&state=valid-state', { headers: { Cookie: 'oauth_bind=test-binding' } });

      // When: Handle OAuth callback
      const response = await handleOAuthCallback(request, mockEnv);

      // Then: Warning should be logged
      expect(consoleWarnSpy).toHaveBeenCalledWith('ID Token not found, falling back to UserInfo API');

      // Then: UserInfo API should be called
      expect(global.fetch).toHaveBeenCalledTimes(2); // Token exchange + UserInfo

      // Then: Login should complete successfully (302 redirect)
      expect(response.status).toBe(302);
      expect(response.headers.get('Location')).toContain('login=success');

      consoleWarnSpy.mockRestore();
    });

    it('must NOT fall back to UserInfo API when a present ID Token fails validation', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      mockValidateIDToken.mockRejectedValue(new Error('Nonce mismatch'));

      global.fetch = vi.fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            access_token: 'mock-access-token',
            id_token: 'invalid-id-token'
          })
        }) as any;

      const request = new Request('https://db-card.moda.gov.tw/oauth/callback?code=test-code&state=valid-state', { headers: { Cookie: 'oauth_bind=test-binding' } });

      const response = await handleOAuthCallback(request, mockEnv);

      // Only the token exchange happened; UserInfo API was never called
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(response.status).toBe(302);
      expect(response.headers.get('Location')).toContain('login=error');
      expect(response.headers.get('Location')).toContain('authentication_failed');
      // No session is created, but the one-time binding cookie is still expired
      expect(response.headers.getSetCookie()).toEqual(['oauth_bind=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/oauth/callback; Secure']);

      consoleErrorSpy.mockRestore();
    });

    it('rejects UserInfo fallback when the email is not verified', async () => {
      global.fetch = vi.fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ access_token: 'mock-access-token' })
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ email: 'user@moda.gov.tw', verified_email: false })
        }) as any;

      const request = new Request('https://db-card.moda.gov.tw/oauth/callback?code=test-code&state=valid-state', { headers: { Cookie: 'oauth_bind=test-binding' } });

      const response = await handleOAuthCallback(request, mockEnv);

      expect(response.status).toBe(302);
      expect(response.headers.get('Location')).toContain('email_not_verified');
      expect(response.headers.getSetCookie()).toEqual(['oauth_bind=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/oauth/callback; Secure']);
    });

    it('should maintain backward compatibility with existing flow', async () => {
      // Mock old-style token response (no id_token)
      global.fetch = vi.fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            access_token: 'mock-access-token',
            token_type: 'Bearer',
            expires_in: 3600
          })
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            email: 'user@moda.gov.tw',
            verified_email: true,
            name: 'Legacy User',
            picture: 'https://example.com/legacy.jpg'
          })
        }) as any;

      const request = new Request('https://db-card.moda.gov.tw/oauth/callback?code=legacy-code&state=valid-state', { headers: { Cookie: 'oauth_bind=test-binding' } });

      // When: Handle OAuth callback with legacy response
      const response = await handleOAuthCallback(request, mockEnv);

      // Then: Should complete successfully without breaking (302 redirect)
      expect(response.status).toBe(302);
      expect(response.headers.get('Location')).toContain('login=success');
    });
  });
  describe('Browser binding cookie is cleared after a successful login', () => {
    it('sets auth_token and expires oauth_bind as two separate cookies, even through the header wrapper', async () => {
      mockValidateIDToken.mockResolvedValue({
        email: 'user@moda.gov.tw', email_verified: true, name: 'T', picture: ''
      });
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'a', id_token: 'id' })
      }) as any;

      const request = new Request(
        'https://db-card.moda.gov.tw/oauth/callback?code=test-code&state=valid-state',
        { headers: { Cookie: 'oauth_bind=test-binding' } }
      );
      const raw = await handleOAuthCallback(request, mockEnv);
      expect(raw.headers.get('Location')).toContain('login=success');

      // Same path as production: index.ts wraps the response with addMinimalSecurityHeaders
      const cookies = addMinimalSecurityHeaders(raw).headers.getSetCookie();
      expect(cookies).toHaveLength(2);
      expect(cookies[0]).toMatch(/^auth_token=[^;]+; HttpOnly; Secure; SameSite=Lax; Max-Age=3600; Path=\/$/);
      expect(cookies[1]).toBe('oauth_bind=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/oauth/callback; Secure');
    });

    it('on a failed login: no session cookie, but the binding cookie is still expired', async () => {
      mockValidateIDToken.mockRejectedValue(new Error('Nonce mismatch'));
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'a', id_token: 'id' })
      }) as any;
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const response = await handleOAuthCallback(new Request(
        'https://db-card.moda.gov.tw/oauth/callback?code=test-code&state=valid-state',
        { headers: { Cookie: 'oauth_bind=test-binding' } }
      ), mockEnv);

      expect(response.headers.getSetCookie()).toEqual(['oauth_bind=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/oauth/callback; Secure']);
      errSpy.mockRestore();
    });
  });

  describe('Binding cookie on the other outcomes', () => {
    const cb = (query: string, cookie = 'oauth_bind=test-binding') =>
      new Request(`https://db-card.moda.gov.tw/oauth/callback?${query}`, { headers: { Cookie: cookie } });

    it('is expired when Google reports an error (after the binding was verified)', async () => {
      const res = await handleOAuthCallback(cb('error=access_denied&state=valid-state'), mockEnv);
      expect(res.headers.get('Location')).toContain('login=error');
      expect(res.headers.getSetCookie()).toEqual(['oauth_bind=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/oauth/callback; Secure']);
    });

    it('is expired when the authorization code is missing (400 response)', async () => {
      const res = await handleOAuthCallback(cb('state=valid-state'), mockEnv);
      expect(res.status).toBe(400);
      expect(res.headers.getSetCookie()).toEqual(['oauth_bind=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/oauth/callback; Secure']);
    });

    it('is left alone when the binding does not verify (it may belong to another flow)', async () => {
      const res = await handleOAuthCallback(cb('code=c&state=valid-state', 'oauth_bind=someone-elses'), mockEnv);
      expect(res.headers.get('Location')).toContain('state_mismatch');
      expect(res.headers.getSetCookie()).toEqual([]);
    });
  });

  describe('Browser binding (login CSRF protection)', () => {
    const url = 'https://db-card.moda.gov.tw/oauth/callback?code=test-code&state=valid-state';

    it('rejects a callback without the binding cookie', async () => {
      global.fetch = vi.fn() as any;
      const response = await handleOAuthCallback(new Request(url), mockEnv);

      expect(response.status).toBe(302);
      expect(response.headers.get('Location')).toContain('state_mismatch');
      expect(response.headers.get('Set-Cookie')).toBeNull();
      expect(global.fetch).not.toHaveBeenCalled(); // never reaches the Google token exchange
    });

    it('rejects a callback whose binding cookie does not match the state', async () => {
      global.fetch = vi.fn() as any;
      const response = await handleOAuthCallback(
        new Request(url, { headers: { Cookie: 'oauth_bind=attacker-token' } }),
        mockEnv
      );

      expect(response.headers.get('Location')).toContain('state_mismatch');
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });
});
