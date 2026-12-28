import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, AuthRequest, requireRole } from '../middleware/auth';
import { managerPinOk } from '../services/customers';
import { compAddDeduction, compFreeLine, compAddFreeDish } from './orders';

/**
 * Gifts and compensations. What the teller may give is limited (Back Office → Gifts); above the limit a manager PIN is needed.
 *   on this order : a discount (₪ / %), or one dish of the order made free
 *   next order    : a credit (₪) or a free dish, kept on the customer's phone number and applied by itself on his next order
 * Every grant is logged with its reason, teller and value (report in Back Office).
 */
const router = Router();
const MGR = requireRole('admin', 'manager');
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const phoneKey = (v: any) => String(v ?? '').replace(/\D/g, '').slice(-9);
const REASONS = ['late', 'wrong', 'cold', 'quality', 'missing', 'birthday', 'vip', 'other'];
const cleanReason = (v: any) => (REASONS.includes(String(v)) ? String(v) : 'other');
const GIFT = '🎁 ';

async function limitOf(branchId: number): Promise<number> { const [[b]]: any = await pool.execute('SELECT comp_limit AS l FROM branches WHERE id = ?', [branchId]); return Number(b?.l ?? 50); }
/** Teller: up to the limit; above it a manager (signed in, or his PIN). */
async function allowed(req: AuthRequest, value: number): Promise<{ ok: boolean; mgr: boolean; limit: number }> {
  const limit = await limitOf(req.user!.branchId);
  const isMgr = ['admin', 'manager'].includes(req.user!.role);
  if (isMgr || value <= limit) return { ok: true, mgr: isMgr, limit };
  return { ok: await managerPinOk(req.user!.branchId, req.body?.managerPin), mgr: true, limit };
}
async function logComp(req: AuthRequest, a: { orderId?: number | null; phone?: string | null; kind: string; value: number; menuItemId?: number | null; reason: string; note?: string | null; mgr: boolean }) {
  const [r]: any = await pool.execute('INSERT INTO compensations (branch_id, order_id, phone, kind, value, menu_item_id, reason, note, employee_id, manager_ok) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [req.user!.branchId, a.orderId ?? null, a.phone ?? null, a.kind, r2(a.value), a.menuItemId ?? null, a.reason, a.note ? String(a.note).slice(0, 200) : null, req.user!.employeeId, a.mgr ? 1 : 0]);
  return r.insertId as number;
}
const NEEDS = (limit: number) => ({ code: 'NEEDS_MANAGER', limit });

router.get('/settings', authenticate, async (req: AuthRequest, res: Response) => res.json({ limit: await limitOf(req.user!.branchId), reasons: REASONS }));
router.put('/settings', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const l = Number(req.body?.limit); if (!(l >= 0 && l <= 100000)) return res.status(400).json({ code: 'BAD_REQUEST' });
  await pool.execute('UPDATE branches SET comp_limit = ? WHERE id = ?', [r2(l), req.user!.branchId]); res.json({ success: true });
});

