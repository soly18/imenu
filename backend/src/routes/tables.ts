import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';

const router = Router();

// GET /api/tables — floor plans with every table and its current open order (if any)
router.get('/', authenticate, async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;
  const [plans]: any = await pool.execute(
    'SELECT id, name, bg_color AS bgColor, pattern FROM floor_plans WHERE branch_id = ? AND is_active = 1 ORDER BY id', [branchId]);
  const [tables]: any = await pool.execute(
    `SELECT t.id, t.floor_plan_id AS floorPlanId, t.label, t.shape, t.pos_x AS x, t.pos_y AS y,
            t.width, t.height, t.capacity, t.kind, t.hourly_rate AS hourlyRate, t.light_where AS lightWhere, t.light_on AS lightOn,
            t.step_min AS stepMin, t.min_min AS minMin, t.rotation, t.deco, t.color
     FROM tables t JOIN floor_plans f ON f.id = t.floor_plan_id
     WHERE f.branch_id = ? AND t.is_active = 1 ORDER BY t.id`, [branchId]);
  // the newest open/sent order of each table; "orderCount" > 1 means a split / extra order
  const [orders]: any = await pool.execute(
    `SELECT o.id, o.table_id AS tableId, o.status, o.total, o.guest_count AS guestCount,
            o.opened_at AS openedAt, o.employee_id AS employeeId,
            CONCAT(e.first_name, ' ', e.last_name) AS employeeName
     FROM orders o JOIN employees e ON e.id = o.employee_id
     WHERE o.branch_id = ? AND o.table_id IS NOT NULL AND o.status IN ('open','sent')
     ORDER BY o.opened_at DESC`, [branchId]);

  const [sess]: any = await pool.execute(
    `SELECT s.id, s.table_id AS tableId, s.order_id AS orderId, s.hourly_rate AS rate, s.step_min AS stepMin, s.min_min AS minMin, TIMESTAMPDIFF(SECOND, s.started_at, NOW()) AS seconds
     FROM table_sessions s WHERE s.branch_id = ? AND s.ended_at IS NULL`, [branchId]);
  const { billableMinutes, sessionAmount } = await import('../services/tableSessions');
  const running = new Map<number, any>(sess.map((x: any) => { const m = billableMinutes(Number(x.seconds), x.stepMin, x.minMin); return [x.tableId, { id: x.id, orderId: x.orderId, seconds: Number(x.seconds), minutes: m, amount: sessionAmount(m, Number(x.rate)), rate: Number(x.rate) }]; }));

  const byTable = new Map<number, any>();
  for (const o of orders) {
    const cur = byTable.get(o.tableId);
    if (!cur) byTable.set(o.tableId, { ...o, total: Number(o.total), orderCount: 1 });
    else cur.orderCount += 1;
  }
  return res.json(plans.map((p: any) => ({
    id: p.id, name: p.name, bgColor: p.bgColor || null, pattern: p.pattern || 'dots',
    tables: tables.filter((t: any) => t.floorPlanId === p.id)
      .map((t: any) => ({ ...t, hourlyRate: Number(t.hourlyRate), lightOn: !!t.lightOn, order: byTable.get(t.id) ?? null, session: running.get(t.id) ?? null })),
  })));
});

// GET /api/tables/waiters — who can be chosen as the waiter of a new table order
router.get('/waiters', authenticate, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute(
    `SELECT id, first_name AS firstName, last_name AS lastName, role FROM employees
     WHERE branch_id = ? AND is_active = 1 AND role IN ('waiter','cashier','manager','admin') ORDER BY (role = 'waiter') DESC, first_name, last_name`, [req.user!.branchId]);
  return res.json(rows);
});

