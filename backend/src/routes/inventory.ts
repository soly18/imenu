import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';

/** Back-office modules that a branch can switch on (Settings → Modules). Stored in app_flags as mod_<key> = on. */
export const MODULES = ['inventory'] as const;
export type ModuleKey = typeof MODULES[number];
export async function modulesOn(): Promise<Record<string, boolean>> {
  const [rows]: any = await pool.execute("SELECT name, value FROM app_flags WHERE name LIKE 'mod\\_%'");
  const on: Record<string, boolean> = {}; for (const m of MODULES) on[m] = false;
  for (const r of rows) on[String(r.name).slice(4)] = r.value === 'on';
  return on;
}

export const modulesRouter = Router();
modulesRouter.get('/', authenticate, async (_req: AuthRequest, res: Response) => res.json(await modulesOn()));
modulesRouter.put('/', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  for (const m of MODULES) if (req.body?.[m] !== undefined) await pool.execute("INSERT INTO app_flags (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [`mod_${m}`, req.body[m] ? 'on' : 'off']);
  return res.json(await modulesOn());
});

const router = Router();
const MGR = requireRole('admin', 'manager');
const r3 = (n: number) => Math.round(n * 1000) / 1000, r2 = (n: number) => Math.round(n * 100) / 100;
export const UNITS = ['kg', 'g', 'l', 'ml', 'unit', 'box', 'pack'];
const needOn = async (res: Response) => { if (!(await modulesOn()).inventory) { res.status(403).json({ code: 'MODULE_OFF' }); return false; } return true; };

// ── suppliers ──
router.get('/suppliers', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return;
  const [rows]: any = await pool.execute('SELECT id, name, phone, email, contact, pay_terms AS payTerms, delivery_days AS deliveryDays, notes, is_active AS isActive FROM inv_suppliers WHERE branch_id = ? ORDER BY name', [req.user!.branchId]);
  res.json(rows.map((r: any) => ({ ...r, isActive: !!r.isActive })));
});
const supBody = (b: any) => { const name = String(b?.name ?? '').trim().slice(0, 80); if (!name) return null; const s = (k: string, n: number) => (String(b?.[k] ?? '').trim().slice(0, n) || null);
  return { name, phone: s('phone', 30), email: s('email', 120), contact: s('contact', 80), payTerms: s('payTerms', 40), deliveryDays: s('deliveryDays', 40), notes: s('notes', 255), isActive: b?.isActive !== false }; };
