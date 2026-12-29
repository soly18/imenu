import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { modulesOn } from './inventory';

/** Recipes (עץ מוצר) and food cost. A recipe belongs to a menu dish or to a made-in-house item (sauce, dough) that other recipes can use. */
const router = Router();
const MGR = requireRole('admin', 'manager');
const r2 = (n: number) => Math.round(n * 100) / 100, r4 = (n: number) => Math.round(n * 10000) / 10000;
const needOn = async (res: Response) => { if (!(await modulesOn()).inventory) { res.status(403).json({ code: 'MODULE_OFF' }); return false; } return true; };

async function target(): Promise<number> {
  const [r]: any = await pool.execute("SELECT value FROM app_flags WHERE name = 'food_cost_target'");
  const v = Number(r[0]?.value); return v > 0 && v < 100 ? v : 30;
}

export type Line = { itemId: number; qty: number; wastePct: number };
export type World = { items: Map<number, { id: number; name: string; unit: string; category: string | null; lastCost: number }>; recipes: Map<number, { id: number; yieldQty: number; lines: Line[] }>; prepByItem: Map<number, number> };

/** Everything needed to cost recipes, loaded once per request (a branch has hundreds of rows, not millions). */
export async function load(bid: number): Promise<World> {
  const [it]: any = await pool.execute('SELECT id, name, unit, category, last_cost AS lastCost FROM inv_items WHERE branch_id = ?', [bid]);
  const [rc]: any = await pool.execute('SELECT id, menu_item_id AS menuItemId, prep_item_id AS prepItemId, yield_qty AS yieldQty FROM inv_recipes WHERE branch_id = ?', [bid]);
  const [ln]: any = await pool.execute('SELECT l.recipe_id AS recipeId, l.item_id AS itemId, l.qty, l.waste_pct AS wastePct FROM inv_recipe_lines l JOIN inv_recipes r ON r.id = l.recipe_id WHERE r.branch_id = ? ORDER BY l.id', [bid]);
  const w: World = { items: new Map(), recipes: new Map(), prepByItem: new Map() };
  for (const i of it) w.items.set(i.id, { ...i, lastCost: Number(i.lastCost) });
  const byRec = new Map<number, Line[]>(); for (const l of ln) { const a = byRec.get(l.recipeId) ?? []; a.push({ itemId: l.itemId, qty: Number(l.qty), wastePct: Number(l.wastePct) }); byRec.set(l.recipeId, a); }
  for (const r of rc) { w.recipes.set(r.id, { id: r.id, yieldQty: Number(r.yieldQty) || 1, lines: byRec.get(r.id) ?? [] }); if (r.prepItemId) w.prepByItem.set(r.prepItemId, r.id); }
  return w;
}

/** Cost of one unit of a stock item: the last purchase price, or, for a made-in-house item, its recipe cost divided by the batch yield. */
export function unitCost(w: World, itemId: number, depth = 0, seen = new Set<number>()): { cost: number; missing: boolean } {
  const it = w.items.get(itemId); if (!it) return { cost: 0, missing: true };
  const rid = w.prepByItem.get(itemId);
  if (rid && depth < 5 && !seen.has(itemId)) {
    const rec = w.recipes.get(rid)!; const s2 = new Set(seen); s2.add(itemId);
    const c = recipeCost(w, rec.lines, depth + 1, s2);
    return { cost: c.cost / rec.yieldQty, missing: c.missing };
  }
  return { cost: it.lastCost, missing: it.lastCost <= 0 };
}
function lineCost(w: World, l: Line, depth: number, seen: Set<number>) {
  const u = unitCost(w, l.itemId, depth, seen); const keep = 1 - Math.min(90, Math.max(0, l.wastePct)) / 100;
  return { unitCost: u.cost, cost: (l.qty * u.cost) / keep, missing: u.missing };
}
export function recipeCost(w: World, lines: Line[], depth = 0, seen = new Set<number>()) {
  let cost = 0, missing = false; for (const l of lines) { const c = lineCost(w, l, depth, seen); cost += c.cost; if (c.missing) missing = true; }
  return { cost, missing };
}
export const netPrice = (price: number, vat: number) => price / (1 + (Number(vat) || 0) / 100);

