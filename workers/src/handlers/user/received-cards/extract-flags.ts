import type { Env } from '../../../types';

export type ExtractMode = 'gemini' | 'clairic_shadow' | 'clairic_canary' | 'clairic';
export interface ExtractFlags {
  mode: ExtractMode;
  clairicSampleRate: number;
  enableGrokEnrich: boolean;
}

export function resolveExtractFlags(env: Env): ExtractFlags {
  const allowed: ExtractMode[] = ['gemini', 'clairic_shadow', 'clairic_canary', 'clairic'];
  let mode = allowed.includes(env.EXTRACT_MODE as ExtractMode) ? env.EXTRACT_MODE as ExtractMode : 'gemini';
  if (mode.startsWith('clairic') && !env.AI) mode = 'gemini';
  const rate = Number(env.CLAIRIC_SAMPLE_RATE ?? 0);
  return {
    mode,
    clairicSampleRate: Number.isFinite(rate) ? Math.min(1, Math.max(0, rate)) : 0,
    enableGrokEnrich: env.ENABLE_GROK_ENRICH === 'true' && !!env.XAI_API_KEY,
  };
}

export function shouldSample(flags: ExtractFlags, key: string): boolean {
  if (flags.clairicSampleRate <= 0) return false;
  if (flags.clairicSampleRate >= 1) return true;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return (hash >>> 0) / 0x100000000 < flags.clairicSampleRate;
}
