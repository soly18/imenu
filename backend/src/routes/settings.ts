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

export default router;
