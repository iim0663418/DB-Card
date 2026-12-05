import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/middleware/oauth', () => ({
  verifyOAuth: vi.fn().mockResolvedValue({ email: 'owner@example.com' }),
}));

import { normalizeWebsite, sanitizeWebsite } from '../src/handlers/user/received-cards/website';
import { normalizeUnifiedResult } from '../src/handlers/user/received-cards/unified-extract';
import { handleSaveCard, handleUpdateCard, handlePatchCard } from '../src/handlers/user/received-cards/crud';
import { toolSaveReceivedCard, toolUpdateReceivedCard } from '../src/handlers/mcp/tools';
import type { Env } from '../src/types';

const UNSAFE = [
  'javascript:alert(document.cookie)',
  'JavaScript:alert(1)',
  'java\tscript:alert(1)',
  '\x01javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
  'mailto:a@example.com',
  '//evil.example',
  'https://exa mple.com',
];

/** Minimal D1 stand-in: records every bound statement, every query "succeeds". */
function mockEnv() {
  const statements: Array<{ sql: string; bindings: unknown[] }> = [];
  const prepare = vi.fn((sql: string) => {
    const stmt: any = {
      bind: (...bindings: unknown[]) => {
        statements.push({ sql, bindings });
        return stmt;
      },
      run: async () => ({ success: true, meta: { changes: 1 } }),
      first: async () => (/SELECT uuid FROM received_cards/.test(sql) ? { uuid: 'card-1' } : null),
      all: async () => ({ results: [] }),
    };
    return stmt;
  });
  const env = {
    DB: { prepare, batch: vi.fn(async (s: unknown[]) => s.map(() => ({ success: true }))) },
  } as unknown as Env;
  return { env, prepare, statements };
}

function websiteBinding(statements: Array<{ sql: string; bindings: unknown[] }>, sqlMatch: RegExp) {
  const stmt = statements.find(s => sqlMatch.test(s.sql));
  expect(stmt).toBeDefined();
  return stmt!;
}

function jsonRequest(method: string, body: unknown) {
  return new Request('https://example.com/api/user/received-cards/card-1', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as any;

describe('normalizeWebsite', () => {
  it('keeps http(s) URLs', () => {
    expect(normalizeWebsite('https://acme.example/about')).toEqual({ ok: true, value: 'https://acme.example/about' });
    expect(normalizeWebsite(' http://acme.example ')).toEqual({ ok: true, value: 'http://acme.example' });
  });

  it('adds https:// to scheme-less values printed on cards', () => {
    expect(normalizeWebsite('www.acme.com.tw')).toEqual({ ok: true, value: 'https://www.acme.com.tw' });
    expect(normalizeWebsite('acme.example:8080/x')).toEqual({ ok: true, value: 'https://acme.example:8080/x' });
  });

  it('treats empty as null', () => {
    expect(normalizeWebsite(null)).toEqual({ ok: true, value: null });
    expect(normalizeWebsite('   ')).toEqual({ ok: true, value: null });
  });

  it.each(UNSAFE)('rejects %j', (value) => {
    expect(normalizeWebsite(value)).toEqual({ ok: false });
    expect(sanitizeWebsite(value)).toBeNull();
  });

  it('rejects non-strings', () => {
    expect(normalizeWebsite(42)).toEqual({ ok: false });
    expect(normalizeWebsite({ href: 'https://a.example' })).toEqual({ ok: false });
  });
});

describe('model output', () => {
  it('unified extract drops an unsafe website', () => {
    expect(normalizeUnifiedResult({ full_name: 'A', organization: 'B', website: 'javascript:alert(1)' }).website).toBeNull();
    expect(normalizeUnifiedResult({ full_name: 'A', organization: 'B', website: 'www.acme.com' }).website).toBe('https://www.acme.com');
  });
});

describe('received-cards API', () => {
  it('POST rejects an unsafe website before touching the database', async () => {
    const { env, prepare } = mockEnv();
    const res = await handleSaveCard(jsonRequest('POST', { full_name: 'A', upload_id: 'u1', website: 'javascript:alert(1)' }), env, ctx);
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.code).toBe('INVALID_WEBSITE');
    expect(prepare).not.toHaveBeenCalled(); // upload not consumed
  });

  it('PUT rejects an unsafe website', async () => {
    const { env, prepare } = mockEnv();
    const res = await handleUpdateCard(jsonRequest('PUT', { website: 'javascript:alert(1)' }), env, 'card-1');
    expect(res.status).toBe(400);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('PUT stores a normalized website', async () => {
    const { env, statements } = mockEnv();
    const res = await handleUpdateCard(jsonRequest('PUT', { website: 'www.acme.com' }), env, 'card-1');
    expect(res.status).toBe(200);
    expect(websiteBinding(statements, /UPDATE received_cards/).bindings[0]).toBe('https://www.acme.com');
  });

  it('PATCH rejects an unsafe website', async () => {
    const { env, statements } = mockEnv();
    const res = await handlePatchCard(jsonRequest('PATCH', { website: 'data:text/html,x' }), env, 'card-1');
    expect(res.status).toBe(400);
    expect(statements.some(s => /UPDATE received_cards/.test(s.sql))).toBe(false);
  });
});

describe('MCP tools', () => {
  it('save rejects an unsafe website', async () => {
    const { env, prepare } = mockEnv();
    const out = await toolSaveReceivedCard({ full_name: 'A', website: 'javascript:alert(1)' }, 'owner@example.com', env);
    expect(JSON.stringify(out)).toContain('website must be an http(s) URL');
    expect(prepare).not.toHaveBeenCalled();
  });

  it('save stores a normalized website', async () => {
    const { env, statements } = mockEnv();
    await toolSaveReceivedCard({ full_name: 'A', website: 'www.acme.com' }, 'owner@example.com', env);
    expect(websiteBinding(statements, /INSERT INTO received_cards/).bindings).toContain('https://www.acme.com');
  });

  it('update rejects an unsafe website', async () => {
    const { env, prepare } = mockEnv();
    const out = await toolUpdateReceivedCard({ uuid: 'card-1', website: 'javascript:alert(1)' }, 'owner@example.com', env);
    expect(JSON.stringify(out)).toContain('website must be an http(s) URL');
    expect(prepare).not.toHaveBeenCalled();
  });
});
