import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest, deviceUidOf, deviceStatus, requiresApproval } from '../middleware/auth';
import { punch, stateOf, closeForgotten } from '../services/attendance';
import { loadSettings, monthReport } from '../services/payroll';
import { CITIES, shabbatsOfYear, localToUtc, TZ } from '../services/shabbatTimes';

const router = Router();
const mgr = [authenticate, requireRole('admin', 'manager')] as const;
const branchOf = (req: any): number => { const n = Number(req.body?.branchId); return Number.isInteger(n) && n > 0 ? n : 1; };   // the business whose time clock this is (login screen → business number)

// ── the punch screen (no sign-in: the PIN is the key) ───────────────────────────
const fails = new Map<string, { n: number; until: number }>();
const throttled = (k: string) => { const f = fails.get(k); return !!f && f.until > Date.now(); };
const failed = (k: string) => { const f = fails.get(k) ?? { n: 0, until: 0 }; f.n += 1; if (f.n >= 6) { f.until = Date.now() + 60_000; f.n = 0; } fails.set(k, f); };

async function byPin(pin: string, BRANCH: number): Promise<number | null> {
  const [rows]: any = await pool.execute('SELECT id, pin FROM employees WHERE branch_id = ? AND is_active = 1 AND pin LIKE \'$2%\'', [BRANCH]);
  for (const e of rows) if (await bcrypt.compare(pin, e.pin)) return e.id;
  return null;
}
/** a branch that approves devices lets only an allowed device punch by PIN (otherwise anybody with a PIN could punch from anywhere) */
async function deviceOk(req: Request): Promise<boolean> {
  const BRANCH = branchOf(req);
  if (!(await requiresApproval(BRANCH))) return true;
  const uid = deviceUidOf(req);
  return !!uid && (await deviceStatus(BRANCH, uid)) === 'allowed';
}

// POST /api/attendance/identify { pin } -> who it is and whether he is in a shift (the screen then offers Enter or Exit)
router.post('/identify', async (req: Request, res: Response) => {
  const k = String(req.ip);
  if (throttled(k)) return res.status(429).json({ code: 'TOO_MANY' });
  if (!(await deviceOk(req))) return res.status(403).json({ code: 'DEVICE_PENDING' });
  const pin = String(req.body?.pin ?? '');
  const BRANCH = branchOf(req);
  const id = pin ? await byPin(pin, BRANCH) : null;
  if (!id) { failed(k); return res.status(401).json({ code: 'BAD_PIN' }); }
  return res.json(await stateOf(BRANCH, id));
});

// POST /api/attendance/punch { pin, action }
router.post('/punch', async (req: Request, res: Response) => {
  const k = String(req.ip);
  if (throttled(k)) return res.status(429).json({ code: 'TOO_MANY' });
  if (!(await deviceOk(req))) return res.status(403).json({ code: 'DEVICE_PENDING' });
  const pin = String(req.body?.pin ?? '');
  const BRANCH = branchOf(req);
  const id = pin ? await byPin(pin, BRANCH) : null;
  if (!id) { failed(k); return res.status(401).json({ code: 'BAD_PIN' }); }
  const action = req.body?.action === 'in' || req.body?.action === 'out' ? req.body.action : undefined;
  const r = await punch(BRANCH, id, 'pin', deviceUidOf(req) ?? null, action);
  return r.ok ? res.json(r) : res.status(409).json(r);
});

// ── a signed-in employee ────────────────────────────────────────────────────────
router.get('/me', authenticate, async (req: AuthRequest, res: Response) => res.json(await stateOf(req.user!.branchId, req.user!.employeeId)));
router.post('/me/punch', authenticate, async (req: AuthRequest, res: Response) => {
  const action = req.body?.action === 'in' || req.body?.action === 'out' ? req.body.action : undefined;
  const r = await punch(req.user!.branchId, req.user!.employeeId, 'app', req.deviceUid ?? null, action);
  return r.ok ? res.json(r) : res.status(409).json(r);
});