// ── settings ──
router.get('/settings', authenticate, async (_req: AuthRequest, res: Response) => { if (!(await needOn(res))) return; res.json({ target: await target() }); });
router.put('/settings', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const t = Math.round(Number(req.body?.target)); if (!(t > 0 && t < 100)) return res.status(400).json({ code: 'BAD_TARGET' });
  await pool.execute("INSERT INTO app_flags (name, value) VALUES ('food_cost_target', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [String(t)]); res.json({ target: t });
});

// ── dishes: every active menu item with its cost and food-cost % ──
router.get('/dishes', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const bid = req.user!.branchId;
  const w = await load(bid); const tgt = await target();
  const [rows]: any = await pool.execute(
    `SELECT i.id, i.name_primary AS name, g.id AS groupId, g.name_primary AS grp, i.price, i.vat_rate AS vat, rc.id AS recipeId
       FROM menu_items i JOIN menu_groups g ON g.id = i.group_id LEFT JOIN inv_recipes rc ON rc.menu_item_id = i.id
      WHERE g.branch_id = ? AND i.is_active = 1 ORDER BY g.sort_order, i.sort_order, i.id`, [bid]);
  const dishes = rows.map((r: any) => {
    const price = Number(r.price), net = netPrice(price, r.vat);
    let cost: number | null = null, missing = false, pct: number | null = null;
    if (r.recipeId) { const rec = w.recipes.get(r.recipeId)!; const c = recipeCost(w, rec.lines); cost = r2(c.cost / rec.yieldQty); missing = c.missing; pct = net > 0 ? Math.round((cost / net) * 1000) / 10 : null; }
    return { id: r.id, name: r.name, groupId: r.groupId, group: r.grp, price, hasRecipe: !!r.recipeId, cost, foodCostPct: pct, missingPrices: missing };
  });
  const withR = dishes.filter((d: any) => d.hasRecipe && d.foodCostPct !== null);
  res.json({ target: tgt, dishes, summary: { total: dishes.length, withRecipe: dishes.filter((d: any) => d.hasRecipe).length, over: withR.filter((d: any) => d.foodCostPct > tgt).length, avgPct: withR.length ? Math.round((withR.reduce((a: number, d: any) => a + d.foodCostPct, 0) / withR.length) * 10) / 10 : null } });
});

async function recipeView(w: World, recipeId: number | null, price: number, vat: number) {
  const rec = recipeId ? w.recipes.get(recipeId) : null; const lines = rec?.lines ?? [];
  const out = lines.map((l) => { const it = w.items.get(l.itemId)!; const c = lineCost(w, l, 0, new Set()); return { itemId: l.itemId, name: it?.name ?? '?', unit: it?.unit ?? 'unit', qty: l.qty, wastePct: l.wastePct, unitCost: r4(c.unitCost), cost: r2(c.cost), missingPrice: c.missing }; });
  const total = r2(out.reduce((a, l) => a + l.cost, 0)); const yieldQty = rec?.yieldQty ?? 1; const per = r2(total / yieldQty);
  const net = netPrice(price, vat); const tgt = await target();
  return { yieldQty, lines: out, total, perPortion: per, net: r2(net), foodCostPct: net > 0 && out.length ? Math.round((per / net) * 1000) / 10 : null, profit: r2(net - per), suggestedPrice: out.length ? r2((per / (tgt / 100)) * (1 + (Number(vat) || 0) / 100)) : null, target: tgt };
}

