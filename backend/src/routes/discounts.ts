import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';

const router = Router();
const MGR = requireRole('admin', 'manager');

const map = (r: any) => ({ id: r.id, namePrimary: r.name_primary, nameSecondary: r.name_secondary ?? null, type: r.type, value: Number(r.value), requiresManager: !!r.requires_manager, isActive: !!r.is_active });

// GET /api/discounts — ready-made discounts for the POS (managers also see inactive ones with ?all=1)
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  const all = req.query.all === '1' && ['admin', 'manager'].includes(req.user!.role);
  const [rows]: any = await pool.execute(`SELECT * FROM discount_presets WHERE branch_id = ? ${all ? '' : 'AND is_active = 1'} ORDER BY type, value`, [req.user!.branchId]);
  return res.json(rows.map(map));
});

function parse(b: any) {
  const type = b?.type, value = Number(b?.value), name = String(b?.namePrimary ?? '').trim().slice(0, 100);
  if (!name || !['percent', 'fixed'].includes(type) || !(value > 0) || (type === 'percent' && value > 100)) return null;
  return { name, second: b?.nameSecondary ? String(b.nameSecondary).trim().slice(0, 100) : null, type, value: Math.round(value * 100) / 100, mgr: b?.requiresManager ? 1 : 0, active: b?.isActive === false ? 0 : 1 };
}

router.post('/', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const d = parse(req.body); if (!d) return res.status(400).json({ code: 'BAD_DISCOUNT' });
  const [r]: any = await pool.execute('INSERT INTO discount_presets (branch_id, name_primary, name_secondary, type, value, requires_manager, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [req.user!.branchId, d.name, d.second, d.type, d.value, d.mgr, d.active]);
  return res.status(201).json({ id: r.insertId });
});

router.put('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const d = parse(req.body); if (!d) return res.status(400).json({ code: 'BAD_DISCOUNT' });
  await pool.execute('UPDATE discount_presets SET name_primary = ?, name_secondary = ?, type = ?, value = ?, requires_manager = ?, is_active = ? WHERE id = ? AND branch_id = ?',
    [d.name, d.second, d.type, d.value, d.mgr, d.active, req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

// presets are only switched off (old orders keep their own copy of the discount)
router.delete('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  await pool.execute('UPDATE discount_presets SET is_active = 0 WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

export default router;
