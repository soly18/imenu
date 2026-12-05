import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { getTipSettings } from '../services/tipSplit';

const router = Router();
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