// ── a fingerprint terminal ──────────────────────────────────────────────────────
// POST /api/attendance/device-punch  (header x-device-key)  { deviceUserId, time?, direction? }
router.post('/device-punch', async (req: Request, res: Response) => {
  const key = String(req.headers['x-device-key'] ?? '');
  const [[dev]]: any = key ? await pool.execute('SELECT id, branch_id AS b FROM biometric_devices WHERE device_key = ? AND is_active = 1', [key]) : [[]];
  if (!dev) return res.status(401).json({ code: 'BAD_DEVICE' });
  await pool.execute('UPDATE biometric_devices SET last_seen_at = UTC_TIMESTAMP() WHERE id = ?', [dev.id]);
  const uid = String(req.body?.deviceUserId ?? '').trim();
  if (!uid) return res.status(400).json({ code: 'NO_USER' });
  const [m]: any = await pool.execute(
    `SELECT eb.employee_id AS id FROM employee_biometrics eb JOIN employees e ON e.id = eb.employee_id
      WHERE eb.device_user_id = ? AND (eb.device_id = ? OR eb.device_id IS NULL) AND e.branch_id = ? AND e.is_active = 1
      ORDER BY eb.device_id IS NULL LIMIT 1`, [uid, dev.id, dev.b]);
  if (!m.length) return res.status(404).json({ code: 'UNKNOWN_USER' });
  const dir = req.body?.direction === 'in' || req.body?.direction === 'out' ? req.body.direction : undefined;
  const r = await punch(dev.b, m[0].id, 'fingerprint', null, dir);
  return r.ok ? res.json(r) : res.status(409).json(r);
});

// ── managers: who is in, shifts, corrections ────────────────────────────────────
router.get('/now', ...mgr, async (req: AuthRequest, res: Response) => {
  await closeForgotten(req.user!.branchId);
  const [rows]: any = await pool.execute(
    `SELECT e.id AS employeeId, CONCAT(e.first_name, ' ', e.last_name) AS name, s.clock_in AS since FROM shifts s JOIN employees e ON e.id = s.employee_id
      WHERE s.branch_id = ? AND s.clock_out IS NULL ORDER BY s.clock_in`, [req.user!.branchId]);
  return res.json(rows);
});

// GET /api/attendance/shifts?from=YYYY-MM-DD&to=YYYY-MM-DD&employeeId=
router.get('/shifts', ...mgr, async (req: AuthRequest, res: Response) => {
  await closeForgotten(req.user!.branchId);
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const from = re.test(String(req.query.from)) ? String(req.query.from) : new Date().toISOString().slice(0, 8) + '01';
  const to = re.test(String(req.query.to)) ? String(req.query.to) : new Date().toISOString().slice(0, 10);
  const [fy, fm, fd] = from.split('-').map(Number), [ty, tm, td] = to.split('-').map(Number);
  const p: any[] = [req.user!.branchId, localToUtc(fy, fm, fd), localToUtc(ty, tm, td + 1)];
  let extra = ''; if (req.query.employeeId) { extra = ' AND s.employee_id = ?'; p.push(Number(req.query.employeeId)); }
  const [rows]: any = await pool.execute(
    `SELECT s.id, s.employee_id AS employeeId, CONCAT(e.first_name, ' ', e.last_name) AS name, s.clock_in AS clockIn, s.clock_out AS clockOut,
            s.in_source AS inSource, s.out_source AS outSource, s.auto_closed AS autoClosed, s.notes, s.edited_at AS editedAt
       FROM shifts s JOIN employees e ON e.id = s.employee_id WHERE s.branch_id = ? AND s.clock_in >= ? AND s.clock_in < ?${extra} ORDER BY s.clock_in DESC LIMIT 1000`, p);
  return res.json(rows);
});

