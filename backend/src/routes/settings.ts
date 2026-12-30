import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { getTipSettings } from '../services/tipSplit';

import { COURSES } from '../services/courses';
const router = Router();

// GET /api/settings/courses — does the branch serve table meals in courses (hold / fire)? + the course catalogue (any signed-in user)
router.get('/courses', authenticate, async (req: AuthRequest, res: Response) => {
  const [[b]]: any = await pool.execute('SELECT courses_enabled AS e FROM branches WHERE id = ?', [req.user!.branchId]);
  return res.json({ enabled: !!b?.e, courses: COURSES.map((c, i) => ({ key: c.key, sort: i, names: c.names })) });
});
// PUT /api/settings/courses { enabled }
router.put('/courses', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  await pool.execute('UPDATE branches SET courses_enabled = ? WHERE id = ?', [req.body?.enabled ? 1 : 0, req.user!.branchId]);
  return res.json({ success: true });
});
// GET/PUT /api/settings/z-open-orders — may a Z report be run while orders are still open? (default: no)
export async function zAllowsOpenOrders(): Promise<boolean> {
  try { const [[r]]: any = await pool.execute("SELECT value FROM app_flags WHERE name = 'z_open_orders'"); return r?.value === 'on'; } catch { return false; }
}
router.get('/z-open-orders', authenticate, requireRole('admin', 'manager'), async (_req: AuthRequest, res: Response) => res.json({ enabled: await zAllowsOpenOrders() }));
router.put('/z-open-orders', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  await pool.execute("INSERT INTO app_flags (name, value) VALUES ('z_open_orders', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [req.body?.enabled ? 'on' : 'off']);
  return res.json({ success: true });
});
const ROLES = ['admin', 'manager', 'cashier', 'waiter', 'kitchen'];

// GET /api/settings/tips — how tips are shared between the staff
router.get('/tips', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => res.json(await getTipSettings(pool, req.user!.branchId)));

// PUT /api/settings/tips { serverPercent, poolRoles[], poolMethod }
router.put('/tips', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const pct = Number(req.body?.serverPercent);
  const roles = Array.isArray(req.body?.poolRoles) ? req.body.poolRoles.filter((r: any) => ROLES.includes(r)) : [];
  const method = req.body?.poolMethod === 'equal' ? 'equal' : 'hours';
  if (!(pct >= 0 && pct <= 100)) return res.status(400).json({ code: 'BAD_PERCENT' });
  await pool.execute(
    `INSERT INTO tip_settings (branch_id, server_percent, pool_roles, pool_method) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE server_percent = VALUES(server_percent), pool_roles = VALUES(pool_roles), pool_method = VALUES(pool_method)`,
    [req.user!.branchId, Math.round(pct * 100) / 100, roles.join(','), method]);
  return res.json({ success: true });
});

// GET /api/settings/rounding — the bill is rounded to this step (0.01 = no rounding)
export const ROUNDING_STEPS = [0.01, 0.05, 0.1, 0.5, 1];
router.get('/rounding', authenticate, async (req: AuthRequest, res: Response) => {
  const [[r]]: any = await pool.execute('SELECT rounding_step AS step FROM branches WHERE id = ?', [req.user!.branchId]);
  return res.json({ step: Number(r?.step ?? 0.01) });
});
// PUT /api/settings/rounding { step }
router.put('/rounding', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const step = Number(req.body?.step);
  if (!ROUNDING_STEPS.includes(step)) return res.status(400).json({ code: 'BAD_STEP' });
  await pool.execute('UPDATE branches SET rounding_step = ? WHERE id = ?', [step, req.user!.branchId]);
  // open orders pick the new rule up the next time they change; re-total them now so the till and the bill agree
  const [open]: any = await pool.execute("SELECT id FROM orders WHERE branch_id = ? AND status IN ('open','sent')", [req.user!.branchId]);
  const { recalcOrderTotals } = await import('./orders');
  for (const o of open) await recalcOrderTotals(o.id);
  return res.json({ success: true });
});

// PUT /api/settings/tare-mode { mode?: 'price' | 'weight', enabled?: boolean }
//   enabled: does the branch work with packages (tares) at all - when off, weighing never asks for a package
//   mode: how the package of a weighed item is deducted: 'price' = the package price from the tares table, 'weight' = the package weight x the item's price per kg
router.put('/tare-mode', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const { mode, enabled } = req.body ?? {};
  if (mode === undefined && enabled === undefined) return res.status(400).json({ code: 'BAD_MODE' });
  if (mode !== undefined) {
    if (mode !== 'price' && mode !== 'weight') return res.status(400).json({ code: 'BAD_MODE' });
    await pool.execute('UPDATE branches SET tare_mode = ? WHERE id = ?', [mode, req.user!.branchId]);
  }
  if (enabled !== undefined) await pool.execute('UPDATE branches SET tares_enabled = ? WHERE id = ?', [enabled ? 1 : 0, req.user!.branchId]);
  return res.json({ success: true });
});

// GET /api/settings/quick-notes — the quick remark phrases of the POS (null = the built-in ones)
router.get('/quick-notes', authenticate, async (req: AuthRequest, res: Response) => {
  const [[b]]: any = await pool.execute('SELECT quick_notes AS q FROM branches WHERE id = ?', [req.user!.branchId]);
  let phrases: string[] | null = null;
  try { if (b?.q) phrases = JSON.parse(b.q); } catch { /* keep the built-in ones */ }
  return res.json({ phrases });
});

// PUT /api/settings/quick-notes { phrases: string[] | null } — null brings back the built-in phrases
router.put('/quick-notes', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const v = req.body?.phrases;
  if (v !== null && !Array.isArray(v)) return res.status(400).json({ code: 'BAD_PHRASES' });
  const list = v === null ? null : [...new Set((v as any[]).map((x) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)).filter(Boolean))].slice(0, 30);
  await pool.execute('UPDATE branches SET quick_notes = ? WHERE id = ?', [list ? JSON.stringify(list) : null, req.user!.branchId]);
  return res.json({ success: true, phrases: list });
});

// GET /api/settings/tip-values — the tip buttons of the Pay window (any signed-in user)
router.get('/tip-values', authenticate, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute('SELECT id, type, value FROM tip_values WHERE branch_id = ? AND is_active = 1 ORDER BY sort_order, value', [req.user!.branchId]);
  return res.json(rows.length ? rows.map((r: any) => ({ id: r.id, type: r.type, value: Number(r.value) })) : [10, 12, 15].map((v) => ({ id: 0, type: 'percent', value: v })));
});

// PUT /api/settings/tip-values { values: [{ type, value }] } — replaces the list
router.put('/tip-values', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const list = (Array.isArray(req.body?.values) ? req.body.values : [])
    .map((v: any) => ({ type: v?.type === 'fixed' ? 'fixed' : 'percent', value: Math.round(Number(v?.value) * 100) / 100 }))
    .filter((v: any) => v.value > 0 && (v.type === 'fixed' || v.value <= 100)).slice(0, 8);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('DELETE FROM tip_values WHERE branch_id = ?', [req.user!.branchId]);
    let i = 0; for (const v of list) await conn.execute('INSERT INTO tip_values (branch_id, type, value, sort_order) VALUES (?,?,?,?)', [req.user!.branchId, v.type, v.value, i++]);
    await conn.commit();
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
  return res.json({ success: true });
});

export default router;