const parseBody = (b: any): { yieldQty: number; lines: Line[] } | null => {
  const y = Number(b?.yieldQty ?? 1); if (!(y > 0 && y <= 100000)) return null;
  const lines: Line[] = []; const seen = new Set<number>();
  for (const l of Array.isArray(b?.lines) ? b.lines : []) { const itemId = Number(l.itemId), qty = Number(l.qty), wastePct = Number(l.wastePct ?? 0) || 0; if (!(itemId > 0) || !(qty > 0) || seen.has(itemId)) continue; seen.add(itemId); lines.push({ itemId, qty, wastePct: Math.min(90, Math.max(0, wastePct)) }); }
  return { yieldQty: y, lines };
};
async function saveRecipe(bid: number, col: 'menu_item_id' | 'prep_item_id', ownerId: number, body: { yieldQty: number; lines: Line[] }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [ex]: any = await conn.execute(`SELECT id FROM inv_recipes WHERE ${col} = ?`, [ownerId]); let id: number | null = ex[0]?.id ?? null;
    if (!body.lines.length) { if (id) await conn.execute('DELETE FROM inv_recipes WHERE id = ?', [id]); await conn.commit(); return null; }
    if (id) await conn.execute('UPDATE inv_recipes SET yield_qty = ? WHERE id = ?', [body.yieldQty, id]);
    else { const [r]: any = await conn.execute(`INSERT INTO inv_recipes (branch_id, ${col}, yield_qty) VALUES (?,?,?)`, [bid, ownerId, body.yieldQty]); id = r.insertId; }
    await conn.execute('DELETE FROM inv_recipe_lines WHERE recipe_id = ?', [id]);
    for (const l of body.lines) await conn.execute('INSERT INTO inv_recipe_lines (recipe_id, item_id, qty, waste_pct) VALUES (?,?,?,?)', [id, l.itemId, l.qty, l.wastePct]);
    await conn.commit(); return id;
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}

router.get('/dish/:id', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const bid = req.user!.branchId;
  const [m]: any = await pool.execute('SELECT i.id, i.name_primary AS name, i.price, i.vat_rate AS vat FROM menu_items i JOIN menu_groups g ON g.id = i.group_id WHERE i.id = ? AND g.branch_id = ?', [req.params.id, bid]);
  if (!m.length) return res.status(404).json({ code: 'NOT_FOUND' });
  const w = await load(bid); const [rc]: any = await pool.execute('SELECT id FROM inv_recipes WHERE menu_item_id = ?', [m[0].id]);
  let same: number | null = null; for (const it of w.items.values()) if (it.name === String(m[0].name).slice(0, 80)) same = it.id;
  res.json({ id: m[0].id, name: m[0].name, price: Number(m[0].price), sameItemId: rc.length ? null : same, ...(await recipeView(w, rc[0]?.id ?? null, Number(m[0].price), m[0].vat)) });
});
router.put('/dish/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const bid = req.user!.branchId; const b = parseBody(req.body); if (!b) return res.status(400).json({ code: 'BAD_BODY' });
  const [m]: any = await pool.execute('SELECT i.id, i.price, i.vat_rate AS vat FROM menu_items i JOIN menu_groups g ON g.id = i.group_id WHERE i.id = ? AND g.branch_id = ?', [req.params.id, bid]);
  if (!m.length) return res.status(404).json({ code: 'NOT_FOUND' });
  const [ok]: any = b.lines.length ? await pool.query('SELECT COUNT(*) AS n FROM inv_items WHERE branch_id = ? AND id IN (?)', [bid, b.lines.map((l) => l.itemId)]) : [[{ n: 0 }]];
  if (b.lines.length && Number(ok[0].n) !== b.lines.length) return res.status(400).json({ code: 'BAD_ITEM' });
  const id = await saveRecipe(bid, 'menu_item_id', m[0].id, b); const w = await load(bid);
  res.json(await recipeView(w, id, Number(m[0].price), m[0].vat));
});
router.post('/dish/:id/copy-from/:otherId', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const bid = req.user!.branchId;
  const w = await load(bid); const [src]: any = await pool.execute('SELECT id FROM inv_recipes WHERE menu_item_id = ? AND branch_id = ?', [req.params.otherId, bid]);
  const [dst]: any = await pool.execute('SELECT i.id, i.price, i.vat_rate AS vat FROM menu_items i JOIN menu_groups g ON g.id = i.group_id WHERE i.id = ? AND g.branch_id = ?', [req.params.id, bid]);
  if (!src.length || !dst.length) return res.status(404).json({ code: 'NOT_FOUND' });
  const rec = w.recipes.get(src[0].id)!; const id = await saveRecipe(bid, 'menu_item_id', dst[0].id, { yieldQty: rec.yieldQty, lines: rec.lines });
  res.json(await recipeView(await load(bid), id, Number(dst[0].price), dst[0].vat));
});