// ── Floor-plan editor (Back Office) ─────────────────────────────────────────
const MGR = requireRole('admin', 'manager');
const int = (v: any, d: number, lo: number, hi: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

// POST /api/tables/plans { name } · PUT /api/tables/plans/:id { name } · DELETE /api/tables/plans/:id
router.post('/plans', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const name = String(req.body?.name ?? '').trim().slice(0, 100);
  if (!name) return res.status(400).json({ code: 'BAD_NAME' });
  const [r]: any = await pool.execute('INSERT INTO floor_plans (branch_id, name) VALUES (?, ?)', [req.user!.branchId, name]);
  return res.status(201).json({ id: r.insertId });
});
export const PATTERNS = ['none', 'dots', 'grid', 'lines', 'checker', 'wood', 'tiles', 'diagonal'];
router.put('/plans/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const b = req.body || {}, sets: string[] = [], vals: any[] = [];
  if (b.name !== undefined) { const name = String(b.name).trim().slice(0, 100); if (!name) return res.status(400).json({ code: 'BAD_NAME' }); sets.push('name = ?'); vals.push(name); }
  if (b.bgColor !== undefined) { if (b.bgColor && !/^#[0-9a-fA-F]{6}$/.test(b.bgColor)) return res.status(400).json({ code: 'BAD_COLOR' }); sets.push('bg_color = ?'); vals.push(b.bgColor || null); }
  if (b.pattern !== undefined) { if (!PATTERNS.includes(b.pattern)) return res.status(400).json({ code: 'BAD_PATTERN' }); sets.push('pattern = ?'); vals.push(b.pattern); }
  if (!sets.length) return res.status(400).json({ code: 'BAD_INPUT' });
  await pool.execute(`UPDATE floor_plans SET ${sets.join(', ')} WHERE id = ? AND branch_id = ?`, [...vals, req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});
router.delete('/plans/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [busy]: any = await pool.execute(
    `SELECT o.id FROM orders o JOIN tables t ON t.id = o.table_id WHERE t.floor_plan_id = ? AND o.status IN ('open','sent') LIMIT 1`, [req.params.id]);
  if (busy.length) return res.status(409).json({ code: 'TABLE_IN_USE' });
  await pool.execute('UPDATE floor_plans SET is_active = 0 WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  await pool.execute('UPDATE tables SET is_active = 0 WHERE floor_plan_id = ?', [req.params.id]);
  return res.json({ success: true });
});

export const DECOR = ['chair', 'plant', 'tree', 'sofa', 'door', 'window', 'wc', 'stairs', 'tv', 'coffee', 'cashier', 'fridge', 'wall', 'bar', 'rug', 'pillar', 'text', 'fountain', 'piano', 'stage'];
function tableBody(b: any) {
  const label = String(b?.label ?? '').trim().slice(0, 50);
  const kind = b?.kind === 'snooker' ? 'snooker' : b?.kind === 'decor' ? 'decor' : 'regular';
  if (kind === 'decor') {            // an object on the floor (not a table): no price, no seats, no light
    if (!DECOR.includes(b?.deco)) return null;
    if (b.deco === 'text' && !label) return null;
    const color = b?.color && /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : null;
    return { label, kind, deco: b.deco as string, color, shape: 'rect' as const, x: int(b?.x, 0, 0, 5000), y: int(b?.y, 0, 0, 5000), width: int(b?.width, 40, 10, 1600), height: int(b?.height, 40, 10, 1600),
      capacity: 0, rate: 0, where: null, stepMin: 1, minMin: 0, rotation: ((int(b?.rotation, 0, -3600, 3600) % 360) + 360) % 360 };
  }
  if (!label) return null;
  const rate = Math.round(Number(b?.hourlyRate ?? 0) * 100) / 100;
  if (kind === 'snooker' && !(rate > 0 && rate < 100000)) return null;
  const where = b?.lightWhere ? String(b.lightWhere).trim().slice(0, 20) : null;
  if (where && !/^[\d#]+$/.test(where)) return null;
  return {
    label, kind, deco: null as string | null, color: null as string | null, shape: b?.shape === 'circle' && kind !== 'snooker' ? 'circle' : 'rect',
    x: int(b?.x, 0, 0, 5000), y: int(b?.y, 0, 0, 5000), width: int(b?.width, 96, 40, 800), height: int(b?.height, 96, 40, 800),
    capacity: int(b?.capacity, 4, 0, 99), rate: kind === 'snooker' ? rate : 0, where: kind === 'snooker' ? where : null,
    stepMin: [1, 5, 10, 15, 30, 60].includes(Number(b?.stepMin)) ? Number(b.stepMin) : 1, minMin: int(b?.minMin, 0, 0, 600), rotation: ((int(b?.rotation, 0, -3600, 3600) % 360) + 360) % 360,
  };
}

// POST /api/tables { floorPlanId, label, kind, shape, x, y, width, height, capacity, hourlyRate, lightWhere, stepMin, minMin }
router.post('/', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const d = tableBody(req.body);
  if (!d) return res.status(400).json({ code: 'BAD_INPUT' });
  const [p]: any = await pool.execute('SELECT id FROM floor_plans WHERE id = ? AND branch_id = ? AND is_active = 1', [req.body?.floorPlanId, req.user!.branchId]);
  if (!p.length) return res.status(404).json({ code: 'NOT_FOUND' });
  const [r]: any = await pool.execute(
    `INSERT INTO tables (floor_plan_id, label, shape, pos_x, pos_y, width, height, capacity, kind, hourly_rate, light_where, step_min, min_min, rotation, deco, color) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [p[0].id, d.label, d.shape, d.x, d.y, d.width, d.height, d.capacity, d.kind, d.rate, d.where, d.stepMin, d.minMin, d.rotation, d.deco, d.color]);
  return res.status(201).json({ id: r.insertId });
});

// PUT /api/tables/:id — the same body (also used when a table is dragged / resized)
router.put('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const d = tableBody(req.body);
  if (!d) return res.status(400).json({ code: 'BAD_INPUT' });
  const [[cur]]: any = await pool.execute(
    'SELECT t.kind FROM tables t JOIN floor_plans f ON f.id = t.floor_plan_id WHERE t.id = ? AND f.branch_id = ?', [req.params.id, req.user!.branchId]);
  if (!cur) return res.status(404).json({ code: 'NOT_FOUND' });
  if (cur.kind === 'snooker' && d.kind !== 'snooker') {
    const [run]: any = await pool.execute('SELECT id FROM table_sessions WHERE table_id = ? AND ended_at IS NULL', [req.params.id]);
    if (run.length) return res.status(409).json({ code: 'TABLE_IN_USE' });
  }
  await pool.execute(
    `UPDATE tables SET label=?, shape=?, pos_x=?, pos_y=?, width=?, height=?, capacity=?, kind=?, hourly_rate=?, light_where=?, step_min=?, min_min=?, rotation=?, deco=?, color=? WHERE id=?`,
    [d.label, d.shape, d.x, d.y, d.width, d.height, d.capacity, d.kind, d.rate, d.where, d.stepMin, d.minMin, d.rotation, d.deco, d.color, req.params.id]);
  return res.json({ success: true });
});

// DELETE /api/tables/:id — hidden, never deleted (old orders keep pointing at it); refused while it is in use
router.delete('/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const [busy]: any = await pool.execute("SELECT id FROM orders WHERE table_id = ? AND status IN ('open','sent') LIMIT 1", [req.params.id]);
  const [run]: any = await pool.execute('SELECT id FROM table_sessions WHERE table_id = ? AND ended_at IS NULL LIMIT 1', [req.params.id]);
  if (busy.length || run.length) return res.status(409).json({ code: 'TABLE_IN_USE' });
  await pool.execute('UPDATE tables t JOIN floor_plans f ON f.id = t.floor_plan_id SET t.is_active = 0 WHERE t.id = ? AND f.branch_id = ?', [req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

export default router;
