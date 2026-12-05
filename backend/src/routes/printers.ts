import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';

const router = Router();
const MGR = requireRole('admin', 'manager');
const map = (r: any) => ({ id: r.id, name: r.name, kind: r.kind, address: r.address ?? null, isDefault: !!r.is_default, isActive: !!r.is_active, sortOrder: r.sort_order });

// GET /api/printers — stations for the editors (managers also see switched-off ones with ?all=1)
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  const all = req.query.all === '1' && ['admin', 'manager'].includes(req.user!.role);
  const [rows]: any = await pool.execute(`SELECT * FROM printers WHERE branch_id = ? ${all ? '' : 'AND is_active = 1'} ORDER BY sort_order, id`, [req.user!.branchId]);
  return res.json(rows.map(map));
});

function parse(b: any) {
  const name = String(b?.name ?? '').trim().slice(0, 100);
  const kind = b?.kind === 'network' ? 'network' : 'kds';
  const address = kind === 'network' ? String(b?.address ?? '').trim().slice(0, 100) || null : null;
  if (!name) return null;
  return { name, kind, address, def: b?.isDefault ? 1 : 0, active: b?.isActive === false ? 0 : 1, sort: Number(b?.sortOrder) || 0 };
}

router.post('/', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const d = parse(req.body); if (!d) return res.status(400).json({ code: 'NAME_REQUIRED' });
  const [r]: any = await pool.execute('INSERT INTO printers (branch_id, name, kind, address, is_default, is_active, sort_order) VALUES (?,?,?,?,?,?,?)', [req.user!.branchId, d.name, d.kind, d.address, d.def, d.active, d.sort]);
  return res.status(201).json({ id: r.insertId });
});

router.put('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const d = parse(req.body); if (!d) return res.status(400).json({ code: 'NAME_REQUIRED' });
  await pool.execute('UPDATE printers SET name=?, kind=?, address=?, is_default=?, is_active=?, sort_order=? WHERE id=? AND branch_id=?', [d.name, d.kind, d.address, d.def, d.active, d.sort, req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

// a station is only switched off: its old tickets stay readable
router.delete('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  await pool.execute('UPDATE printers SET is_active = 0 WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

export default router;