// on this order: { orderId, kind: 'discount', amount | percent } | { orderId, kind: 'line', itemId }, reason, note?, managerPin?
router.post('/give', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.body || {}, branchId = req.user!.branchId, orderId = Number(b.orderId), reason = cleanReason(b.reason);
  const [[o]]: any = await pool.execute("SELECT id, total FROM orders WHERE id = ? AND branch_id = ? AND status IN ('open','sent')", [orderId, branchId]);
  if (!o) return res.status(409).json({ code: 'ORDER_CLOSED' });
  const [[dv]]: any = await pool.execute('SELECT phone FROM order_delivery WHERE order_id = ?', [orderId]);
  let value = 0, kind: 'discount' | 'gift_item' = 'discount', itemId = 0, itemName = '';
  if (b.kind === 'line') {
    itemId = Number(b.itemId);
    const [[ln]]: any = await pool.execute('SELECT total_price AS t, name_primary AS n FROM order_items WHERE id = ? AND order_id = ? AND is_voided = 0 AND menu_item_id IS NOT NULL', [itemId, orderId]);
    if (!ln || !(Number(ln.t) > 0)) return res.status(400).json({ code: 'BAD_REQUEST' });
    value = Number(ln.t); kind = 'gift_item'; itemName = ln.n;
  } else {
    const total = Number(o.total); value = b.percent != null ? r2(total * Math.min(100, Number(b.percent)) / 100) : r2(Number(b.amount));
    if (!(value > 0) || value > total + 0.001) return res.status(400).json({ code: 'BAD_AMOUNT', total });
  }
  const g = await allowed(req, value); if (!g.ok) return res.status(403).json(NEEDS(g.limit));
  const label = `${GIFT}${reason}`;
  if (kind === 'gift_item') await compFreeLine(orderId, itemId, label); else await compAddDeduction(orderId, branchId, value, label, b.note ? String(b.note).slice(0, 200) : null);
  await logComp(req, { orderId, phone: dv?.phone ? phoneKey(dv.phone) : null, kind, value, reason, note: b.note || itemName, mgr: g.mgr });
  res.json({ success: true, value });
});

// for the next order: { phone, kind: 'credit', amount } | { phone, kind: 'item', menuItemId }, reason, managerPin?
router.post('/credit', authenticate, async (req: AuthRequest, res: Response) => {
  const b = req.body || {}, branchId = req.user!.branchId, phone = phoneKey(b.phone), reason = cleanReason(b.reason);
  if (phone.length < 7) return res.status(400).json({ code: 'BAD_PHONE' });
  let value = 0, menuItemId: number | null = null;
  if (b.kind === 'item') {
    const [[m]]: any = await pool.execute('SELECT mi.id, mi.price FROM menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id WHERE mi.id = ? AND mg.branch_id = ?', [Number(b.menuItemId), branchId]);
    if (!m) return res.status(400).json({ code: 'BAD_REQUEST' }); value = Number(m.price); menuItemId = m.id;
  } else { value = r2(Number(b.amount)); if (!(value > 0 && value <= 100000)) return res.status(400).json({ code: 'BAD_AMOUNT' }); }
  const g = await allowed(req, value); if (!g.ok) return res.status(403).json(NEEDS(g.limit));
  const compId = await logComp(req, { orderId: b.orderId ? Number(b.orderId) : null, phone, kind: b.kind === 'item' ? 'next_item' : 'credit', value, menuItemId, reason, note: b.note, mgr: g.mgr });
  await pool.execute('INSERT INTO customer_credits (branch_id, phone, kind, amount, menu_item_id, reason, comp_id, expires_at) VALUES (?,?,?,?,?,?,?, DATE_ADD(CURDATE(), INTERVAL 90 DAY))', [branchId, phone, b.kind === 'item' ? 'item' : 'credit', b.kind === 'item' ? 0 : value, menuItemId, reason, compId]);
  res.json({ success: true });
});

async function waiting(branchId: number, phone: string) {
  const [rows]: any = await pool.execute(`SELECT c.id, c.kind, c.amount, c.menu_item_id AS menuItemId, mi.name_primary AS menuName, c.reason, c.created_at AS createdAt FROM customer_credits c LEFT JOIN menu_items mi ON mi.id = c.menu_item_id
    WHERE c.branch_id = ? AND c.phone = ? AND c.used_at IS NULL AND (c.expires_at IS NULL OR c.expires_at >= CURDATE()) ORDER BY c.id`, [branchId, phone]);
  return rows.map((r: any) => ({ ...r, amount: Number(r.amount) }));
}
router.get('/credits', authenticate, async (req: AuthRequest, res: Response) => { const ph = phoneKey(req.query.phone); res.json(ph.length < 7 ? [] : await waiting(req.user!.branchId, ph)); });

