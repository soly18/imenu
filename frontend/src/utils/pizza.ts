/** Pizza helpers for the POS: slice prices (same rules as the server, which is the one that counts), part names, and what an add-on looks like on the pizza. */
export type PizzaPricing = 'proportional' | 'per_part' | 'same';
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** What an add-on costs on k of n slices (see backend/src/services/pizza.ts). */
export function sliceFee(mode: PizzaPricing | string | undefined, full: number, half: number | null | undefined, quarter: number | null | undefined, n: number, k: number): number {
  if (!(k > 0) || !(full > 0 || (half ?? 0) > 0 || (quarter ?? 0) > 0)) return 0;
  if (mode === 'same') return r2(full);
  if (mode === 'per_part') {
    if (k >= n) return r2(full);
    if (k * 2 === n) return r2(half ?? full / 2);
    return r2((quarter ?? full / 4) * (k * 4) / n);
  }
  return r2(full * k / n);
}

const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The usual parts of an n-slice pizza: whole, two halves, four quarters (slice 0 starts at 12 o'clock, clockwise). */
export function presets(n: number): { key: string; slices: number[] }[] {
  const out = [{ key: 'whole', slices: range(0, n) }];
  if (n % 2 === 0) out.push({ key: 'right', slices: range(0, n / 2) }, { key: 'left', slices: range(n / 2, n / 2) });
  if (n % 4 === 0) ['tr', 'br', 'bl', 'tl'].forEach((key, q) => out.push({ key, slices: range(q * (n / 4), n / 4) }));
  return out;
}

/** "Whole pizza", "Half right", "Quarter top left" or "Slices 2,3,7" for a set of slices. */
export function partName(t: (k: string, o?: any) => string, slices: number[], n: number): string {
  const s = [...slices].sort((a, b) => a - b);
  if (s.length >= n) return t('pizza.whole');
  const hit = presets(n).find((p) => p.key !== 'whole' && same(p.slices, s));
  if (hit) return t(`pizza.part.${hit.key}`);
  return `${t('pizza.slices')} ${s.map((i) => i + 1).join(',')}`;
}
/** An order line's add-on with its part, when it covers only part of the pizza. */
export function withPart(t: (k: string, o?: any) => string, name: string, c: { slices?: number[] | null; sliceTotal?: number | null }) {
  return c.slices && c.sliceTotal && c.slices.length < c.sliceTotal ? `${name} (${partName(t, c.slices, c.sliceTotal)})` : name;
}

/**
 * An order line's add-ons as display lines. On a pizza they are grouped by part ("Right half: olives, mushrooms"), the whole pizza first,
 * then the parts in slice order; anything that is not a pizza add-on stays a plain list.
 */
export function groupedChoices(t: (k: string, o?: any) => string, list: any[], name: (c: any) => string): string[] {
  const plain = list.filter((c) => !(c.slices && c.sliceTotal));
  const pz = list.filter((c) => c.slices && c.sliceTotal);
  const out: string[] = plain.length ? [plain.map(name).join(', ')] : [];
  if (!pz.length) return out;
  const groups = new Map<string, { first: number; label: string; names: string[] }>();
  for (const c of pz) {
    const whole = c.slices.length >= c.sliceTotal, key = whole ? 'all' : [...c.slices].sort((a: number, b: number) => a - b).join(',');
    if (!groups.has(key)) groups.set(key, { first: whole ? -1 : Math.min(...c.slices), label: partName(t, c.slices, c.sliceTotal), names: [] });
    groups.get(key)!.names.push(name(c));
  }
  for (const g of [...groups.values()].sort((a, b) => a.first - b.first)) out.push(`${g.label}: ${g.names.join(', ')}`);
  return out;
}

/**
 * An order line's add-ons as display lines, each with the price it adds (per one unit of the line; 0 = free).
 * A paid add-on has a line of its own so its price shows; free ones share one line. On a pizza they are grouped by part
 * ("Right half: olives, mushrooms", the price of the part is the sum), the whole pizza first, then the parts in slice order.
 */
export function pricedChoices(t: (k: string, o?: any) => string, list: any[], name: (c: any) => string): { text: string; price: number }[] {
  const price = (c: any) => Number(c.extraPrice) || 0;
  const plain = list.filter((c) => !(c.slices && c.sliceTotal));
  const pz = list.filter((c) => c.slices && c.sliceTotal);
  const out: { text: string; price: number }[] = [];
  const free = plain.filter((c) => !price(c));
  if (free.length) out.push({ text: free.map(name).join(', '), price: 0 });
  for (const c of plain.filter((x) => price(x) > 0)) out.push({ text: name(c), price: price(c) });
  if (!pz.length) return out;
  const groups = new Map<string, { first: number; label: string; names: string[]; price: number }>();
  for (const c of pz) {
    const whole = c.slices.length >= c.sliceTotal, key = whole ? 'all' : [...c.slices].sort((a: number, b: number) => a - b).join(',');
    if (!groups.has(key)) groups.set(key, { first: whole ? -1 : Math.min(...c.slices), label: partName(t, c.slices, c.sliceTotal), names: [], price: 0 });
    const g = groups.get(key)!; g.names.push(name(c)); g.price += price(c);
  }
  for (const g of [...groups.values()].sort((a, b) => a.first - b.first)) out.push({ text: `${g.label}: ${g.names.join(', ')}`, price: Math.round(g.price * 100) / 100 });
  return out;
}

/* ---------- what an add-on looks like ---------- */
export const TOPPINGS = ['olives', 'mushrooms', 'onion', 'pepperoni', 'corn', 'pepper', 'tomato', 'pineapple', 'cheese', 'basil', 'anchovy', 'jalapeno', 'bacon'] as const;
const WORDS: Record<string, RegExp> = {
  olives: /זית|olive|زيتون|оливк|маслин/i, mushrooms: /פטרי|mushroom|فطر|гриб|шампин/i, onion: /בצל|onion|بصل|лук/i, pepperoni: /פפרוני|סלמי|pepperoni|salami|بيبروني|سلامي|пепперони|салями/i,
  corn: /תירס|corn|ذرة|кукуруз/i, jalapeno: /חלפיניו|jalape|هالابينو|халапеньо/i, pepper: /פלפל|pepper|فلفل|перец/i, tomato: /עגבני|tomato|طماطم|بندورة|помидор|томат/i,
  pineapple: /אננס|pineapple|أناناس|ананас/i, cheese: /גבינ|מוצרלה|פרמזן|mozzarella|cheese|parmesan|جبن|موزاريلا|сыр|моцарелла/i, basil: /בזיל|basil|ريحان|базилик/i,
  anchovy: /אנשובי|anchov|أنشوجة|анчоус/i, bacon: /בייקון|נקניק|חזיר|bacon|ham|sausage|لحم مقدد|ветчин|бекон|колбас/i,
};
/** The picture kind for an add-on: the one set in the back office, else guessed from its name, else null (a plain coloured dot, or its own photo). */
export function toppingKind(o: { topping?: string | null; namePrimary?: string; nameSecondary?: string | null; nameAr?: string | null; nameRu?: string | null }): string | null {
  if (o.topping) return o.topping;
  const text = [o.namePrimary, o.nameSecondary, o.nameAr, o.nameRu].filter(Boolean).join(' ');
  for (const k of ['jalapeno', ...Object.keys(WORDS).filter((x) => x !== 'jalapeno')]) if (WORDS[k].test(text)) return k;
  return null;
}
