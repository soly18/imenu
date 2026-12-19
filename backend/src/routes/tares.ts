import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';

const router = Router();
const MGR = requireRole('admin', 'manager');
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

const row = (r: any) => ({ id: r.id, name: r.name, tareKg: Number(r.tare_kg), price: Number(r.price), isActive: !!r.is_active, sortOrder: r.sort_order });

/** Reads and checks the body of a tare: a name, the package weight in kg (up to 3 decimals) and the package price. */
function body(b: any): { name: string; tareKg: number; price: number; isActive: boolean } | null {
  const name = String(b?.name ?? '').trim().slice(0, 60);
  const tareKg = r3(Number(b?.tareKg ?? 0)), price = r2(Number(b?.price ?? 0));
  if (!name || !(tareKg >= 0 && tareKg < 100) || !(price >= 0 && price < 100000)) return null;
  if (tareKg === 0 && price === 0) return null;
  return { name, tareKg, price, isActive: b?.isActive !== false };
}

// GET /api/tares[?all=1] — the packages that can be chosen when weighing, how the deduction is worked out, and whether the branch works with packages at all.
// The POS gets no packages while the branch does not work with them (any signed-in user); ?all=1 (Back Office) always gets the whole table.
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  const all = req.query.all === '1';
  const [[b]]: any = await pool.execute('SELECT tare_mode AS mode, tares_enabled AS enabled FROM branches WHERE id = ?', [req.user!.branchId]);
  const enabled = !!b?.enabled;
  const [rows]: any = all || enabled ? await pool.execute(`SELECT * FROM tares WHERE branch_id = ? ${all ? '' : 'AND is_active = 1'} ORDER BY sort_order, tare_kg, name`, [req.user!.branchId]) : [[]];
  return res.json({ enabled, mode: b?.mode === 'price' ? 'price' : 'weight', tares: rows.map(row) });
});

// POST /api/tares { name, tareKg, price }
router.post('/', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const d = body(req.body); if (!d) return res.status(400).json({ code: 'BAD_TARE' });
  const [dup]: any = await pool.execute('SELECT id FROM tares WHERE branch_id = ? AND name = ?', [req.user!.branchId, d.name]);
  if (dup.length) return res.status(409).json({ code: 'DUPLICATE_NAME' });
  const [r]: any = await pool.execute('INSERT INTO tares (branch_id, name, tare_kg, price, is_active) VALUES (?,?,?,?,?)', [req.user!.branchId, d.name, d.tareKg, d.price, d.isActive ? 1 : 0]);
  return res.status(201).json({ id: r.insertId });
});

// PUT /api/tares/:id
router.put('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const d = body(req.body); if (!d) return res.status(400).json({ code: 'BAD_TARE' });
  const [dup]: any = await pool.execute('SELECT id FROM tares WHERE branch_id = ? AND name = ? AND id <> ?', [req.user!.branchId, d.name, req.params.id]);
  if (dup.length) return res.status(409).json({ code: 'DUPLICATE_NAME' });
  const [r]: any = await pool.execute('UPDATE tares SET name = ?, tare_kg = ?, price = ?, is_active = ? WHERE id = ? AND branch_id = ?', [d.name, d.tareKg, d.price, d.isActive ? 1 : 0, req.params.id, req.user!.branchId]);
  if (!r.affectedRows) return res.status(404).json({ code: 'NOT_FOUND' });
  return res.json({ success: true });
});

// DELETE /api/tares/:id — old order lines keep their own text and amount, so a tare can always be deleted
router.delete('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  await pool.execute('DELETE FROM tares WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

export default router;
