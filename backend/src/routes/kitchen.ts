import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { printTickets } from '../services/bonPrinter';

const router = Router();
router.use(authenticate, requireRole('admin', 'manager', 'kitchen'));

const parse = (v: any) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };

// GET /api/kitchen/printers — the stations (one tab each) with how many open tickets they have
router.get('/printers', async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute(
    `SELECT p.id, p.name, p.kind, (SELECT COUNT(*) FROM kitchen_tickets kt WHERE kt.printer_id = p.id AND kt.done_at IS NULL) AS open
       FROM printers p WHERE p.branch_id = ? AND p.is_active = 1 ORDER BY p.sort_order, p.id`, [req.user!.branchId]);
  return res.json(rows.map((r: any) => ({ ...r, open: Number(r.open) })));
});

// GET /api/kitchen/tickets — open tickets (oldest first) + the ones finished in the last 30 minutes
router.get('/tickets', async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute(
    `SELECT kt.id, kt.printer_id AS printerId, kt.order_id AS orderId, kt.kind, kt.quantity, kt.old_quantity AS oldQuantity, kt.old_choices AS oldChoices, kt.new_choices AS newChoices,
            kt.created_at AS createdAt, kt.done_at AS doneAt, kt.print_status AS printStatus, kt.print_error AS printError,
            COALESCE(CAST(o.seq AS CHAR), o.order_number) AS orderNumber, t.label AS tableLabel, o.order_type AS orderType,
            oi.name_primary AS namePrimary, oi.name_secondary AS nameSecondary, mi.name_ar AS nameAr, mi.name_ru AS nameRu, oi.notes
       FROM kitchen_tickets kt
       JOIN orders o ON o.id = kt.order_id
       LEFT JOIN tables t ON t.id = o.table_id
       JOIN order_items oi ON oi.id = kt.order_item_id
       LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
      WHERE kt.branch_id = ? AND (kt.done_at IS NULL OR kt.done_at >= DATE_SUB(NOW(), INTERVAL 30 MINUTE))
      ORDER BY kt.done_at IS NOT NULL, kt.created_at, kt.id`,
    [req.user!.branchId]);
  return res.json(rows.map((r: any) => ({ ...r, oldChoices: parse(r.oldChoices), newChoices: parse(r.newChoices) })));
});

// POST /api/kitchen/tickets/:id/done
router.post('/tickets/:id/done', async (req: AuthRequest, res: Response) => {
  await pool.execute('UPDATE kitchen_tickets SET done_at = NOW(), done_by = ? WHERE id = ? AND branch_id = ? AND done_at IS NULL', [req.user!.employeeId, req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

// POST /api/kitchen/tickets/:id/reprint — print the bon again (network printers)
router.post('/tickets/:id/reprint', async (req: AuthRequest, res: Response) => {
  const [r]: any = await pool.execute('SELECT id FROM kitchen_tickets WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  if (!r.length) return res.status(404).json({ code: 'NOT_FOUND' });
  await printTickets([r[0].id]);
  const [[t]]: any = await pool.execute('SELECT print_status AS s, print_error AS e FROM kitchen_tickets WHERE id = ?', [r[0].id]);
  return res.json({ status: t?.s ?? null, error: t?.e ?? null });
});

// POST /api/kitchen/tickets/:id/undo — put a finished ticket back
router.post('/tickets/:id/undo', async (req: AuthRequest, res: Response) => {
  await pool.execute('UPDATE kitchen_tickets SET done_at = NULL, done_by = NULL WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

export default router;
