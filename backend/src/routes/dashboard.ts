import { Router, Response } from 'express';
import { punch } from '../services/attendance';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';

const router = Router();

// GET /api/dashboard/kpis
router.get('/kpis', authenticate, requireRole('admin', 'manager', 'cashier'), async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;

  const [[tables]]: any = await pool.execute(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN o.status IN ('open','sent') THEN 1 ELSE 0 END) AS occupied
     FROM tables t
     LEFT JOIN orders o ON o.table_id = t.id AND o.status IN ('open','sent')
     JOIN floor_plans fp ON fp.id = t.floor_plan_id
     WHERE fp.branch_id = ? AND t.is_active = 1 AND t.kind <> 'decor'`,
    [branchId]
  );

  // Sales of the current period = paid orders no Z report has claimed yet (like the X report)
  const [[revenue]]: any = await pool.execute(
    `SELECT COALESCE(SUM(total), 0) AS today,
            COALESCE(AVG(total), 0) AS avg_check
     FROM orders WHERE branch_id = ? AND status = 'paid' AND z_report_id IS NULL`,
    [branchId]
  );

  const [[activeOrders]]: any = await pool.execute(
    `SELECT COUNT(*) AS cnt FROM orders WHERE branch_id = ? AND status IN ('open','sent')`,
    [branchId]
  );

  const [[clocked]]: any = await pool.execute('SELECT COUNT(DISTINCT employee_id) AS cnt FROM shifts WHERE branch_id = ? AND clock_out IS NULL', [branchId]);

  return res.json({
    openTables: Number(tables.occupied) || 0,
    totalTables: Number(tables.total) || 0,
    activeOrders: Number(activeOrders.cnt),
    revenueToday: Number(revenue.today),
    avgCheckSize: Number(revenue.avg_check),
    clockedInEmployees: Number(clocked.cnt),
  });
});

// GET /api/dashboard/floor
router.get('/floor', authenticate, async (req: AuthRequest, res: Response) => {
  const [tables]: any = await pool.execute(
    `SELECT t.id, t.label, t.shape, t.pos_x AS x, t.pos_y AS y, t.width, t.height, t.capacity,
            CASE WHEN o.id IS NOT NULL THEN 'occupied' ELSE 'free' END AS status,
            o.id AS currentOrderId, o.guest_count AS guestCount, o.opened_at AS openedAt
     FROM tables t
     JOIN floor_plans fp ON fp.id = t.floor_plan_id
     LEFT JOIN orders o ON o.table_id = t.id AND o.status IN ('open','sent')
     WHERE fp.branch_id = ? AND t.is_active = 1 AND fp.is_active = 1 AND t.kind <> 'decor'
     ORDER BY t.label`,
    [req.user!.branchId]
  );
  return res.json(tables);
});

// POST /api/dashboard/clock { eventType: 'clock_in' | 'clock_out' } — kept for older clients; the shift logic lives in services/attendance
router.post('/clock', authenticate, async (req: AuthRequest, res: Response) => {
  const r = await punch(req.user!.branchId, req.user!.employeeId, 'app', req.deviceUid ?? null, req.body?.eventType === 'clock_out' ? 'out' : 'in');
  return r.ok ? res.json({ success: true, eventType: req.body?.eventType, time: r.time }) : res.status(409).json(r);
});

export default router;
