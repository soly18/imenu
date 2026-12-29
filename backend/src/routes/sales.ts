import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { modulesOn } from './inventory';
import { load, recipeCost, unitCost, type World, type Line } from './recipes';

/** The sales link: a paid order lowers stock by its recipes and records what each dish earned and cost. */
const router = Router();
const r2 = (n: number) => Math.round(n * 100) / 100, r3 = (n: number) => Math.round(n * 1000) / 1000;

/** A recipe flattened to raw stock items: made-in-house items are replaced by what they are made of. */
function explode(w: World, lines: Line[], mult: number, out: Map<number, number>, depth = 0, seen = new Set<number>()) {
  for (const l of lines) {
    const keep = 1 - Math.min(90, Math.max(0, l.wastePct)) / 100; const q = (l.qty * mult) / keep;
    const rid = w.prepByItem.get(l.itemId);
    if (rid && depth < 5 && !seen.has(l.itemId)) { const rec = w.recipes.get(rid)!; const s2 = new Set(seen); s2.add(l.itemId); explode(w, rec.lines, q / rec.yieldQty, out, depth + 1, s2); }
    else out.set(l.itemId, (out.get(l.itemId) ?? 0) + q);
  }
}

/** Called after an order is paid. Safe to call twice (each order line is recorded once) and never throws. */
export async function recordSale(orderId: number): Promise<void> {
  try {
    if (!(await modulesOn()).inventory) return;
    const [[o]]: any = await pool.execute('SELECT id, branch_id AS branchId, subtotal, line_discount_total AS lineDisc, discount_total AS disc, closed_at AS closedAt FROM orders WHERE id = ?', [orderId]); if (!o) return;
    const [items]: any = await pool.execute(
      `SELECT oi.id, oi.menu_item_id AS menuItemId, oi.name_primary AS name, oi.quantity, COALESCE(oi.vat_rate, mi.vat_rate, 0) AS rate, mi.weight_item AS weightItem,
              oi.total_price + COALESCE(ex.extras, 0) * oi.quantity - COALESCE(oi.discount_amount, 0) AS net
         FROM order_items oi LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
         LEFT JOIN (SELECT order_item_id, SUM(extra_price) AS extras FROM order_item_choices GROUP BY order_item_id) ex ON ex.order_item_id = oi.id
        WHERE oi.order_id = ? AND oi.is_voided = 0 AND oi.menu_item_id IS NOT NULL`, [orderId]);
    if (!items.length) return;
    const base = Number(o.subtotal) - Number(o.lineDisc); const orderDisc = Number(o.disc) - Number(o.lineDisc);
    const keepRatio = base > 0 ? Math.max(0, 1 - orderDisc / base) : 1;          // the share of each line that was really paid after the order-level discount
    const w = await load(o.branchId);
    const [rc]: any = await pool.execute('SELECT id, menu_item_id AS menuItemId FROM inv_recipes WHERE branch_id = ? AND menu_item_id IS NOT NULL', [o.branchId]);
    const recOf = new Map<number, number>(rc.map((r: any) => [r.menuItemId, r.id]));
    for (const it of items) {
      if (it.weightItem) continue;                                              // sold by weight: no per-portion recipe
      const qty = Number(it.quantity) || 0; if (qty <= 0) continue;
      const revenue = r2((Number(it.net) * keepRatio) / (1 + Number(it.rate) / 100));
      const rid = recOf.get(it.menuItemId); const rec = rid ? w.recipes.get(rid) : null;
      const cost = rec ? r2((recipeCost(w, rec.lines).cost / rec.yieldQty) * qty) : null;
      const [ins]: any = await pool.execute('INSERT IGNORE INTO inv_sales (branch_id, order_id, order_item_id, menu_item_id, name, qty, revenue, cost, sold_at) VALUES (?,?,?,?,?,?,?,?,?)', [o.branchId, orderId, it.id, it.menuItemId, String(it.name).slice(0, 200), qty, revenue, cost, o.closedAt ?? new Date()]);
      if (!ins.affectedRows || !rec) continue;                                  // already recorded, or no recipe: nothing to take off the shelf
      const raw = new Map<number, number>(); explode(w, rec.lines, qty / rec.yieldQty, raw);
      for (const [itemId, q] of raw) { const c = unitCost(w, itemId).cost; await pool.execute("INSERT INTO inv_moves (branch_id, item_id, kind, qty, unit_cost, note) VALUES (?,?,'sale',?,?,?)", [o.branchId, itemId, -r3(q), r2(c), `order #${orderId}`]); }
    }
  } catch (e: any) { console.error('recordSale failed for order', orderId, e?.message || e); }
}

const needOn = async (res: Response) => { if (!(await modulesOn()).inventory) { res.status(403).json({ code: 'MODULE_OFF' }); return false; } return true; };
const day = (d: Date) => d.toISOString().slice(0, 10);

