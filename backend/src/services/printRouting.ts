import { pool } from '../db/connection';

export type RSnap = { optionId?: number | null; namePrimary: string; [k: string]: any };
export type Part<T extends RSnap = RSnap> = { item: boolean; choices: T[] };

/** Print functions an item goes to: the ones set on the item, otherwise the default function(s). [null] = no function exists at all. */
export async function itemFunctions(branchId: number, menuItemId: number): Promise<(number | null)[]> {
  const [own]: any = await pool.execute(
    `SELECT ip.function_id AS id FROM item_print_functions ip JOIN print_functions f ON f.id = ip.function_id WHERE ip.item_id = ? AND f.is_active = 1 AND f.branch_id = ? ORDER BY f.sort_order, f.id`, [menuItemId, branchId]);
  if (own.length) return own.map((r: any) => r.id);
  const [def]: any = await pool.execute('SELECT id FROM print_functions WHERE branch_id = ? AND is_default = 1 AND is_active = 1 ORDER BY sort_order, id', [branchId]);
  return def.length ? def.map((r: any) => r.id) : [null];
}

/** option id -> functions it is printed with (empty = follows its dish). Only active functions. */
export async function optionFunctions(optionIds: number[]): Promise<Map<number, number[]>> {
  const m = new Map<number, number[]>();
  if (!optionIds.length) return m;
  const [rows]: any = await pool.query(
    `SELECT op.option_id AS o, op.function_id AS f FROM option_print_functions op JOIN print_functions f ON f.id = op.function_id WHERE f.is_active = 1 AND op.option_id IN (?)`, [optionIds]);
  for (const r of rows) (m.get(r.o) || m.set(r.o, []).get(r.o)!).push(r.f);
  return m;
}

/**
 * Splits one order line over its functions. A function gets the dish when the dish is routed to it; it gets each add-on
 * that is routed to it, or that has no routing of its own and follows the dish. A function that only has an add-on gets
 * the dish name with just that add-on.
 */
export function splitByFunction<T extends RSnap>(itemF: (number | null)[], snap: T[], opt: Map<number, number[]>): Map<number | null, Part<T>> {
  const out = new Map<number | null, Part<T>>();
  const part = (p: number | null) => out.get(p) || out.set(p, { item: false, choices: [] as T[] }).get(p)!;
  for (const p of itemF) part(p).item = true;
  for (const c of snap) {
    const own = c.optionId ? opt.get(c.optionId) : undefined;
    if (!own || !own.length) { for (const p of itemF) part(p).choices.push(c); }
    else for (const p of own) part(p).choices.push(c);
  }
  return out;
}

/** The printers (= KDS tabs) a function prints on for this terminal: its own settings, or the defaults when the terminal has none. */
async function printersOf(functionId: number, terminalId: number | null): Promise<number[]> {
  const q = async (term: number | null) => {
    const [r]: any = await pool.execute(
      `SELECT fp.printer_id AS id FROM function_printers fp JOIN printers p ON p.id = fp.printer_id AND p.is_active = 1
        WHERE fp.function_id = ? AND ${term === null ? 'fp.terminal_id IS NULL' : 'fp.terminal_id = ?'} ORDER BY fp.sort_order, fp.id`, term === null ? [functionId] : [functionId, term]);
    return r.map((x: any) => x.id as number);
  };
  // A terminal that has any printer settings is fully set up: a function without printers there prints nowhere (only in the "All" KDS tab).
  // A terminal with no settings at all uses the default settings.
  if (terminalId) {
    const [any]: any = await pool.execute('SELECT 1 FROM function_printers WHERE terminal_id = ? LIMIT 1', [terminalId]);
    if (any.length) return q(terminalId);
  }
  return q(null);
}

/** Turns a split by function into a split by printer (a function on two printers makes two parts; two functions on one printer share one). null = no printer found. */
export async function toPrinters<T extends RSnap>(split: Map<number | null, Part<T>>, terminalId: number | null): Promise<Map<number | null, Part<T>>> {
  const out = new Map<number | null, Part<T>>();
  const add = (pid: number | null, part: Part<T>) => {
    const cur = out.get(pid) || out.set(pid, { item: false, choices: [] as T[] }).get(pid)!;
    cur.item = cur.item || part.item;
    for (const c of part.choices) if (!cur.choices.some((x) => (x.optionId && x.optionId === c.optionId) || (!x.optionId && x.namePrimary === c.namePrimary))) cur.choices.push(c);
  };
  for (const [f, part] of split) {
    const ps = f === null ? [] : await printersOf(f, terminalId);
    if (!ps.length) add(null, part); else for (const p of ps) add(p, part);
  }
  return out;
}

export const optionIdsOf = (...lists: RSnap[][]) => [...new Set(lists.flat().map((c) => c.optionId).filter((x): x is number => !!x))];

/**
 * A pizza is one picture: every station that gets the pizza itself prints the WHOLE pizza with all its add-ons, wherever the add-ons are
 * routed. (A station that only has an add-on routed to it still gets just that add-on on the pizza.)
 */
export function wholePizza<T extends RSnap>(split: Map<number | null, Part<T>>, snap: T[]): Map<number | null, Part<T>> {
  if (snap.some((c) => c.sliceTotal)) for (const part of split.values()) if (part.item) part.choices = [...snap];
  return split;
}