router.post('/suppliers', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const d = supBody(req.body); if (!d) return res.status(400).json({ code: 'BAD_NAME' });
  const [dup]: any = await pool.execute('SELECT id FROM inv_suppliers WHERE branch_id = ? AND name = ?', [req.user!.branchId, d.name]); if (dup.length) return res.status(409).json({ code: 'DUPLICATE_NAME' });
  const [r]: any = await pool.execute('INSERT INTO inv_suppliers (branch_id, name, phone, email, contact, pay_terms, delivery_days, notes, is_active) VALUES (?,?,?,?,?,?,?,?,?)', [req.user!.branchId, d.name, d.phone, d.email, d.contact, d.payTerms, d.deliveryDays, d.notes, d.isActive ? 1 : 0]);
  res.status(201).json({ id: r.insertId });
});
router.put('/suppliers/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const d = supBody(req.body); if (!d) return res.status(400).json({ code: 'BAD_NAME' });
  const [dup]: any = await pool.execute('SELECT id FROM inv_suppliers WHERE branch_id = ? AND name = ? AND id <> ?', [req.user!.branchId, d.name, req.params.id]); if (dup.length) return res.status(409).json({ code: 'DUPLICATE_NAME' });
  const [r]: any = await pool.execute('UPDATE inv_suppliers SET name=?, phone=?, email=?, contact=?, pay_terms=?, delivery_days=?, notes=?, is_active=? WHERE id=? AND branch_id=?', [d.name, d.phone, d.email, d.contact, d.payTerms, d.deliveryDays, d.notes, d.isActive ? 1 : 0, req.params.id, req.user!.branchId]);
  if (!r.affectedRows) return res.status(404).json({ code: 'NOT_FOUND' }); res.json({ success: true });
});
router.delete('/suppliers/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return;
  const [u]: any = await pool.execute('SELECT COUNT(*) AS n FROM inv_items WHERE supplier_id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  if (u[0].n) return res.status(409).json({ code: 'IN_USE' });
  await pool.execute('DELETE FROM inv_suppliers WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]); res.json({ success: true });
});

// ── items (raw materials / goods) with their stock, worked out from the movements ──
const SEL_ITEMS = `SELECT i.id, i.name, i.unit, i.category, i.supplier_id AS supplierId, s.name AS supplierName, i.min_qty AS minQty, i.last_cost AS lastCost, i.vat_exempt AS vatExempt, i.is_active AS isActive,
  COALESCE((SELECT SUM(m.qty) FROM inv_moves m WHERE m.item_id = i.id), 0) AS qty FROM inv_items i LEFT JOIN inv_suppliers s ON s.id = i.supplier_id`;
const itemOut = (r: any) => ({ id: r.id, name: r.name, unit: r.unit, category: r.category, supplierId: r.supplierId, supplierName: r.supplierName, minQty: Number(r.minQty), lastCost: Number(r.lastCost), vatExempt: !!r.vatExempt, isActive: !!r.isActive, qty: r3(Number(r.qty)), low: Number(r.minQty) > 0 && Number(r.qty) < Number(r.minQty), value: r2(Number(r.qty) * Number(r.lastCost)) });
router.get('/items', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return;
  const [rows]: any = await pool.execute(`${SEL_ITEMS} WHERE i.branch_id = ? ORDER BY i.category, i.name`, [req.user!.branchId]);
  res.json(rows.map(itemOut));
});
const itemBody = (b: any) => { const name = String(b?.name ?? '').trim().slice(0, 80), unit = UNITS.includes(b?.unit) ? b.unit : 'unit'; if (!name) return null;
  const sup = Number(b?.supplierId) || null, minQty = r3(Math.max(0, Number(b?.minQty) || 0)), lastCost = r2(Math.max(0, Number(b?.lastCost) || 0));
  return { name, unit, category: String(b?.category ?? '').trim().slice(0, 40) || null, sup, minQty, lastCost, vatExempt: !!b?.vatExempt, isActive: b?.isActive !== false }; };