/** Revenue, cost and gross profit for a period, by dish and by day. `days` = 1 means today only. */
router.get('/report', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const bid = req.user!.branchId;
  const days = Math.min(366, Math.max(1, Number(req.query.days) || 7));
  const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - (days - 1));
  const [byDish]: any = await pool.execute(
    `SELECT menu_item_id AS id, MAX(name) AS name, SUM(qty) AS qty, SUM(revenue) AS revenue, SUM(cost) AS cost, SUM(CASE WHEN cost IS NULL THEN revenue ELSE 0 END) AS noRecipeRevenue
       FROM inv_sales WHERE branch_id = ? AND sold_at >= ? GROUP BY menu_item_id`, [bid, from]);
  const [byDay]: any = await pool.execute(
    `SELECT DATE_FORMAT(sold_at, '%Y-%m-%d') AS day, SUM(revenue) AS revenue, SUM(cost) AS cost, SUM(CASE WHEN cost IS NULL THEN revenue ELSE 0 END) AS noRecipeRevenue
       FROM inv_sales WHERE branch_id = ? AND sold_at >= ? GROUP BY DATE_FORMAT(sold_at, '%Y-%m-%d') ORDER BY day DESC`, [bid, from]);
  const [[smp]]: any = await pool.execute('SELECT COUNT(*) AS n FROM inv_sales WHERE branch_id = ? AND order_id IS NULL', [bid]);
  const dishes = byDish.map((d: any) => { const rev = Number(d.revenue), cost = d.cost === null ? null : Number(d.cost), hasCost = Number(d.noRecipeRevenue) < rev - 0.005;
    return { id: d.id, name: d.name, qty: Number(d.qty), revenue: r2(rev), cost: hasCost ? r2(cost ?? 0) : null, profit: hasCost ? r2(rev - Number(cost ?? 0)) : null, foodCostPct: hasCost && rev > 0 ? Math.round((Number(cost ?? 0) / rev) * 1000) / 10 : null, noRecipe: !hasCost }; });
  const sum = (k: string) => byDish.reduce((a: number, d: any) => a + Number(d[k] ?? 0), 0);
  const revenue = sum('revenue'), cost = sum('cost'), noRec = sum('noRecipeRevenue'), covered = revenue - noRec;
  res.json({
    days, sample: Number(smp.n) > 0,
    totals: { revenue: r2(revenue), cost: r2(cost), profit: r2(covered - cost), foodCostPct: covered > 0 ? Math.round((cost / covered) * 1000) / 10 : null, coveragePct: revenue > 0 ? Math.round((covered / revenue) * 100) : null, noRecipeRevenue: r2(noRec) },
    dishes, daily: byDay.map((d: any) => ({ day: d.day, revenue: r2(Number(d.revenue)), cost: r2(Number(d.cost ?? 0)), profit: r2(Number(d.revenue) - Number(d.noRecipeRevenue) - Number(d.cost ?? 0)) })),
  });
});

/** Sample sales for the last 14 days, from the dishes that have a recipe. No stock is touched. Removable. */
router.post('/demo', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  try {
    if (!(await needOn(res))) return; const bid = req.user!.branchId;
    const [[n]]: any = await pool.execute('SELECT COUNT(*) AS n FROM inv_sales WHERE branch_id = ?', [bid]); if (Number(n.n) > 0) return res.status(409).json({ code: 'NOT_EMPTY' });
    const w = await load(bid);
    const [dishes]: any = await pool.execute(
      `SELECT i.id, i.name_primary AS name, i.price, i.vat_rate AS vat, rc.id AS rid FROM menu_items i JOIN menu_groups g ON g.id = i.group_id LEFT JOIN inv_recipes rc ON rc.menu_item_id = i.id WHERE g.branch_id = ? AND i.is_active = 1 AND i.price > 0 ORDER BY i.id LIMIT 18`, [bid]);
    if (!dishes.some((d: any) => d.rid)) return res.status(409).json({ code: 'NO_RECIPES' });
    const ins: any[][] = [];
    for (let back = 13; back >= 0; back--) {
      const dt = new Date(); dt.setDate(dt.getDate() - back); dt.setHours(13, 0, 0, 0); const weekend = [5, 6].includes(dt.getDay());
      dishes.forEach((d: any, k: number) => {
        if (!d.rid && k % 4 !== 0) return;                                         // a few dishes without a recipe, so the coverage figure shows
        const qty = Math.max(0, Math.round(((k * 7 + back * 3) % 9) * (weekend ? 1.6 : 1) + (k % 3 === 0 ? 6 : 1)));
        if (!qty) return;
        const rec = d.rid ? w.recipes.get(d.rid)! : null; const per = rec ? recipeCost(w, rec.lines).cost / rec.yieldQty : null;
        ins.push([bid, d.id, String(d.name).slice(0, 200), qty, r2((qty * Number(d.price)) / (1 + Number(d.vat) / 100)), per === null ? null : r2(per * qty), dt]);
      });
    }
    for (const r of ins) await pool.execute('INSERT INTO inv_sales (branch_id, order_id, order_item_id, menu_item_id, name, qty, revenue, cost, sold_at) VALUES (?,NULL,NULL,?,?,?,?,?,?)', r);
    const rows = ins.length;
    res.status(201).json({ success: true, rows });
  } catch (e) { console.error('sales demo', e); if (!res.headersSent) res.status(500).json({ code: 'DEMO_FAILED' }); }
});
router.delete('/demo', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const [r]: any = await pool.execute('DELETE FROM inv_sales WHERE branch_id = ? AND order_id IS NULL', [req.user!.branchId]); res.json({ removed: r.affectedRows });
});

export default router;
