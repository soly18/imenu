import { pool } from '../db/connection';

export type RSnap = { optionId?: number | null; namePrimary: string; [k: string]: any };
export type Part<T extends RSnap = RSnap> = { item: boolean; choices: T[] };

/** Printers an item goes to: the ones set on the item, otherwise the default station(s). [null] = no stations exist at all. */
export async function itemPrinters(branchId: number, menuItemId: number): Promise<(number | null)[]> {
  const [own]: any = await pool.execute(
    `SELECT ip.printer_id AS id FROM menu_item_printers ip JOIN printers p ON p.id = ip.printer_id WHERE ip.item_id = ? AND p.is_active = 1 AND p.branch_id = ? ORDER BY p.sort_order, p.id`, [menuItemId, branchId]);
  if (own.length) return own.map((r: any) => r.id);
  const [def]: any = await pool.execute('SELECT id FROM printers WHERE branch_id = ? AND is_default = 1 AND is_active = 1 ORDER BY sort_order, id', [branchId]);
  return def.length ? def.map((r: any) => r.id) : [null];
}

/** option id -> printers it is sent to (empty = follows its item). Only active printers. */
export async function optionPrinters(optionIds: number[]): Promise<Map<number, number[]>> {
  const m = new Map<number, number[]>();
  if (!optionIds.length) return m;
  const [rows]: any = await pool.query(
    `SELECT cp.option_id AS o, cp.printer_id AS p FROM choice_option_printers cp JOIN printers pr ON pr.id = cp.printer_id WHERE pr.is_active = 1 AND cp.option_id IN (?)`, [optionIds]);
  for (const r of rows) (m.get(r.o) || m.set(r.o, []).get(r.o)!).push(r.p);
  return m;
}

/**
 * Splits one order line over its stations. A station gets the dish when the dish is routed to it; it gets each add-on
 * that is routed to it, or that has no routing of its own and follows the dish. A station that only has an add-on gets
 * the dish name with just that add-on.
 */
export function splitByPrinter<T extends RSnap>(itemP: (number | null)[], snap: T[], opt: Map<number, number[]>): Map<number | null, Part<T>> {
  const out = new Map<number | null, Part<T>>();
  const part = (p: number | null) => out.get(p) || out.set(p, { item: false, choices: [] as T[] }).get(p)!;
  for (const p of itemP) part(p).item = true;
  for (const c of snap) {
    const own = c.optionId ? opt.get(c.optionId) : undefined;
    if (!own || !own.length) { for (const p of itemP) part(p).choices.push(c); }
    else for (const p of own) part(p).choices.push(c);
  }
  return out;
}

export const optionIdsOf = (...lists: RSnap[][]) => [...new Set(lists.flat().map((c) => c.optionId).filter((x): x is number => !!x))];