const parseT = (v: any): Date | null => { if (v == null || v === '') return null; const d = new Date(v); return isNaN(d.getTime()) ? null : d; };

// POST /api/attendance/shifts { employeeId, clockIn, clockOut?, notes? }
router.post('/shifts', ...mgr, async (req: AuthRequest, res: Response) => {
  const cin = parseT(req.body?.clockIn), cout = parseT(req.body?.clockOut), eid = Number(req.body?.employeeId);
  if (!cin || !eid || (req.body?.clockOut && !cout) || (cout && cout <= cin) || (cout && cout.getTime() - cin.getTime() > 24 * 3600_000)) return res.status(400).json({ code: 'BAD_TIMES' });
  const [[e]]: any = await pool.execute('SELECT id FROM employees WHERE id = ? AND branch_id = ?', [eid, req.user!.branchId]);
  if (!e) return res.status(404).json({ code: 'NO_EMPLOYEE' });
  if (await overlaps(eid, cin, cout, 0)) return res.status(409).json({ code: 'OVERLAP' });
  const [r]: any = await pool.execute('INSERT INTO shifts (branch_id, employee_id, clock_in, clock_out, in_source, out_source, edited_by, edited_at, notes) VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP(),?)',
    [req.user!.branchId, eid, cin, cout, 'manual', cout ? 'manual' : null, req.user!.employeeId, String(req.body?.notes ?? '').slice(0, 255) || null]);
  return res.status(201).json({ id: r.insertId });
});

