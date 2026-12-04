import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/crypto/envelope', () => ({
  EnvelopeEncryption: class {
    async initialize() {}
    async decryptCard() { return { name: 'Secret Person', phone: '0912-345-678' }; }
  }
}));
vi.mock('../src/utils/audit', () => ({ logEvent: async () => {} }));

import { handleRead } from '../src/handlers/read';
import type { Env } from '../src/types';

function setup() {
  const kvPut = vi.fn();
  const queries: string[] = [];
  const session = {
    session_id: 's1', card_uuid: 'c1', issued_at: Date.now(), expires_at: Date.now() + 60_000,
    max_reads: 5, reads_used: 0, revoked_at: null
  };
  const env = {
    WORKER_URL: 'https://db-card.example',
    KV: { get: vi.fn(async () => null), put: kvPut, delete: vi.fn() } as any,
    DB: {
      prepare: (sql: string) => {
        queries.push(sql);
        return {
          bind: () => ({
            first: async () => {
              if (sql.includes('FROM read_sessions')) return session;
              if (sql.includes('FROM cards')) return { uuid: 'c1', encrypted_payload: 'p', wrapped_dek: 'd', key_version: 1 };
              if (sql.includes('UPDATE read_sessions')) return { reads_used: 1, max_reads: 5 };
              return null;
            }
          })
        };
      }
    } as any
  } as unknown as Env;
  return { env, kvPut, queries };
}

describe('GET /api/read', () => {
  it('returns decrypted data but never writes it to KV', async () => {
    const { env, kvPut, queries } = setup();
    const ctx = { waitUntil: () => {} } as unknown as ExecutionContext;

    const res = await handleRead(new Request('https://db-card.example/api/read?uuid=c1&session=s1'), env, ctx);
    const body = await res.json() as any;

    expect(res.status).toBe(200);
    expect(body.data.name).toBe('Secret Person');
    expect(kvPut).not.toHaveBeenCalled();
    expect(queries.some(q => q.includes('uuid_bindings'))).toBe(false); // card-type lookup no longer needed
  });
});
