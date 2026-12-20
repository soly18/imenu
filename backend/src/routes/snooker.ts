import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { getLight, setTableLight, stopSession, billableMinutes, sessionAmount } from '../services/tableSessions';
import { ownCommand, lightCommand } from '../services/openwebnet';

const router = Router();
const MGR = requireRole('admin', 'manager');

// GET /api/snooker/light — the gateway settings (the password is never sent back, only whether one is set)
router.get('/light', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const c = await getLight(req.user!.branchId);
  return res.json({ ...c, password: '', hasPassword: !!c.password });
});

// PUT /api/snooker/light { enabled, host, port, password?, who, autoLight }
router.put('/light', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const b = req.body || {};
  const host = String(b.host ?? '').trim().slice(0, 150), port = Math.round(Number(b.port) || 20000), who = String(b.who ?? '1').trim().slice(0, 4) || '1';
  if (!(port > 0 && port < 65536) || !/^\d+$/.test(who)) return res.status(400).json({ code: 'BAD_INPUT' });
  const old = await getLight(req.user!.branchId);
  const pw = b.password ? String(b.password).trim() : old.password;
  if (pw && !/^\d{1,12}$/.test(pw)) return res.status(400).json({ code: 'BAD_PASSWORD' });     // the gateway password is a number
  await pool.execute(
    `INSERT INTO light_settings (branch_id, enabled, host, port, password, who, auto_light) VALUES (?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), host = VALUES(host), port = VALUES(port), password = VALUES(password), who = VALUES(who), auto_light = VALUES(auto_light)`,
    [req.user!.branchId, b.enabled ? 1 : 0, host || null, port, pw || null, who, b.autoLight === false ? 0 : 1]);
  return res.json({ success: true });
});

// POST /api/snooker/light/test { where, on } — tries the saved gateway settings with any light address
router.post('/light/test', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const c = await getLight(req.user!.branchId);
  const where = String(req.body?.where ?? '').trim();
  if (!c.host || !/^[\d#]+$/.test(where)) return res.status(400).json({ code: 'BAD_INPUT' });
  try {
    const ok = await ownCommand({ host: c.host, port: c.port, password: c.password }, lightCommand(c.who, req.body?.on === false ? 0 : 1, where));
    return res.json({ ok, error: ok ? null : 'The gateway refused the command' });
  } catch (e: any) { return res.json({ ok: false, error: e?.message || 'Gateway error' }); }
});

async function tableOf(branchId: number, id: any) {
  const [[t]]: any = await pool.execute(
    `SELECT t.id, t.label, t.kind, t.hourly_rate AS rate, t.step_min AS stepMin, t.min_min AS minMin FROM tables t JOIN floor_plans f ON f.id = t.floor_plan_id
     WHERE t.id = ? AND f.branch_id = ? AND t.is_active = 1`, [id, branchId]);
  return t || null;
}

// POST /api/snooker/start { tableId, orderId } — the clock starts, the light goes on
router.post('/start', authenticate, async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;
  const t = await tableOf(branchId, req.body?.tableId);
  if (!t || t.kind !== 'snooker') return res.status(404).json({ code: 'NOT_A_SNOOKER_TABLE' });
  if (!(Number(t.rate) > 0)) return res.status(400).json({ code: 'NO_RATE' });
  const [o]: any = await pool.execute("SELECT id FROM orders WHERE id = ? AND table_id = ? AND branch_id = ? AND status IN ('open','sent')", [req.body?.orderId, t.id, branchId]);
  if (!o.length) return res.status(409).json({ code: 'NO_ORDER' });
  const [run]: any = await pool.execute('SELECT id FROM table_sessions WHERE table_id = ? AND ended_at IS NULL', [t.id]);
  if (run.length) return res.status(409).json({ code: 'ALREADY_RUNNING' });
  const [r]: any = await pool.execute(
    'INSERT INTO table_sessions (branch_id, table_id, order_id, started_at, hourly_rate, step_min, min_min, started_by) VALUES (?,?,?,NOW(),?,?,?,?)',
    [branchId, t.id, o[0].id, t.rate, t.stepMin, t.minMin, req.user!.employeeId]);
  const cfg = await getLight(branchId);
  const light = cfg.autoLight ? await setTableLight(branchId, t.id, true) : { ok: true, skipped: true };
  return res.status(201).json({ id: r.insertId, light });
});

// POST /api/snooker/stop { tableId } — the clock stops, the time is added to the bill, the light goes off
router.post('/stop', authenticate, async (req: AuthRequest, res: Response) => {
  const t = await tableOf(req.user!.branchId, req.body?.tableId);
  if (!t) return res.status(404).json({ code: 'NOT_FOUND' });
  const cfg = await getLight(req.user!.branchId);
  const r = await stopSession(req.user!.branchId, t.id, { bill: true, light: cfg.autoLight });
  if (!r) return res.status(409).json({ code: 'NOT_RUNNING' });
  return res.json(r);
});

// POST /api/snooker/light/:tableId { on } — the light by hand
router.post('/light/:tableId', authenticate, async (req: AuthRequest, res: Response) => {
  const t = await tableOf(req.user!.branchId, req.params.tableId);
  if (!t) return res.status(404).json({ code: 'NOT_FOUND' });
  return res.json(await setTableLight(req.user!.branchId, t.id, req.body?.on !== false));
});

// GET /api/snooker/running — every running table with the time and price so far
router.get('/running', authenticate, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute(
    `SELECT s.id, s.table_id AS tableId, s.order_id AS orderId, s.hourly_rate AS rate, s.step_min AS stepMin, s.min_min AS minMin, TIMESTAMPDIFF(SECOND, s.started_at, NOW()) AS secs
     FROM table_sessions s WHERE s.branch_id = ? AND s.ended_at IS NULL`, [req.user!.branchId]);
  return res.json(rows.map((s: any) => { const m = billableMinutes(Number(s.secs), s.stepMin, s.minMin); return { ...s, rate: Number(s.rate), seconds: Number(s.secs), minutes: m, amount: sessionAmount(m, Number(s.rate)) }; }));
});

export default router;
