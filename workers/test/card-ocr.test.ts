import { describe, expect, it, vi } from 'vitest';
import { transcribeCard } from '../src/utils/card-ocr';

describe('card OCR', () => {
  it('sends a multimodal transcription request and returns text', async () => {
    const run = vi.fn().mockResolvedValue({ response: 'SENTINEL\nExample Co' });
    const result = await transcribeCard({ run } as unknown as Ai, { imageBase64: 'c3ludGhldGlj', mimeType: 'image/png' }, { timeoutMs: 1000 });
    expect(run.mock.calls[0][0]).toBe('@cf/mistralai/mistral-small-3.1-24b-instruct');
    expect(run.mock.calls[0][1].messages[0].content[1].image_url.url).toContain('data:image/png;base64,');
    expect(result.text).toBe('SENTINEL\nExample Co');
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('throws a sanitized prefixed error', async () => {
    const run = vi.fn().mockRejectedValue(new Error('provider failed'));
    await expect(transcribeCard({ run } as unknown as Ai, { imageBase64: 'synthetic', mimeType: 'image/png' }, { timeoutMs: 1000 }))
      .rejects.toThrow(/^OCR_REQUEST:/);
  });
});
