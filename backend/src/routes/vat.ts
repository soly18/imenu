import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { vatRateAt } from '../services/vat';

const router = Router();
const MGR = requireRole('admin', 'manager');

// GET /api/vat — the VAT rate history (newest first) and the rate in force today
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute("SELECT id, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effectiveFrom, percent FROM vat_rates WHERE branch_id = ? ORDER BY effective_from DESC", [req.user!.branchId]);
  return res.json({ current: await vatRateAt(req.user!.branchId), rates: rows.map((r: any) => ({ id: r.id, effectiveFrom: r.effectiveFrom, percent: Number(r.percent) })) });
});

// POST /api/vat { effectiveFrom: 'YYYY-MM-DD', percent } — a new rate from a date (the same date replaces the old row)
router.post('/', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const day = String(req.body?.effectiveFrom ?? ''), pct = Number(req.body?.percent);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || !Number.isFinite(pct) || pct < 0 || pct > 100) return res.status(400).json({ code: 'BAD_VAT' });
  await pool.execute('INSERT INTO vat_rates (branch_id, effective_from, percent) VALUES (?,?,?) ON DUPLICATE KEY UPDATE percent = VALUES(percent)', [req.user!.branchId, day, Math.round(pct * 100) / 100]);
  return res.status(201).json({ success: true });
});

router.delete('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [[n]]: any = await pool.execute('SELECT COUNT(*) AS c FROM vat_rates WHERE branch_id = ?', [req.user!.branchId]);
  if (Number(n.c) <= 1) return res.status(409).json({ code: 'LAST_RATE' });     // there must always be a rate
  await pool.execute('DELETE FROM vat_rates WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

export default router;
