import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';

const router = Router();
const MGR = requireRole('admin', 'manager');
const map = (r: any) => ({ id: r.id, name: r.name, kind: r.kind, address: r.address ?? null, isDefault: !!r.is_default, isActive: !!r.is_active, sortOrder: r.sort_order });

// ── Print functions (Kitchen, Bar…) and which printers each prints on, per terminal ──
const fnMap = (r: any) => ({ id: r.id, name: r.name, nameSecondary: r.name_secondary ?? null, isDefault: !!r.is_default, isActive: !!r.is_active, sortOrder: r.sort_order });

// GET /api/printers/functions — with their printer settings: [{ terminalId: null | id, printerIds: [...] }]
router.get('/functions', authenticate, async (req: AuthRequest, res: Response) => {
  const all = req.query.all === '1' && ['admin', 'manager'].includes(req.user!.role);
  const [fns]: any = await pool.execute(`SELECT * FROM print_functions WHERE branch_id = ? ${all ? '' : 'AND is_active = 1'} ORDER BY sort_order, id`, [req.user!.branchId]);
  const [maps]: any = await pool.execute(`SELECT fp.function_id AS f, fp.terminal_id AS t, fp.printer_id AS p FROM function_printers fp JOIN print_functions pf ON pf.id = fp.function_id WHERE pf.branch_id = ? ORDER BY fp.sort_order, fp.id`, [req.user!.branchId]);
  return res.json(fns.map((f: any) => {
    const mine = maps.filter((m: any) => m.f === f.id), terms = [...new Set(mine.map((m: any) => m.t ?? null))] as (number | null)[];
    return { ...fnMap(f), mappings: terms.map((t) => ({ terminalId: t, printerIds: mine.filter((m: any) => (m.t ?? null) === t).map((m: any) => m.p) })) };
  }));
});

// GET /api/printers/terminals — the tills (for the per-terminal printer settings)
router.get('/terminals', authenticate, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute('SELECT id, name, ip_address AS ip, is_active AS isActive FROM terminals WHERE branch_id = ? AND is_active = 1 ORDER BY id', [req.user!.branchId]);
  return res.json(rows);
});

async function saveFunction(req: AuthRequest, res: Response, id: number | null) {
  const b = req.body || {}; const name = String(b.name ?? '').trim().slice(0, 100);
  if (!name) return res.status(400).json({ code: 'NAME_REQUIRED' });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const second = b.nameSecondary ? String(b.nameSecondary).trim().slice(0, 100) : null;
    if (id === null) { const [r]: any = await conn.execute('INSERT INTO print_functions (branch_id, name, name_secondary, is_default, is_active, sort_order) VALUES (?,?,?,?,?,?)', [req.user!.branchId, name, second, b.isDefault ? 1 : 0, b.isActive === false ? 0 : 1, Number(b.sortOrder) || 0]); id = r.insertId; }
    else {
      const [r]: any = await conn.execute('UPDATE print_functions SET name=?, name_secondary=?, is_default=?, is_active=?, sort_order=? WHERE id=? AND branch_id=?', [name, second, b.isDefault ? 1 : 0, b.isActive === false ? 0 : 1, Number(b.sortOrder) || 0, id, req.user!.branchId]);
      if (!r.affectedRows) { await conn.rollback(); return res.status(404).json({ code: 'NOT_FOUND' }); }
    }
    if (Array.isArray(b.mappings)) {
      const [prs]: any = await conn.execute('SELECT id FROM printers WHERE branch_id = ?', [req.user!.branchId]); const okP = new Set(prs.map((x: any) => x.id));
      const [trs]: any = await conn.execute('SELECT id FROM terminals WHERE branch_id = ?', [req.user!.branchId]); const okT = new Set(trs.map((x: any) => x.id));
      await conn.execute('DELETE FROM function_printers WHERE function_id = ?', [id]);
      for (const m of b.mappings) {
        const t = m?.terminalId == null ? null : Number(m.terminalId);
        if (t !== null && !okT.has(t)) continue;
        let o = 0; for (const pid of (Array.isArray(m?.printerIds) ? m.printerIds : []).map(Number)) if (okP.has(pid)) await conn.execute('INSERT INTO function_printers (function_id, terminal_id, printer_id, sort_order) VALUES (?,?,?,?)', [id, t, pid, o++]);
      }
    }
    await conn.commit();
    return res.json({ id });
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}
router.post('/functions', authenticate, MGR, (req: AuthRequest, res: Response) => saveFunction(req, res, null));
router.put('/functions/:id', authenticate, MGR, (req: AuthRequest, res: Response) => saveFunction(req, res, Number(req.params.id)));
router.delete('/functions/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  await pool.execute('UPDATE print_functions SET is_active = 0 WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

// GET /api/printers — printers (= KDS tabs / paper printers) for the editors (managers also see switched-off ones with ?all=1)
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
