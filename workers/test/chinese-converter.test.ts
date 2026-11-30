import { describe, it, expect } from 'vitest';
import { normalizeToTraditional, normalizeToTraditionalSync } from '../src/utils/chinese-converter';
import { SIMPLIFIED, TRADITIONAL } from '../src/utils/st-characters';

// The 50 bootstrap pairs previously seeded in D1 (migration 0035); the static table must agree.
const BOOTSTRAP: Array<[string, string]> = [
  ['奥', '奧'], ['义', '義'], ['国', '國'], ['际', '際'], ['资', '資'], ['讯', '訊'], ['电', '電'],
  ['脑', '腦'], ['软', '軟'], ['体', '體'], ['业', '業'], ['务', '務'], ['产', '產'], ['发', '發'],
  ['开', '開'], ['关', '關'], ['门', '門'], ['问', '問'], ['题', '題'], ['时', '時'], ['间', '間'],
  ['学', '學'], ['习', '習'], ['实', '實'], ['验', '驗'], ['经', '經'], ['营', '營'], ['销', '銷'],
  ['购', '購'], ['买', '買'], ['卖', '賣'], ['货', '貨'], ['币', '幣'], ['银', '銀'], ['证', '證'],
  ['书', '書'], ['报', '報'], ['纸', '紙'], ['笔', '筆'], ['记', '記'], ['录', '錄'], ['号', '號'],
  ['码', '碼'], ['网', '網'], ['络', '絡'],
];

describe('normalizeToTraditional (static OpenCC char table)', () => {
  it('table is well-formed: equal code-point length, no identity pairs', () => {
    const s = Array.from(SIMPLIFIED);
    const t = Array.from(TRADITIONAL);
    expect(s.length).toBe(t.length);
    expect(s.length).toBeGreaterThan(3000);
    expect(s.some((ch, i) => ch === t[i])).toBe(false);
    for (const keep of Array.from('台后里干')) expect(s).not.toContain(keep);
  });

  it.each(BOOTSTRAP)('keeps previous D1 mapping %s -> %s', (simp, trad) => {
    expect(normalizeToTraditionalSync(simp)).toBe(trad);
  });

  it('converts simplified org names', () => {
    expect(normalizeToTraditionalSync('奥义智慧科技')).toBe('奧義智慧科技');
    expect(normalizeToTraditionalSync('软件开发')).toBe('軟件開發');
  });

  it('converts common simplified chars that OpenCC also lists as their own candidate', () => {
    expect(normalizeToTraditionalSync('万国工厂')).toBe('萬國工廠');
    expect(normalizeToTraditionalSync('广达价格极确')).toBe('廣達價格極確');
  });

  it('leaves traditional text unchanged, including chars that are also simplified forms', () => {
    for (const s of ['台灣大哥大', '臺灣積體電路', '皇后', '里長', '恒智資安', '奧義智慧科技']) {
      expect(normalizeToTraditionalSync(s)).toBe(s);
    }
  });

  it('is idempotent', () => {
    const once = normalizeToTraditionalSync('国际资讯电脑软件');
    expect(normalizeToTraditionalSync(once)).toBe(once);
  });

  it('passes ASCII, digits, punctuation and astral code points through untouched', () => {
    expect(normalizeToTraditionalSync('ACME Corp. 2024 (Taipei)')).toBe('ACME Corp. 2024 (Taipei)');
    expect(normalizeToTraditionalSync('𠀀A')).toBe('𠀀A');
  });

  it('handles null / undefined / empty', () => {
    expect(normalizeToTraditionalSync(null)).toBeNull();
    expect(normalizeToTraditionalSync(undefined)).toBeNull();
    expect(normalizeToTraditionalSync('')).toBe('');
  });

  it('async wrapper matches sync result and ignores env', async () => {
    expect(await normalizeToTraditional('软件', {} as never)).toBe('軟件');
    expect(await normalizeToTraditional(null)).toBeNull();
  });
});
