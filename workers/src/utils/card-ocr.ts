export interface OcrResult { text: string; latencyMs: number; truncated?: boolean }

const PROMPT = `逐字轉錄名片上的所有文字。保留原有換行與語言；不翻譯、不整理、不加解釋、不補全。只輸出文字本身。`;

function sanitize(message: string): string {
  return message
    .replace(/data:[\s\S]*?(?=;base64,|$)/gi, '[redacted]')
    .replace(/;base64,[\s\S]*/gi, '[redacted]')
    .replace(/[A-Za-z0-9+/=]{100,}/g, '[redacted]')
    .slice(0, 160);
}

// eslint-disable-next-line no-undef
export async function transcribeCard(ai: Ai, input: { imageBase64: string; mimeType: string }, opts: { timeoutMs: number; signal?: AbortSignal }): Promise<OcrResult> {
  const started = Date.now();
  const timeout = AbortSignal.timeout(opts.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  try {
    const output = await (ai as unknown as { run: (...args: unknown[]) => Promise<unknown> }).run(
      '@cf/mistralai/mistral-small-3.1-24b-instruct',
      { messages: [{ role: 'user', content: [
        { type: 'text', text: PROMPT },
        { type: 'image_url', image_url: { url: `data:${input.mimeType};base64,${input.imageBase64}` } },
      ] }] },
      { signal },
    );
    const result = output as { response?: unknown; text?: unknown };
    const text = typeof result?.response === 'string' ? result.response : typeof result?.text === 'string' ? result.text : '';
    if (!text) throw new Error('OCR_SCHEMA');
    return { text, latencyMs: Date.now() - started };
  } catch (error) {
    if (signal.aborted) throw new Error('OCR_TIMEOUT');
    if (error instanceof Error && /^OCR_/.test(error.message)) throw error;
    const name = error instanceof Error ? error.name : typeof error;
    const detail = sanitize(error instanceof Error ? error.message : String(error));
    throw new Error(`OCR_REQUEST:${name}:${detail}`);
  }
}