router.post('/items', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const d = itemBody(req.body); if (!d) return res.status(400).json({ code: 'BAD_NAME' });
  const [dup]: any = await pool.execute('SELECT id FROM inv_items WHERE branch_id = ? AND name = ?', [req.user!.branchId, d.name]); if (dup.length) return res.status(409).json({ code: 'DUPLICATE_NAME' });
  const [r]: any = await pool.execute('INSERT INTO inv_items (branch_id, name, unit, category, supplier_id, min_qty, last_cost, vat_exempt, is_active) VALUES (?,?,?,?,?,?,?,?,?)', [req.user!.branchId, d.name, d.unit, d.category, d.sup, d.minQty, d.lastCost, d.vatExempt ? 1 : 0, d.isActive ? 1 : 0]);
  res.status(201).json({ id: r.insertId });
});
router.put('/items/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return; const d = itemBody(req.body); if (!d) return res.status(400).json({ code: 'BAD_NAME' });
  const [dup]: any = await pool.execute('SELECT id FROM inv_items WHERE branch_id = ? AND name = ? AND id <> ?', [req.user!.branchId, d.name, req.params.id]); if (dup.length) return res.status(409).json({ code: 'DUPLICATE_NAME' });
  const [r]: any = await pool.execute('UPDATE inv_items SET name=?, unit=?, category=?, supplier_id=?, min_qty=?, last_cost=?, vat_exempt=?, is_active=? WHERE id=? AND branch_id=?', [d.name, d.unit, d.category, d.sup, d.minQty, d.lastCost, d.vatExempt ? 1 : 0, d.isActive ? 1 : 0, req.params.id, req.user!.branchId]);
  if (!r.affectedRows) return res.status(404).json({ code: 'NOT_FOUND' }); res.json({ success: true });
});
router.delete('/items/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return;
  const [u]: any = await pool.execute('SELECT COUNT(*) AS n FROM inv_moves WHERE item_id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  if (u[0].n) return res.status(409).json({ code: 'IN_USE' });
  await pool.execute('DELETE FROM inv_items WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]); res.json({ success: true });
});

// ── stock movements: receive (+), waste (-), count (sets the quantity), adjust (±) ──
// POST /api/inventory/moves { itemId, kind: 'receive'|'waste'|'count'|'adjust', qty, unitCost?, expiry?, note? }
router.post('/moves', authenticate, requireRole('admin', 'manager', 'cashier', 'waiter', 'kitchen'), async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return;
  const b = req.body ?? {}, kind = String(b.kind), qtyIn = Number(b.qty), itemId = Number(b.itemId);
  if (!['receive', 'waste', 'count', 'adjust'].includes(kind) || !Number.isFinite(qtyIn) || !itemId) return res.status(400).json({ code: 'BAD_MOVE' });
  if (kind !== 'adjust' && kind !== 'count' && qtyIn <= 0) return res.status(400).json({ code: 'BAD_QTY' });
  if (kind === 'count' && qtyIn < 0) return res.status(400).json({ code: 'BAD_QTY' });
  if ((kind === 'count' || kind === 'adjust') && !['admin', 'manager'].includes(req.user!.role)) return res.status(403).json({ code: 'FORBIDDEN' });
  const [[it]]: any = await pool.execute('SELECT id, last_cost FROM inv_items WHERE id = ? AND branch_id = ?', [itemId, req.user!.branchId]);
  if (!it) return res.status(404).json({ code: 'NOT_FOUND' });
  let qty = r3(qtyIn);
  if (kind === 'waste') qty = -qty;
  if (kind === 'count') { const [[c]]: any = await pool.execute('SELECT COALESCE(SUM(qty),0) AS q FROM inv_moves WHERE item_id = ?', [itemId]); qty = r3(qtyIn - Number(c.q)); }
  const cost = kind === 'receive' && Number(b.unitCost) > 0 ? r2(Number(b.unitCost)) : Number(it.last_cost);
  const expiry = /^\d{4}-\d{2}-\d{2}$/.test(String(b.expiry || '')) ? String(b.expiry) : null;
  await pool.execute('INSERT INTO inv_moves (branch_id, item_id, kind, qty, unit_cost, expiry, note, employee_id) VALUES (?,?,?,?,?,?,?,?)', [req.user!.branchId, itemId, kind, qty, cost, expiry, String(b.note ?? '').slice(0, 255) || null, req.user!.employeeId ?? null]);
  if (kind === 'receive' && Number(b.unitCost) > 0) await pool.execute('UPDATE inv_items SET last_cost = ? WHERE id = ?', [cost, itemId]);
  res.status(201).json({ success: true });
});
// GET /api/inventory/moves?itemId= — the last movements (all, or of one item)
router.get('/moves', authenticate, async (req: AuthRequest, res: Response) => {
  if (!(await needOn(res))) return;
  const id = Number(req.query.itemId) || null;
  const [rows]: any = await pool.execute(`SELECT m.id, m.item_id AS itemId, i.name AS itemName, i.unit, m.kind, m.qty, m.unit_cost AS unitCost, DATE_FORMAT(m.expiry,'%Y-%m-%d') AS expiry, m.note, m.created_at AS createdAt,
    CONCAT_WS(' ', e.first_name, e.last_name) AS employee FROM inv_moves m JOIN inv_items i ON i.id = m.item_id LEFT JOIN employees e ON e.id = m.employee_id
    WHERE m.branch_id = ? ${id ? 'AND m.item_id = ?' : ''} ORDER BY m.id DESC LIMIT 100`, id ? [req.user!.branchId, id] : [req.user!.branchId]);
  res.json(rows.map((r: any) => ({ ...r, qty: Number(r.qty), unitCost: Number(r.unitCost) })));
});

export default router;
