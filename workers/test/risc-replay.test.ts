import { describe, it, expect, vi, beforeEach } from 'vitest';

const jwtVerifyMock = vi.fn();
vi.mock('jose', () => ({
  jwtVerify: (...a: unknown[]) => jwtVerifyMock(...a),
  createLocalJWKSet: () => ({})
}));
vi.mock('../src/utils/jwks-manager', () => ({ getJWKS: async () => ({ keys: [] }) }));

const setUserDisabled = vi.fn(async () => {});
const revokeSessions = vi.fn(async () => 2);
vi.mock('../src/utils/user-security', () => ({ setUserDisabled: (...a: unknown[]) => setUserDisabled(...a as []) }));
vi.mock('../src/utils/oauth-session-index', () => ({ revokeOAuthSessionsForUser: (...a: unknown[]) => revokeSessions(...a as []) }));

import { handleRISCEvent } from '../src/handlers/risc';
import type { Env } from '../src/types';

const DISABLED = 'https://schemas.openid.net/secevent/risc/event-type/account-disabled';

interface Row { event_id: string | null; event_type: string; status: string; raw_token_hash: string }

/** Minimal stateful stand-in for the two risc_events statements the handler uses. */
function makeEnv(rows: Row[], auditTypes: string[]): Env {
  return {
    GOOGLE_CLIENT_ID: 'gid',
    DB: {
      prepare: (sql: string) => ({
        bind: (...args: any[]) => ({
          first: async () => {
            if (sql.includes('FROM risc_events')) {
              const [type, id, hash] = args;
              return rows.some(r => r.event_type === type && r.status === 'processed' && (r.event_id === id && id !== null || r.raw_token_hash === hash))
                ? { found: 1 } : null;
            }
            return null;
          },
          run: async () => {
            if (sql.includes('INSERT INTO risc_events')) {
              const [event_id, event_type, , , , , , status, , raw_token_hash] = args;
              rows.push({ event_id, event_type, status, raw_token_hash });
            } else if (sql.includes('INSERT INTO audit_logs')) {
              auditTypes.push(args[0]);
            }
            return {};
          }
        })
      })
    } as any
  } as unknown as Env;
}

const post = (token: string) =>
  new Request('https://db-card.example/api/risc/events', { method: 'POST', body: token });

function setToken(jti: string | undefined, email = 'victim@example.test') {
  jwtVerifyMock.mockResolvedValue({
    payload: { iss: 'https://accounts.google.com', aud: 'gid', jti, events: { [DISABLED]: { subject: { email } } }, email }
  });
}

describe('RISC replay protection', () => {
  beforeEach(() => { jwtVerifyMock.mockReset(); setUserDisabled.mockClear(); revokeSessions.mockClear(); });

  it('processes a new event once, then acknowledges a replay without re-applying it', async () => {
    const rows: Row[] = []; const audit: string[] = [];
    const env = makeEnv(rows, audit);
    setToken('jti-1');

    const first = await (await handleRISCEvent(post('tok'), env)).json() as any;
    expect(first.data).toMatchObject({ processed: 1, duplicates: 0 });
    expect(setUserDisabled).toHaveBeenCalledTimes(1);

    const replay = await handleRISCEvent(post('tok'), env);
    expect(replay.status).toBe(202); // still acknowledged so the sender stops retrying
    expect((await replay.json() as any).data).toMatchObject({ processed: 0, duplicates: 1 });
    expect(setUserDisabled).toHaveBeenCalledTimes(1);
    expect(revokeSessions).toHaveBeenCalledTimes(1);
    expect(audit).toContain('risc_event_duplicate');
  });

  it('treats a different jti as a new event', async () => {
    const rows: Row[] = []; const audit: string[] = [];
    const env = makeEnv(rows, audit);
    setToken('jti-1'); await handleRISCEvent(post('tok-a'), env);
    setToken('jti-2'); const res = await (await handleRISCEvent(post('tok-b'), env)).json() as any;
    expect(res.data.processed).toBe(1);
    expect(setUserDisabled).toHaveBeenCalledTimes(2);
  });

  it('falls back to the token hash when the SET has no jti', async () => {
    const rows: Row[] = []; const audit: string[] = [];
    const env = makeEnv(rows, audit);
    setToken(undefined);
    await handleRISCEvent(post('same-token'), env);
    const replay = await (await handleRISCEvent(post('same-token'), env)).json() as any;
    expect(replay.data).toMatchObject({ processed: 0, duplicates: 1 });
    expect(setUserDisabled).toHaveBeenCalledTimes(1);
  });

  it('does not dedupe an event that previously failed, so the sender can retry it', async () => {
    const rows: Row[] = []; const audit: string[] = [];
    const env = makeEnv(rows, audit);
    setToken('jti-1');
    setUserDisabled.mockRejectedValueOnce(new Error('db down'));

    const failed = await (await handleRISCEvent(post('tok'), env)).json() as any;
    expect(failed.data.processed).toBe(0);
    expect(rows[0].status).toBe('failed');

    const retry = await (await handleRISCEvent(post('tok'), env)).json() as any;
    expect(retry.data).toMatchObject({ processed: 1, duplicates: 0 });
  });
});
