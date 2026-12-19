import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/utils/gemini-client', () => ({
  geminiGenerateContent: vi.fn(),
}));
import { geminiGenerateContent } from '../src/utils/gemini-client';
import { generateSummaries } from '../src/handlers/user/received-cards/summary-enrich';

afterEach(() => vi.resetAllMocks());

describe('summary enrichment', () => {
  it('falls back without throwing on Gemini 500 and never puts contact values in prompt', async () => {
    vi.mocked(geminiGenerateContent).mockResolvedValue(new Response('', { status: 500 }));
    const result = await generateSummaries({
      fields: {
        full_name: 'Ada Example', organization: 'Example Inc',
        phone: 'PHONE_SENTINEL_8844', email: 'EMAIL_SENTINEL@example.test',
        address: 'ADDRESS_SENTINEL 99 Road',
      },
    }, { apiKey: 'test', model: 'test-model' });
    expect(result).toEqual({ company_summary: null, personal_summary: null, personal_summary_status: 'card_only', sources: [] });
    const body = JSON.stringify(vi.mocked(geminiGenerateContent).mock.calls[0]?.[2]);
    expect(body).not.toContain('PHONE_SENTINEL_8844');
    expect(body).not.toContain('EMAIL_SENTINEL@example.test');
    expect(body).not.toContain('ADDRESS_SENTINEL 99 Road');
  });
});