// ── made-in-house items (sauces, doughs): stock items with their own recipe and batch yield ──
router.get('/preps', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const w = await load(req.user!.branchId);
  const out = [...w.prepByItem.entries()].map(([itemId, rid]) => { const it = w.items.get(itemId)!; const rec = w.recipes.get(rid)!; const c = recipeCost(w, rec.lines); return { itemId, name: it.name, unit: it.unit, yieldQty: rec.yieldQty, batchCost: r2(c.cost), unitCost: r4(c.cost / rec.yieldQty), lineCount: rec.lines.length, missingPrices: c.missing }; });
  res.json(out.sort((a, b) => a.name.localeCompare(b.name)));
});
router.get('/prep/:itemId', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const w = await load(req.user!.branchId); const it = w.items.get(Number(req.params.itemId)); if (!it) return res.status(404).json({ code: 'NOT_FOUND' });
  const rid = w.prepByItem.get(it.id) ?? null; const v = await recipeView(w, rid, 0, 0);
  res.json({ id: it.id, name: it.name, unit: it.unit, ...v, perUnit: r4(v.total / v.yieldQty) });
});
router.put('/prep/:itemId', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const bid = req.user!.branchId; const b = parseBody(req.body); if (!b) return res.status(400).json({ code: 'BAD_BODY' });
  const w = await load(bid); const it = w.items.get(Number(req.params.itemId)); if (!it) return res.status(404).json({ code: 'NOT_FOUND' });
  if (b.lines.some((l) => l.itemId === it.id)) return res.status(400).json({ code: 'SELF_REFERENCE' });
  // a made-in-house item must not (directly or through another made-in-house item) contain itself
  const uses = (id: number, seen = new Set<number>()): boolean => { if (id === it.id) return true; if (seen.has(id)) return false; seen.add(id); const rid = w.prepByItem.get(id); return !!rid && w.recipes.get(rid)!.lines.some((l) => uses(l.itemId, seen)); };
  if (b.lines.some((l) => uses(l.itemId))) return res.status(400).json({ code: 'CYCLE' });
  const id = await saveRecipe(bid, 'prep_item_id', it.id, b); const w2 = await load(bid); const v = await recipeView(w2, id, 0, 0);
  res.json({ ...v, perUnit: r4(v.total / v.yieldQty) });
});

