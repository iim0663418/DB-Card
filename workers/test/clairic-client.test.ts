import { describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/clairic-sample-output.json';
import { buildCardFields, extractWithClairic, flattenClairicAnswers, CLAIRIC_MODEL } from '../src/utils/clairic-client';

describe('Clairic client', () => {
  it('uses mixed fields, calls AI and flattens safe values', async () => {
    expect(buildCardFields().full_name.type).toBe('text');
    const fields = buildCardFields();
    expect(fields.full_name.instructions).toBe('Keep the original spelling. Exclude job title, prefix and organization.');
    expect(fields.phone.instructions).toBe('Keep the original digits and separators. Do not translate.');
    expect(fields.email.instructions).toBe('Keep the original characters. Do not translate.');
    expect(fields.card.type).toBe('object');
    expect(fields.card.properties).toBeDefined();
    expect(Object.keys(fields.card.properties ?? {})).not.toHaveLength(0);
    expect(fields.organization_alias.type).toBe('list');
    expect(fields.organization_alias.items).toBe('text');
    expect(fields.social_links.type).toBe('object');
    expect(fields.social_links.properties).toBeDefined();
    const run = vi.fn().mockResolvedValue(fixture);
    const raw = await extractWithClairic({ run } as unknown as Ai, { imageBase64: 'aGVsbG8=', mimeType: 'image/png', instructions: 'synthetic' }, { timeoutMs: 1000 });
    expect(run.mock.calls[0][0]).toBe(CLAIRIC_MODEL);
    const body = run.mock.calls[0][1] as Record<string, any>;
    expect(body.state === undefined || body.state === '').toBe(true);
    expect(body.images).toBeDefined();
    expect(body.options.return_state_text).toBe(true);
    const flat = flattenClairicAnswers(raw);
    expect(Object.keys(flat.fields)).toHaveLength(15);
    expect(flat.fields.full_name).toBe('SENTINEL_PERSON');
    expect(flat.fields.note).toBeNull();
    expect(flat.spanMeta.full_name.hasSpan).toBe(true);
    expect(flat.spanMeta.organization.hasSpan).toBe(false);
    expect(raw.usage.passes).toBe(2);
    expect(JSON.stringify(flat)).not.toContain('state_text');
  });

  it('validates spans against state_text length', () => {
    const raw = {
      answers: {
        full_name: { value: 'Jane Doe', span: [0, 8] },
        phone: { value: '+1 555', span: [9, 15] },
        email: { value: 'jane@example.com', span: [16, 32] },
      },
      stateText: 'Jane Doe +1 555 jane@example.com',
      truncated: false,
      usage: { passes: 1, inputTokens: 0, outputTokens: 0 },
    };
    const flat = flattenClairicAnswers(raw);
    expect(flat.spanMeta.full_name.hasSpan).toBe(true);
    expect(flat.spanMeta.phone.hasSpan).toBe(true);
    expect(flat.spanMeta.email.hasSpan).toBe(true);
    expect(flattenClairicAnswers({ ...raw, answers: { full_name: { value: 'x', span: [0, 100] } } }).spanMeta.full_name.hasSpan).toBe(false);
  });

  it('sends an explicitly supplied state', async () => {
    const run = vi.fn().mockResolvedValue(fixture);
    await extractWithClairic({ run } as unknown as Ai, { imageBase64: 'aGVsbG8=', mimeType: 'image/png', instructions: 'synthetic', state: 'SENTINEL state text' }, { timeoutMs: 1000 });
    expect((run.mock.calls[0][1] as Record<string, unknown>).state).toBe('SENTINEL state text');
  });
});