/** Puts what waits for this phone onto the order: dishes are added free, a credit is deducted (up to what the order costs; the rest stays). */
export async function applyCredits(branchId: number, orderId: number, phone: string): Promise<{ kind: string; value: number; name?: string }[]> {
  const ph = phoneKey(phone); if (ph.length < 7) return [];
  const [[o]]: any = await pool.execute("SELECT id FROM orders WHERE id = ? AND branch_id = ? AND status IN ('open','sent')", [orderId, branchId]); if (!o) return [];
  const done: { kind: string; value: number; name?: string }[] = [];
  for (const c of await waiting(branchId, ph)) {
    if (c.kind === 'item' && c.menuItemId) {
      if (await compAddFreeDish(orderId, branchId, c.menuItemId, `${GIFT}${c.reason}`)) { await pool.execute('UPDATE customer_credits SET used_order_id = ?, used_at = NOW() WHERE id = ?', [orderId, c.id]); done.push({ kind: 'item', value: 0, name: c.menuName }); }
    } else if (c.kind === 'credit') {
      const [[t]]: any = await pool.execute('SELECT total FROM orders WHERE id = ?', [orderId]);
      const use = r2(Math.min(c.amount, Number(t.total)));
      if (use <= 0) continue;
      await compAddDeduction(orderId, branchId, use, `${GIFT}${c.reason}`, null);
      if (use >= c.amount - 0.001) await pool.execute('UPDATE customer_credits SET used_order_id = ?, used_at = NOW() WHERE id = ?', [orderId, c.id]);
      else await pool.execute('UPDATE customer_credits SET amount = ? WHERE id = ?', [r2(c.amount - use), c.id]);
      done.push({ kind: 'credit', value: use });
    }
  }
  return done;
}
router.post('/apply', authenticate, async (req: AuthRequest, res: Response) => {
  const orderId = Number(req.body?.orderId); let phone = phoneKey(req.body?.phone);
  if (phone.length < 7) { const [[dv]]: any = await pool.execute('SELECT phone FROM order_delivery WHERE order_id = ? AND branch_id = ?', [orderId, req.user!.branchId]); phone = phoneKey(dv?.phone); }
  res.json({ applied: await applyCredits(req.user!.branchId, orderId, phone) });
});

// report: ?days=30
router.get('/report', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30)), b = req.user!.branchId;
  const [byReason]: any = await pool.execute('SELECT reason, COUNT(*) AS n, SUM(value) AS v FROM compensations WHERE branch_id = ? AND created_at >= NOW() - INTERVAL ? DAY GROUP BY reason ORDER BY v DESC', [b, days]);
  const [byEmp]: any = await pool.execute('SELECT COALESCE(NULLIF(CONCAT_WS(" ", e.first_name, e.last_name), ""), "?") AS name, COUNT(*) AS n, SUM(c.value) AS v FROM compensations c LEFT JOIN employees e ON e.id = c.employee_id WHERE c.branch_id = ? AND c.created_at >= NOW() - INTERVAL ? DAY GROUP BY c.employee_id, e.first_name, e.last_name ORDER BY v DESC', [b, days]);
  const [rows]: any = await pool.execute('SELECT c.id, c.created_at AS at, c.kind, c.value, c.reason, c.note, c.phone, c.order_id AS orderId, c.manager_ok AS mgr, COALESCE(NULLIF(CONCAT_WS(" ", e.first_name, e.last_name), ""), "?") AS employee FROM compensations c LEFT JOIN employees e ON e.id = c.employee_id WHERE c.branch_id = ? AND c.created_at >= NOW() - INTERVAL ? DAY ORDER BY c.id DESC LIMIT 100', [b, days]);
  const [[tot]]: any = await pool.execute('SELECT COUNT(*) AS n, COALESCE(SUM(value),0) AS v FROM compensations WHERE branch_id = ? AND created_at >= NOW() - INTERVAL ? DAY', [b, days]);
  res.json({ days, count: Number(tot.n), total: Number(tot.v), byReason: byReason.map((x: any) => ({ ...x, v: Number(x.v) })), byEmployee: byEmp.map((x: any) => ({ ...x, v: Number(x.v) })), rows: rows.map((x: any) => ({ ...x, value: Number(x.value) })) });
});

export default router;