// ── sample recipes for the demo data ──
router.post('/demo', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  try { await demoRecipes(req, res); } catch (e) { console.error('recipes demo', e); if (!res.headersSent) res.status(500).json({ code: 'DEMO_FAILED' }); }
});
async function demoRecipes(req: AuthRequest, res: Response) {
  if (!(await needOn(res))) return; const bid = req.user!.branchId;
  const [[n]]: any = await pool.execute('SELECT COUNT(*) AS n FROM inv_recipes WHERE branch_id = ?', [bid]); if (Number(n.n) > 0) return res.status(409).json({ code: 'NOT_EMPTY' });
  const [its]: any = await pool.execute('SELECT id, name, unit FROM inv_items WHERE branch_id = ?', [bid]); const by = new Map<string, number>(its.map((i: any) => [i.name, i.id]));
  const need = ['עגבניות', 'מלפפונים', 'בצל', 'חסה', 'גבינה צהובה', 'שמנת לבישול', 'בשר טחון', 'חזה עוף', 'קמח', 'שמן קנולה', 'מלח', 'לימון', 'חמאה', 'חלב 3%'];
  if (need.some((k) => !by.has(k))) return res.status(409).json({ code: 'NO_SAMPLE_ITEMS' });
  const id = (k: string) => by.get(k)!;
  // a made-in-house item: house sauce, 2 litres per batch
  const [ex]: any = await pool.execute("SELECT id FROM inv_items WHERE branch_id = ? AND name = 'רוטב הבית'", [bid]);
  const pr: any = ex.length ? { insertId: ex[0].id } : (await pool.execute("INSERT INTO inv_items (branch_id, name, unit, category, min_qty, last_cost) VALUES (?, 'רוטב הבית', 'l', 'הכנות', 2, 0)", [bid]))[0];
  await saveRecipe(bid, 'prep_item_id', pr.insertId, { yieldQty: 2, lines: [{ itemId: id('שמנת לבישול'), qty: 1, wastePct: 0 }, { itemId: id('בצל'), qty: 0.4, wastePct: 10 }, { itemId: id('שמן קנולה'), qty: 0.1, wastePct: 0 }, { itemId: id('מלח'), qty: 0.02, wastePct: 0 }] });
  const [dishes]: any = await pool.execute('SELECT i.id, i.name_primary AS name FROM menu_items i JOIN menu_groups g ON g.id = i.group_id WHERE g.branch_id = ? AND i.is_active = 1 ORDER BY g.sort_order, i.sort_order, i.id', [bid]);
  const bases: Line[][] = [
    [{ itemId: id('בשר טחון'), qty: 0.2, wastePct: 5 }, { itemId: id('עגבניות'), qty: 0.06, wastePct: 8 }, { itemId: id('חסה'), qty: 0.1, wastePct: 0 }, { itemId: pr.insertId, qty: 0.03, wastePct: 0 }],
    [{ itemId: id('חזה עוף'), qty: 0.18, wastePct: 6 }, { itemId: id('שמנת לבישול'), qty: 0.08, wastePct: 0 }, { itemId: id('חמאה'), qty: 0.02, wastePct: 0 }],
    [{ itemId: id('עגבניות'), qty: 0.15, wastePct: 5 }, { itemId: id('מלפפונים'), qty: 0.12, wastePct: 3 }, { itemId: id('בצל'), qty: 0.04, wastePct: 10 }, { itemId: id('לימון'), qty: 0.02, wastePct: 0 }],
    [{ itemId: id('קמח'), qty: 0.25, wastePct: 0 }, { itemId: id('גבינה צהובה'), qty: 0.12, wastePct: 0 }, { itemId: id('עגבניות'), qty: 0.08, wastePct: 5 }],
    [{ itemId: id('חזה עוף'), qty: 0.25, wastePct: 6 }, { itemId: id('שמן קנולה'), qty: 0.03, wastePct: 0 }, { itemId: pr.insertId, qty: 0.05, wastePct: 0 }],
  ];
  let k = 0, made = 0;
  for (const d of dishes) {
    const [same]: any = await pool.execute("SELECT i.id FROM inv_items i JOIN inv_suppliers s ON s.id = i.supplier_id WHERE i.branch_id = ? AND i.name = ? AND s.name = 'משקאות פלוס'", [bid, String(d.name).slice(0, 80)]);
    if (same.length) { await saveRecipe(bid, 'menu_item_id', d.id, { yieldQty: 1, lines: [{ itemId: same[0].id, qty: 1, wastePct: 0 }] }); made++; continue; }   // bought ready: one for one
    if (made >= 14) break;
    await saveRecipe(bid, 'menu_item_id', d.id, { yieldQty: 1, lines: bases[k++ % bases.length] }); made++;
  }
  res.status(201).json({ success: true, recipes: made + 1 });
}

export default router;
