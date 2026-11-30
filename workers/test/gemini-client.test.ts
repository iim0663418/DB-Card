import { describe, it, expect, vi, afterEach } from 'vitest';
import { extractCandidateText, parseGeminiJsonResponse } from '../src/utils/gemini-client';
import { parseGeminiJSON, mapGeminiError } from '../src/utils/ocr-helpers';

const resp = (parts: unknown[], extra: Record<string, unknown> = {}, finishReason = 'STOP') => ({
  candidates: [{ content: { parts }, finishReason }],
  usageMetadata: { candidatesTokenCount: 12 },
  modelVersion: 'test-model',
  ...extra,
});

afterEach(() => vi.restoreAllMocks());

describe('extractCandidateText', () => {
  it('joins all text parts (an answer may be split across parts)', () => {
    expect(extractCandidateText(resp([{ text: '{"a":' }, { text: '1}' }]), 'T')).toBe('{"a":1}');
  });

  it('ignores thought parts', () => {
    expect(extractCandidateText(resp([{ text: 'secret reasoning', thought: true }, { text: '{"a":1}' }]), 'T')).toBe('{"a":1}');
  });

  it('classifies MAX_TOKENS as truncation (mapped to RESPONSE_TRUNCATED)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let msg = '';
    try { extractCandidateText(resp([{ text: '{"a":' }], {}, 'MAX_TOKENS'), 'T'); } catch (e) { msg = (e as Error).message; }
    expect(mapGeminiError(msg).errorCode).toBe('RESPONSE_TRUNCATED');
  });

  it('classifies safety / quota / unknown blocks and empty responses', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const err = (d: unknown) => { try { extractCandidateText(d, 'T'); } catch (e) { return (e as Error).message; } return ''; };
    expect(err({ promptFeedback: { blockReason: 'SAFETY' } })).toMatch(/^SAFETY_FILTER:/);
    expect(err({ candidates: [{ finishReason: 'PROHIBITED_CONTENT' }] })).toMatch(/^SAFETY_FILTER:/);
    expect(err({ promptFeedback: { blockReason: 'OTHER' } })).toMatch(/^QUOTA_OR_LIMIT:/);
    expect(err({ promptFeedback: { blockReason: 'IMAGE_SAFETY' } })).toMatch(/^UNKNOWN_BLOCK:/);
    expect(err({})).toBe('No result from Gemini');
  });

  it('logs only non-PII diagnostics, never candidate text', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try { extractCandidateText(resp([{ text: '王小明 secret@acme.com' }], {}, 'MAX_TOKENS'), 'T'); } catch { /* expected */ }
    const logged = spy.mock.calls.flat().join(' ');
    expect(logged).toContain('MAX_TOKENS');
    expect(logged).toContain('test-model');
    expect(logged).not.toContain('王小明');
    expect(logged).not.toContain('secret@acme.com');
  });
});

describe('parseGeminiJsonResponse', () => {
  it('parses fenced JSON with surrounding prose and trailing commas', () => {
    const r = parseGeminiJsonResponse<{ a: number }>(resp([{ text: 'Here you go:\n```json\n{"a":1,}\n```\nDone.' }]), 'T');
    expect(r.a).toBe(1);
  });

  it('parses JSON split across several parts', () => {
    expect(parseGeminiJsonResponse<{ a: number }>(resp([{ text: '{"a"' }, { text: ':2}' }]), 'T').a).toBe(2);
  });

  it('recovers an object followed by prose', () => {
    expect(parseGeminiJsonResponse<{ a: number }>(resp([{ text: '{"a":3} Let me know if you need more.' }]), 'T').a).toBe(3);
  });

  it('parses arrays, including fenced and trailing-comma output', () => {
    const r = parseGeminiJsonResponse<Array<{ card_index: number }>>(
      resp([{ text: '```json\n[{"card_index":1},{"card_index":2},]\n```' }]), 'T', 'array');
    expect(r.map(x => x.card_index)).toEqual([1, 2]);
  });

  it('closes a truncated array of objects', () => {
    const r = parseGeminiJSON('[{"card_index":1,"industry":"軟體"},{"card_index":2,"industry":"金', 'array') as Array<{ card_index: number }>;
    expect(r).toHaveLength(2);
    expect(r[0].card_index).toBe(1);
  });

  it('keeps preferring the object when an earlier "[" appears in prose (default mode)', () => {
    expect(parseGeminiJSON('Note [1]: {"a":4}')).toEqual({ a: 4 });
  });

  it('throws a generic message and does not log the text when unparseable', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => parseGeminiJsonResponse(resp([{ text: 'not json at all 王小明' }]), 'T')).toThrow('Invalid response format');
    expect(spy.mock.calls.flat().join(' ')).not.toContain('王小明');
  });
});
