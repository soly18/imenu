import { Router, Response } from 'express';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest } from '../middleware/auth';
import { getLight, setTableLight, stopSession, runningSessions } from '../services/tableSessions';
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
    `SELECT t.id, t.label, t.kind, t.hourly_rate AS rate, t.step_min AS stepMin, t.min_min AS minMin, t.pricelist_id AS pl FROM tables t JOIN floor_plans f ON f.id = t.floor_plan_id
     WHERE t.id = ? AND f.branch_id = ? AND t.is_active = 1`, [id, branchId]);
  return t || null;
}

// POST /api/snooker/start { tableId, orderId } — the clock starts, the light goes on
router.post('/start', authenticate, async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;
  const t = await tableOf(branchId, req.body?.tableId);
  if (!t || t.kind !== 'snooker') return res.status(404).json({ code: 'NOT_A_SNOOKER_TABLE' });
  const [o]: any = await pool.execute("SELECT id, pricelist_id AS pl FROM orders WHERE id = ? AND table_id = ? AND branch_id = ? AND status IN ('open','sent')", [req.body?.orderId, t.id, branchId]);
  if (!o.length) return res.status(409).json({ code: 'NO_ORDER' });
  if (!(Number(t.rate) > 0) && !t.pl && !o[0].pl) return res.status(400).json({ code: 'NO_RATE' });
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

// POST /api/snooker/pricelist { tableId, pricelistId | null } — another price list for this table's current order (also while the game runs: the whole game is then priced by it)
router.post('/pricelist', authenticate, async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;
  const t = await tableOf(branchId, req.body?.tableId);
  if (!t || t.kind !== 'snooker') return res.status(404).json({ code: 'NOT_A_SNOOKER_TABLE' });
  let pl: number | null = null;
  if (req.body?.pricelistId) { const [r]: any = await pool.execute('SELECT id FROM snooker_pricelists WHERE id = ? AND branch_id = ?', [Number(req.body.pricelistId), branchId]); if (!r.length) return res.status(404).json({ code: 'NOT_FOUND' }); pl = r[0].id; }
  const [o]: any = await pool.execute("SELECT id FROM orders WHERE table_id = ? AND branch_id = ? AND status IN ('open','sent') ORDER BY opened_at DESC LIMIT 1", [t.id, branchId]);
  if (!o.length) return res.status(409).json({ code: 'NO_ORDER' });
  await pool.execute('UPDATE orders SET pricelist_id = ? WHERE id = ?', [pl, o[0].id]);
  return res.json({ success: true });
});

// POST /api/snooker/pause { tableId } — suspend the game: the clock and the price stop, the light goes off (when it follows the game)
router.post('/pause', authenticate, async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;
  const t = await tableOf(branchId, req.body?.tableId);
  if (!t) return res.status(404).json({ code: 'NOT_FOUND' });
  const [[s]]: any = await pool.execute('SELECT id FROM table_sessions WHERE table_id = ? AND ended_at IS NULL LIMIT 1', [t.id]);
  if (!s) return res.status(409).json({ code: 'NOT_RUNNING' });
  const [open]: any = await pool.execute('SELECT id FROM table_session_pauses WHERE session_id = ? AND ended_at IS NULL', [s.id]);
  if (open.length) return res.status(409).json({ code: 'ALREADY_PAUSED' });
  await pool.execute('INSERT INTO table_session_pauses (session_id, started_at) VALUES (?, NOW())', [s.id]);
  const cfg = await getLight(branchId);
  return res.json({ light: cfg.autoLight ? await setTableLight(branchId, t.id, false) : { ok: true, skipped: true } });
});

// POST /api/snooker/resume { tableId } — the clock runs again, the light goes on
router.post('/resume', authenticate, async (req: AuthRequest, res: Response) => {
  const branchId = req.user!.branchId;
  const t = await tableOf(branchId, req.body?.tableId);
  if (!t) return res.status(404).json({ code: 'NOT_FOUND' });
  const [[s]]: any = await pool.execute('SELECT id FROM table_sessions WHERE table_id = ? AND ended_at IS NULL LIMIT 1', [t.id]);
  if (!s) return res.status(409).json({ code: 'NOT_RUNNING' });
  await pool.execute('UPDATE table_session_pauses SET ended_at = NOW() WHERE session_id = ? AND ended_at IS NULL', [s.id]);
  const cfg = await getLight(branchId);
  return res.json({ light: cfg.autoLight ? await setTableLight(branchId, t.id, true) : { ok: true, skipped: true } });
});

// GET /api/snooker/running — every running table with the time and price so far
router.get('/running', authenticate, async (req: AuthRequest, res: Response) => res.json(await runningSessions(req.user!.branchId)));

