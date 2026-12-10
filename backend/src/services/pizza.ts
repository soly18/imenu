/**
 * Pizza rules shared by the order routes, the kitchen bon and the documents.
 * A pizza is cut into n slices (numbered 1..n, slice 1 starts at 12 o'clock and they run clockwise; stored 0-based).
 * An add-on can cover any set of slices; whole pizza, a half and a quarter are just the usual sets.
 */
export type PizzaPricing = 'proportional' | 'per_part' | 'same';
export const PIZZA_PRICING: readonly string[] = ['proportional', 'per_part', 'same'];
export type Lang = 'he' | 'en' | 'ar' | 'ru';
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** What an add-on costs on k of n slices.
 *  proportional: the whole-pizza price × k/n.  per_part: the price typed for whole / half / quarter (other sizes: by quarters).  same: the whole price however small the part. */
export function sliceFee(mode: string, full: number, half: number | null, quarter: number | null, n: number, k: number): number {
  if (!(k > 0) || !(full > 0 || (half ?? 0) > 0 || (quarter ?? 0) > 0)) return 0;
  if (mode === 'same') return r2(full);
  if (mode === 'per_part') {
    if (k >= n) return r2(full);
    if (k * 2 === n) return r2(half ?? full / 2);
    const q = quarter ?? (full / 4);
    return r2(q * (k * 4) / n);                      // a quarter's price for each quarter of the pizza covered
  }
  return r2(full * k / n);
}

/** Cleans a list of slice numbers: integers 0..n-1, no duplicates, sorted. Empty / missing = the whole pizza. */
export function normalizeSlices(v: any, n: number): number[] {
  const s = new Set<number>();
  for (const x of Array.isArray(v) ? v : []) { const i = Number(x); if (Number.isInteger(i) && i >= 0 && i < n) s.add(i); }
  return s.size ? [...s].sort((a, b) => a - b) : Array.from({ length: n }, (_, i) => i);
}

const W: Record<Lang, any> = {
  he: { whole: 'כל הפיצה', half: 'חצי', right: 'ימין', left: 'שמאל', tr: 'רבע ימין עליון', br: 'רבע ימין תחתון', bl: 'רבע שמאל תחתון', tl: 'רבע שמאל עליון', slices: 'פרוסות', one: 'פרוסה' },
  en: { whole: 'Whole pizza', half: 'Half', right: 'right', left: 'left', tr: 'Quarter top right', br: 'Quarter bottom right', bl: 'Quarter bottom left', tl: 'Quarter top left', slices: 'Slices', one: 'Slice' },
  ar: { whole: 'البيتزا كاملة', half: 'نصف', right: 'يمين', left: 'يسار', tr: 'ربع أعلى اليمين', br: 'ربع أسفل اليمين', bl: 'ربع أسفل اليسار', tl: 'ربع أعلى اليسار', slices: 'شرائح', one: 'شريحة' },
  ru: { whole: 'Вся пицца', half: 'Половина', right: 'правая', left: 'левая', tr: 'Четверть справа сверху', br: 'Четверть справа снизу', bl: 'Четверть слева снизу', tl: 'Четверть слева сверху', slices: 'Куски', one: 'Кусок' },
};

const contiguous = (s: number[], from: number, count: number) => s.length === count && s.every((x, i) => x === from + i);

/** A short name for a set of slices: "Whole pizza", "Half right", "Quarter top left", or "Slices 2,3,7". */
export function partLabel(slices: number[], n: number, lang: Lang): string {
  const T = W[lang], s = [...slices].sort((a, b) => a - b), k = s.length;
  if (k >= n) return T.whole;
  if (n % 2 === 0 && k === n / 2) {
    if (contiguous(s, 0, k)) return `${T.half} ${T.right}`;
    if (contiguous(s, k, k)) return `${T.half} ${T.left}`;
  }
  if (n % 4 === 0 && k === n / 4) {
    for (let q = 0; q < 4; q++) if (contiguous(s, q * k, k)) return T[['tr', 'br', 'bl', 'tl'][q]];
  }
  return `${k === 1 ? T.one : T.slices} ${s.map((i) => i + 1).join(',')}`;
}

export const isWhole = (slices: number[] | null | undefined, n: number | null | undefined) => !slices || !n || slices.length >= n;
export const parseSlices = (csv: any): number[] | null => (csv ? String(csv).split(',').map(Number).filter((x) => Number.isInteger(x)) : null);

/** Groups a pizza's add-ons by the part they cover: what goes on the whole pizza, and every other part with its own number (the bon draws those). */
export function pizzaParts<T extends { slices?: number[] | null; sliceTotal?: number | null }>(choices: T[], n: number, lang: Lang, name: (c: T) => string) {
  const whole: string[] = []; const byKey = new Map<string, { label: string; slices: number[]; names: string[] }>();
  for (const c of choices) {
    const nm = name(c); if (!nm) continue;
    if (isWhole(c.slices, n)) { whole.push(nm); continue; }
    const sl = [...(c.slices as number[])].sort((a, b) => a - b), key = sl.join(',');
    if (!byKey.has(key)) byKey.set(key, { label: partLabel(sl, n, lang), slices: sl, names: [] });
    byKey.get(key)!.names.push(nm);
  }
  const parts = [...byKey.values()].sort((a, b) => a.slices[0] - b.slices[0] || b.slices.length - a.slices.length).map((p, i) => ({ ...p, no: i + 1 }));
  return { whole, parts };
}
