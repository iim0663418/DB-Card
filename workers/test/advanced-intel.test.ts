import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleAdvancedIntel } from '../src/handlers/user/received-cards/advanced-intel';

const mocks = vi.hoisted(() => ({ verifyOAuth: vi.fn(), grokSearch: vi.fn() }));
vi.mock('../src/middleware/oauth', () => ({ verifyOAuth: mocks.verifyOAuth }));
vi.mock('../src/utils/grok-client', () => ({
  MAX_TOOL_CALLS: 2,
  buildMinimizedSearchPayload: vi.fn(() => ({ body: { input: [{ content: 'test prompt' }], tools: [] } })),
  grokSearch: mocks.grokSearch,
}));
const uuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const data = (evidenceText: string) => ({
  citations: [{ uri: 'https://example.com/source', title: 'Source' }],
  evidenceText, responseShape: '{"output":null,"topLevelKeys":null,"outputTextLen":null}',
  candidateLens: { 'output.content.text': evidenceText.length, 'output.text': 0, output_text: 0 },
  usedSource: 'output.content.text',
  usage: { webSearchCalls: 1, xSearchCalls: 0, inputTokens: 1, outputTokens: 2 }, latencyMs: 1,
});
function env() {
  const prepared: string[] = [];
  return {
    prepared,
    bindings: {
      XAI_API_KEY: 'mock', JWT_SECRET: 'mock',
      DB: { prepare: vi.fn((sql: string) => { prepared.push(sql); return { bind: () => ({
        first: async () => sql.includes('SELECT organization') ? { organization: 'Acme', full_name: 'Ada' } : { uuid },
        run: async () => ({ success: true }),
      }) }; }) },
      KV: { get: vi.fn(async () => null), put: vi.fn(async () => {}) },
    } as any,
  };
}
const post = (scope: string) => new Request('https://example.test', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scope }),
});
describe('advanced intel scope and summary gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyOAuth.mockResolvedValue({ email: 'owner@test.com' });
    mocks.grokSearch.mockResolvedValue(data('甲'.repeat(60)));
  });
  it('company POST returns 410 without database, KV, search, or attempt side effects', async () => {
    const { bindings } = env();
    const response = await handleAdvancedIntel(post('company'), bindings, uuid);
    expect(response.status).toBe(410);
    expect(await response.json()).toMatchObject({ error: { code: 'SCOPE_REMOVED', message: '公司情報已停用' } });
    expect(bindings.DB.prepare).not.toHaveBeenCalled();
    expect(bindings.KV.get).not.toHaveBeenCalled();
    expect(bindings.KV.put).not.toHaveBeenCalled();
    expect(mocks.grokSearch).not.toHaveBeenCalled();
  });
  it('company GET also returns 410 before database access', async () => {
    const { bindings } = env();
    expect((await handleAdvancedIntel(new Request('https://example.test?scope=company'), bindings, uuid)).status).toBe(410);
    expect(bindings.DB.prepare).not.toHaveBeenCalled();
  });
  it('person POST returns 410 before database, KV, search, or attempt side effects', async () => {
    const { bindings } = env();
    const response = await handleAdvancedIntel(post('person'), bindings, uuid);
    expect(response.status).toBe(410);
    expect(await response.json()).toMatchObject({ error: { code: 'SCOPE_DISABLED', message: '個人情報暫停服務' } });
    expect(bindings.DB.prepare).not.toHaveBeenCalled();
    expect(bindings.KV.get).not.toHaveBeenCalled();
    expect(bindings.KV.put).not.toHaveBeenCalled();
    expect(mocks.grokSearch).not.toHaveBeenCalled();
  });
  it('requires at least one tool call', async () => {
    mocks.grokSearch.mockResolvedValue({ ...data('甲'.repeat(60)), usage: { webSearchCalls: 0, xSearchCalls: 0 } });
    const { bindings } = env();
    expect((await handleAdvancedIntel(post('person'), bindings, uuid)).status).toBe(410);
    expect(bindings.DB.prepare).not.toHaveBeenCalled();
    expect(bindings.KV.get).not.toHaveBeenCalled();
    expect(bindings.KV.put).not.toHaveBeenCalled();
    expect(mocks.grokSearch).not.toHaveBeenCalled();
  });
});