// ── Price lists ────────────────────────────────────────────────────────────
const hm = (v: any) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? '')); if (!m) return null; const n = Number(m[1]) * 60 + Number(m[2]); return Number(m[1]) <= 24 && Number(m[2]) < 60 && n <= 1440 ? n : null; };
const fmt = (n: number) => `${String(Math.floor(n / 60) % 24).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
function cleanRows(raw: any): { days: string; from: number; to: number; rate: number }[] | null {
  if (!Array.isArray(raw) || raw.length > 100) return null;
  const out = [];
  for (const r of raw) {
    const days = [...new Set(String(r?.days ?? '').split('').filter((c) => /[0-6]/.test(c)))].sort().join('');
    const from = hm(r?.from), to = hm(r?.to), rate = Math.round(Number(r?.rate) * 100) / 100;
    if (!days || from == null || to == null || from === to && !(from === 0) || !(rate >= 0 && rate < 100000)) return null;
    out.push({ days, from, to: to === 0 && from > 0 ? 1440 : to, rate });       // "until 00:00" means until the end of the day
  }
  return out;
}
async function loadList(branchId: number, id: number) {
  const [[l]]: any = await pool.execute('SELECT id, name, min_price AS minPrice, grace_min AS graceMin FROM snooker_pricelists WHERE id = ? AND branch_id = ?', [id, branchId]);
  if (!l) return null;
  const [tbs]: any = await pool.execute('SELECT id FROM tables WHERE pricelist_id = ? AND is_active = 1', [id]);
  const [rows]: any = await pool.execute('SELECT days, from_min AS f, to_min AS t, hourly_rate AS rate FROM snooker_price_rows WHERE pricelist_id = ? ORDER BY id', [id]);
  return { id: l.id, name: l.name, minPrice: Number(l.minPrice), graceMin: Number(l.graceMin), tableIds: tbs.map((t: any) => t.id), rows: rows.map((r: any) => ({ days: r.days, from: fmt(Number(r.f)), to: Number(r.t) >= 1440 ? '24:00' : fmt(Number(r.t)), rate: Number(r.rate) })) };
}
async function saveRows(id: number, rows: { days: string; from: number; to: number; rate: number }[]) {
  await pool.execute('DELETE FROM snooker_price_rows WHERE pricelist_id = ?', [id]);
  for (const r of rows) await pool.execute('INSERT INTO snooker_price_rows (pricelist_id, days, from_min, to_min, hourly_rate) VALUES (?,?,?,?,?)', [id, r.days, r.from, r.to, r.rate]);
}

router.get('/pricelists', authenticate, async (req: AuthRequest, res: Response) => {
  const [ls]: any = await pool.execute('SELECT id FROM snooker_pricelists WHERE branch_id = ? ORDER BY name', [req.user!.branchId]);
  const out = []; for (const l of ls) out.push(await loadList(req.user!.branchId, l.id));
  return res.json(out);
});

// POST /api/snooker/pricelists { name, copyFrom? } — a new list, optionally a copy of another one
router.post('/pricelists', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const name = String(req.body?.name ?? '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ code: 'BAD_INPUT' });
  let rows: any[] = [];
  if (req.body?.copyFrom) { const src = await loadList(req.user!.branchId, Number(req.body.copyFrom)); if (!src) return res.status(404).json({ code: 'NOT_FOUND' }); rows = cleanRows(src.rows) || []; }
  const [r]: any = await pool.execute('INSERT INTO snooker_pricelists (branch_id, name) VALUES (?,?)', [req.user!.branchId, name]);
  await saveRows(r.insertId, rows);
  return res.status(201).json(await loadList(req.user!.branchId, r.insertId));
});

// PUT /api/snooker/pricelists/:id { name, rows: [{ days: "0123456", from: "18:00", to: "24:00", rate }] }
router.put('/pricelists/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  const name = String(req.body?.name ?? '').trim().slice(0, 80), rows = cleanRows(req.body?.rows);
  if (!name || !rows) return res.status(400).json({ code: 'BAD_INPUT' });
  if (!(await loadList(req.user!.branchId, Number(req.params.id)))) return res.status(404).json({ code: 'NOT_FOUND' });
  const minPrice = Math.max(0, Math.min(99999, Math.round(Number(req.body?.minPrice) * 100) / 100 || 0)), graceMin = Math.max(0, Math.min(600, Math.floor(Number(req.body?.graceMin)) || 0));
  await pool.execute('UPDATE snooker_pricelists SET name = ?, min_price = ?, grace_min = ? WHERE id = ?', [name, minPrice, graceMin, req.params.id]);
  if (Array.isArray(req.body?.tableIds)) {          // the tables that use this list (a table has one list; picking it here takes it from the previous one)
    const ids = req.body.tableIds.map(Number).filter((n: number) => n > 0);
    await pool.execute('UPDATE tables t JOIN floor_plans f ON f.id = t.floor_plan_id SET t.pricelist_id = NULL WHERE t.pricelist_id = ? AND f.branch_id = ?', [req.params.id, req.user!.branchId]);
    if (ids.length) await pool.query("UPDATE tables t JOIN floor_plans f ON f.id = t.floor_plan_id SET t.pricelist_id = ? WHERE t.id IN (?) AND t.kind = 'snooker' AND f.branch_id = ?", [req.params.id, ids, req.user!.branchId]);
  }
  await saveRows(Number(req.params.id), rows);
  return res.json(await loadList(req.user!.branchId, Number(req.params.id)));
});

// DELETE /api/snooker/pricelists/:id — tables that used it go back to their flat rate
router.delete('/pricelists/:id', authenticate, MGR, async (req: AuthRequest, res: Response) => {
  if (!(await loadList(req.user!.branchId, Number(req.params.id)))) return res.status(404).json({ code: 'NOT_FOUND' });
  const [use]: any = await pool.execute('SELECT t.id FROM tables t JOIN table_sessions s ON s.table_id = t.id AND s.ended_at IS NULL WHERE t.pricelist_id = ?', [req.params.id]);
  if (use.length) return res.status(409).json({ code: 'IN_USE' });
  await pool.execute('UPDATE tables SET pricelist_id = NULL WHERE pricelist_id = ?', [req.params.id]);
  await pool.execute('DELETE FROM snooker_price_rows WHERE pricelist_id = ?', [req.params.id]);
  await pool.execute('DELETE FROM snooker_pricelists WHERE id = ?', [req.params.id]);
  return res.json({ success: true });
});

export default router;
