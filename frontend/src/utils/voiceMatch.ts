import type { MenuItem } from '@imenu25/shared';

/** Lower case, no vowel marks / punctuation, Arabic and Russian letter variants folded, so what the recogniser writes and what the menu says compare equal. */
export const norm = (s: string) => s.toLowerCase()
  .replace(/[\u0591-\u05C7\u064B-\u065F\u0670\u0640]/g, '')               // Hebrew niqqud / cantillation, Arabic tashkeel, tatweel
  .replace(/[\u0622\u0623\u0625]/g, '\u0627').replace(/\u0649/g, '\u064A').replace(/\u0629/g, '\u0647')
  .replace(/ё/g, 'е')
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

const lev = (a: string, b: string) => {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n);
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
};
/** one spoken word against one menu word: same, or a small slip (a recogniser rarely spells a dish exactly as the menu does) */
const same = (a: string, b: string) => { if (a === b) return true; const l = Math.min(a.length, b.length); if (l < 4) return false; return lev(a, b) <= (l >= 8 ? 2 : 1); };
/** Hebrew speech glues small words on: ו (and), ה (the), ב / ל / מ … — try the word with them taken off */
const variants = (w: string) => { const v = [w]; if (/^[\u05D0-\u05EA]/.test(w) && w.length > 3) { if (/^[והבלמכש]/.test(w)) v.push(w.slice(1)); if (/^ו[הבלמכש]/.test(w) && w.length > 4) v.push(w.slice(2)); } return v; };

export type VoiceIndex = { item: MenuItem; words: string[] }[];
export function buildIndex(items: MenuItem[]): VoiceIndex {
  const out: VoiceIndex = [];
  for (const it of items) {
    const seen = new Set<string>();
    for (const n of [it.namePrimary, it.nameSecondary, (it as any).nameAr, (it as any).nameRu]) {
      const w = norm(String(n || '')); if (!w || seen.has(w)) continue; seen.add(w); out.push({ item: it, words: w.split(' ') });
    }
  }
  return out.sort((a, b) => b.words.join('').length - a.words.join('').length);          // the longest names first: "cheese pizza" before "pizza"
}

/** The items said in a sentence, in the order they were said. Each spoken word is used once. */
export function matchItems(sentence: string, index: VoiceIndex): MenuItem[] {
  const toks = norm(sentence).split(' ').filter(Boolean);
  const used = new Array(toks.length).fill(false);
  const hits: { at: number; item: MenuItem }[] = [];
  for (const e of index) {
    const k = e.words.length;
    for (let i = 0; i + k <= toks.length; i++) {
      if (used.slice(i, i + k).some(Boolean)) continue;
      if (e.words.every((w, j) => variants(toks[i + j]).some((v) => same(v, w)))) { for (let j = 0; j < k; j++) used[i + j] = true; hits.push({ at: i, item: e.item }); }
    }
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.item);
}