// PUT /api/attendance/shifts/:id { clockIn, clockOut, notes } — also confirms an automatically closed shift
router.put('/shifts/:id', ...mgr, async (req: AuthRequest, res: Response) => {
  const cin = parseT(req.body?.clockIn), cout = parseT(req.body?.clockOut);
  if (!cin || (req.body?.clockOut && !cout) || (cout && cout <= cin) || (cout && cout.getTime() - cin.getTime() > 24 * 3600_000)) return res.status(400).json({ code: 'BAD_TIMES' });
  const [[s]]: any = await pool.execute('SELECT id, employee_id AS eid FROM shifts WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  if (!s) return res.status(404).json({ code: 'NOT_FOUND' });
  if (await overlaps(s.eid, cin, cout, s.id)) return res.status(409).json({ code: 'OVERLAP' });
  await pool.execute('UPDATE shifts SET clock_in = ?, clock_out = ?, out_source = IF(? IS NULL, NULL, COALESCE(out_source, \'manual\')), auto_closed = 0, edited_by = ?, edited_at = UTC_TIMESTAMP(), notes = ? WHERE id = ?',
    [cin, cout, cout, req.user!.employeeId, String(req.body?.notes ?? '').slice(0, 255) || null, s.id]);
  return res.json({ success: true });
});

router.delete('/shifts/:id', ...mgr, async (req: AuthRequest, res: Response) => {
  await pool.execute('DELETE FROM shifts WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

async function overlaps(eid: number, cin: Date, cout: Date | null, exceptId: number): Promise<boolean> {
  const end = cout ?? new Date('2999-01-01');
  const [r]: any = await pool.execute(
    `SELECT 1 FROM shifts WHERE employee_id = ? AND id <> ? AND clock_in < ? AND COALESCE(clock_out, '2999-01-01') > ? LIMIT 1`, [eid, exceptId, end, cin]);
  return r.length > 0;
}

// ── the month report ────────────────────────────────────────────────────────────
router.get('/report', ...mgr, async (req: AuthRequest, res: Response) => {
  const y = Number(req.query.year), m = Number(req.query.month);
  if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12)) return res.status(400).json({ code: 'BAD_MONTH' });
  await closeForgotten(req.user!.branchId);
  return res.json(await monthReport(req.user!.branchId, y, m));
});

// ── pay rules ──────────────────────────────────────────────────────────────────
router.get('/settings', ...mgr, async (req: AuthRequest, res: Response) => res.json({ ...(await loadSettings(req.user!.branchId)), cities: Object.entries(CITIES).map(([key, c]) => ({ key, candle: c.candle })) }));

router.put('/settings', ...mgr, async (req: AuthRequest, res: Response) => {
  const b = req.body ?? {};
  const num = (v: any, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  const v = {
    daily_norm_hours: num(b.dailyNorm, 1, 24), weekly_norm_hours: num(b.weeklyNorm, 1, 168), ot1_hours: num(b.ot1Hours, 0, 12),
    pct_ot1: num(b.pctOt1, 100, 500), pct_ot2: num(b.pctOt2, 100, 500), pct_rest: num(b.pctRest, 100, 500), pct_rest_ot1: num(b.pctRestOt1, 100, 500), pct_rest_ot2: num(b.pctRestOt2, 100, 500),
    max_shift_hours: num(b.maxShiftHours, 0, 24), candle_minutes: num(b.candleMinutes, 0, 120), havdalah_minutes: num(b.havdalahMinutes, 0, 120),
  };
  if (Object.values(v).some((x) => x === null) || !CITIES[String(b.city)]) return res.status(400).json({ code: 'BAD_SETTINGS' });
  await loadSettings(req.user!.branchId);
  await pool.execute(
    `UPDATE payroll_settings SET daily_norm_hours=?, weekly_norm_hours=?, ot1_hours=?, pct_ot1=?, pct_ot2=?, pct_rest=?, pct_rest_ot1=?, pct_rest_ot2=?, max_shift_hours=?, candle_minutes=?, havdalah_minutes=?, shabbat_city=? WHERE branch_id=?`,
    [...Object.values(v), String(b.city), req.user!.branchId]);
  return res.json({ success: true });
});

// ── Shabbat / holiday periods ───────────────────────────────────────────────────
router.get('/rest-periods', ...mgr, async (req: AuthRequest, res: Response) => {
  const y = Number(req.query.year) || new Date().getFullYear();
  const [rows]: any = await pool.execute('SELECT id, kind, label, starts_at AS startsAt, ends_at AS endsAt FROM rest_periods WHERE branch_id = ? AND ends_at >= ? AND starts_at < ? ORDER BY starts_at',
    [req.user!.branchId, localToUtc(y, 1, 1), localToUtc(y + 1, 1, 1)]);
  return res.json(rows);
});

// POST /api/attendance/rest-periods/generate { year, overwrite? } — Shabbat of every week of the year from the sunset of the chosen city
router.post('/rest-periods/generate', ...mgr, async (req: AuthRequest, res: Response) => {
  const y = Number(req.body?.year);
  if (!(y >= 2000 && y <= 2100)) return res.status(400).json({ code: 'BAD_YEAR' });
  const st = await loadSettings(req.user!.branchId);
  let added = 0, kept = 0;
  for (const r of shabbatsOfYear(y, st.city, st.candleMinutes, st.havdalahMinutes)) {
    // a week the manager already has (any period starting within the same Friday-Saturday) stays as it is, unless he asked to overwrite
    const [ex]: any = await pool.execute("SELECT id FROM rest_periods WHERE branch_id = ? AND kind = 'shabbat' AND starts_at BETWEEN ? AND ?", [req.user!.branchId, new Date(r.startsAt.getTime() - 20 * 3600_000), new Date(r.startsAt.getTime() + 20 * 3600_000)]);
    if (ex.length && !req.body?.overwrite) { kept++; continue; }
    if (ex.length) await pool.execute('DELETE FROM rest_periods WHERE id = ?', [ex[0].id]);
    await pool.execute("INSERT INTO rest_periods (branch_id, kind, label, starts_at, ends_at) VALUES (?, 'shabbat', NULL, ?, ?)", [req.user!.branchId, r.startsAt, r.endsAt]);
    added++;
  }
  return res.json({ added, kept });
});

router.post('/rest-periods', ...mgr, async (req: AuthRequest, res: Response) => {
  const s = parseT(req.body?.startsAt), e = parseT(req.body?.endsAt);
  if (!s || !e || e <= s || e.getTime() - s.getTime() > 5 * 86400_000) return res.status(400).json({ code: 'BAD_TIMES' });
  const kind = req.body?.kind === 'holiday' ? 'holiday' : 'shabbat';
  try { const [r]: any = await pool.execute('INSERT INTO rest_periods (branch_id, kind, label, starts_at, ends_at) VALUES (?,?,?,?,?)', [req.user!.branchId, kind, String(req.body?.label ?? '').slice(0, 80) || null, s, e]); return res.status(201).json({ id: r.insertId }); }
  catch (err: any) { if (err?.code === 'ER_DUP_ENTRY') return res.status(409).json({ code: 'DUPLICATE' }); throw err; }
});
router.put('/rest-periods/:id', ...mgr, async (req: AuthRequest, res: Response) => {
  const s = parseT(req.body?.startsAt), e = parseT(req.body?.endsAt);
  if (!s || !e || e <= s || e.getTime() - s.getTime() > 5 * 86400_000) return res.status(400).json({ code: 'BAD_TIMES' });
  try { await pool.execute('UPDATE rest_periods SET starts_at = ?, ends_at = ?, label = ?, kind = ? WHERE id = ? AND branch_id = ?', [s, e, String(req.body?.label ?? '').slice(0, 80) || null, req.body?.kind === 'holiday' ? 'holiday' : 'shabbat', req.params.id, req.user!.branchId]); return res.json({ success: true }); }
  catch (err: any) { if (err?.code === 'ER_DUP_ENTRY') return res.status(409).json({ code: 'DUPLICATE' }); throw err; }
});
router.delete('/rest-periods/:id', ...mgr, async (req: AuthRequest, res: Response) => {
  await pool.execute('DELETE FROM rest_periods WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

// ── fingerprint terminals ───────────────────────────────────────────────────────
router.get('/devices', ...mgr, async (req: AuthRequest, res: Response) => {
  const [rows]: any = await pool.execute('SELECT id, name, driver, host, port, device_key AS deviceKey, is_active AS isActive, last_seen_at AS lastSeenAt FROM biometric_devices WHERE branch_id = ? ORDER BY id', [req.user!.branchId]);
  return res.json(rows);
});
router.post('/devices', ...mgr, async (req: AuthRequest, res: Response) => {
  const name = String(req.body?.name ?? '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ code: 'NO_NAME' });
  const key = crypto.randomBytes(24).toString('hex');
  const [r]: any = await pool.execute('INSERT INTO biometric_devices (branch_id, name, driver, host, port, device_key) VALUES (?,?,?,?,?,?)',
    [req.user!.branchId, name, String(req.body?.driver || 'generic').slice(0, 30), String(req.body?.host ?? '').slice(0, 120) || null, Number(req.body?.port) || null, key]);
  return res.status(201).json({ id: r.insertId, deviceKey: key });
});
router.put('/devices/:id', ...mgr, async (req: AuthRequest, res: Response) => {
  await pool.execute('UPDATE biometric_devices SET name = ?, host = ?, port = ?, is_active = ? WHERE id = ? AND branch_id = ?',
    [String(req.body?.name ?? '').trim().slice(0, 80) || 'Device', String(req.body?.host ?? '').slice(0, 120) || null, Number(req.body?.port) || null, req.body?.isActive === false ? 0 : 1, req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});
router.delete('/devices/:id', ...mgr, async (req: AuthRequest, res: Response) => {
  await pool.execute('DELETE FROM employee_biometrics WHERE device_id = ?', [req.params.id]);
  await pool.execute('DELETE FROM biometric_devices WHERE id = ? AND branch_id = ?', [req.params.id, req.user!.branchId]);
  return res.json({ success: true });
});

export default router;
void TZ;
