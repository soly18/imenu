import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import { pool } from '../db/connection';
import { authenticate, requireRole, AuthRequest, invalidateAuthCache } from '../middleware/auth';
import { localDate } from '../services/shabbatTimes';

const router = Router();
const ROLES = ['admin', 'manager', 'cashier', 'waiter', 'kitchen'];

/** a missing / empty value is null; an out-of-range one is NaN (rejected) */
const optNum = (v: any, lo: number, hi: number): number | null => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : NaN;
};

/** the PIN is the sign-in: two employees must never share one */
async function pinTaken(branchId: number, pin: string, exceptId = 0): Promise<boolean> {
  const [rows]: any = await pool.execute('SELECT id, pin FROM employees WHERE branch_id = ? AND id <> ? AND pin LIKE \'$2%\'', [branchId, exceptId]);
  for (const e of rows) if (await bcrypt.compare(pin, e.pin)) return true;
  return false;
}

/** records a new hourly rate from a date on, and keeps employees.hourly_rate = the rate in force today */
async function setRate(employeeId: number, rate: number, from: string, by: number) {
  await pool.execute('INSERT INTO employee_rates (employee_id, effective_from, hourly_rate, created_by) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE hourly_rate = VALUES(hourly_rate), created_by = VALUES(created_by)', [employeeId, from, rate, by]);
  await pool.execute('UPDATE employees SET hourly_rate = (SELECT hourly_rate FROM employee_rates WHERE employee_id = ? AND effective_from <= ? ORDER BY effective_from DESC LIMIT 1) WHERE id = ?', [employeeId, localDate(new Date()), employeeId]);
}
const isDate = (v: any) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

// GET /api/employees
router.get('/', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const [rows] = await pool.execute(
    `SELECT e.id, e.code, e.first_name AS firstName, e.last_name AS lastName, e.role, e.language, e.phone, e.email, e.is_active AS isActive,
            e.hire_date AS hireDate, e.hourly_rate AS hourlyRate, e.id_number AS idNumber, e.daily_norm_hours AS dailyNormHours, e.group_id AS groupId,
            (SELECT device_user_id FROM employee_biometrics b WHERE b.employee_id = e.id AND b.device_id IS NULL LIMIT 1) AS fingerprintId,
            EXISTS (SELECT 1 FROM shifts s WHERE s.employee_id = e.id AND s.clock_out IS NULL) AS inShift
       FROM employees e WHERE e.branch_id = ? ORDER BY e.is_active DESC, e.last_name, e.first_name`,
    [req.user!.branchId]
  );
  return res.json(rows);
});

// ── groups (roles) ──
router.get('/groups/list', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const [rows] = await pool.execute(
    `SELECT g.id, g.name, g.role, g.hourly_rate AS hourlyRate, g.is_active AS isActive, (SELECT COUNT(*) FROM employees e WHERE e.group_id = g.id AND e.is_active = 1) AS members
       FROM employee_groups g WHERE g.branch_id = ? ORDER BY g.is_active DESC, g.sort_order, g.name`, [req.user!.branchId]);
  return res.json(rows);
});
router.post('/groups', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const b = req.body || {}; const name = String(b.name ?? '').trim().slice(0, 80); const rate = optNum(b.hourlyRate, 0, 1000);
  if (!name || !ROLES.includes(b.role) || b.role === 'admin' && req.user!.role !== 'admin' || Number.isNaN(rate)) return res.status(400).json({ code: 'BAD_GROUP' });
  try {
    const [r]: any = await pool.execute('INSERT INTO employee_groups (branch_id, name, role, hourly_rate, is_active) VALUES (?,?,?,?,?)', [req.user!.branchId, name, b.role, rate, b.isActive === false ? 0 : 1]);
    return res.json({ id: r.insertId });
  } catch (e: any) { if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ code: 'GROUP_EXISTS' }); throw e; }
});
router.put('/groups/:id', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const b = req.body || {}; const name = String(b.name ?? '').trim().slice(0, 80); const rate = optNum(b.hourlyRate, 0, 1000);
  if (!name || !ROLES.includes(b.role) || b.role === 'admin' && req.user!.role !== 'admin' || Number.isNaN(rate)) return res.status(400).json({ code: 'BAD_GROUP' });
  try {
    await pool.execute('UPDATE employee_groups SET name=?, role=?, hourly_rate=?, is_active=? WHERE id=? AND branch_id=?', [name, b.role, rate, b.isActive === false ? 0 : 1, req.params.id, req.user!.branchId]);
    return res.json({ success: true });
  } catch (e: any) { if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ code: 'GROUP_EXISTS' }); throw e; }
});

// GET /api/employees/:id/rates — the hourly-rate history
router.get('/:id/rates', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const [rows] = await pool.execute(
    `SELECT er.effective_from AS effectiveFrom, er.hourly_rate AS hourlyRate FROM employee_rates er JOIN employees e ON e.id = er.employee_id
      WHERE er.employee_id = ? AND e.branch_id = ? ORDER BY er.effective_from DESC`, [req.params.id, req.user!.branchId]);
  return res.json(rows);
});

async function saveFingerprint(employeeId: number, fp: any): Promise<boolean> {
  if (fp === undefined) return true;
  const v = String(fp ?? '').trim().slice(0, 40);
  await pool.execute('DELETE FROM employee_biometrics WHERE employee_id = ? AND device_id IS NULL', [employeeId]);
  if (!v) return true;
  const [dup]: any = await pool.execute('SELECT 1 FROM employee_biometrics WHERE device_id IS NULL AND device_user_id = ? AND employee_id <> ?', [v, employeeId]);
  if (dup.length) return false;
  await pool.execute('INSERT INTO employee_biometrics (employee_id, device_id, device_user_id) VALUES (?, NULL, ?)', [employeeId, v]);
  return true;
}

// POST /api/employees
router.post('/', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const b = req.body ?? {};
  const code = String(b.code ?? '').trim(), firstName = String(b.firstName ?? '').trim(), lastName = String(b.lastName ?? '').trim(), pin = String(b.pin ?? '');
  if (!code || !firstName || !ROLES.includes(b.role)) return res.status(400).json({ code: 'BAD_EMPLOYEE' });
  if (!/^\d{4,6}$/.test(pin)) return res.status(400).json({ code: 'BAD_PIN' });
  if (b.role === 'admin' && req.user!.role !== 'admin') return res.status(403).json({ code: 'ADMIN_ONLY' });
  const rate = optNum(b.hourlyRate, 0, 2000), norm = optNum(b.dailyNormHours, 1, 24);
  if (Number.isNaN(rate) || Number.isNaN(norm)) return res.status(400).json({ code: 'BAD_NUMBER' });
  if (await pinTaken(req.user!.branchId, pin)) return res.status(409).json({ code: 'PIN_TAKEN' });
  const [dupCode]: any = await pool.execute('SELECT 1 FROM employees WHERE code = ?', [code]);
  if (dupCode.length) return res.status(409).json({ code: 'CODE_TAKEN' });
  const hire = isDate(b.hireDate) ? b.hireDate : null;
  const [result]: any = await pool.execute(
    `INSERT INTO employees (branch_id, code, first_name, last_name, role, pin, language, phone, email, hire_date, id_number, daily_norm_hours, group_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.user!.branchId, code, firstName, lastName, b.role, await bcrypt.hash(pin, 10), b.language || 'he', b.phone || null, b.email || null, hire, String(b.idNumber ?? '').trim().slice(0, 15) || null, norm ?? null, Number(b.groupId) > 0 ? Number(b.groupId) : null]
  );
  if (rate) await setRate(result.insertId, rate, hire ?? localDate(new Date()), req.user!.employeeId);
  if (!(await saveFingerprint(result.insertId, b.fingerprintId))) return res.status(409).json({ code: 'FINGERPRINT_TAKEN', id: result.insertId });
  return res.status(201).json({ id: result.insertId });
});

// PUT /api/employees/:id   { …, hourlyRate?, rateFrom? (YYYY-MM-DD, default today), pin? (blank = unchanged) }
router.put('/:id', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const b = req.body ?? {};
  const id = Number(req.params.id);
  const [[cur]]: any = await pool.execute('SELECT id, role, hourly_rate AS rate FROM employees WHERE id = ? AND branch_id = ?', [id, req.user!.branchId]);
  if (!cur) return res.status(404).json({ code: 'NOT_FOUND' });
  if ((b.role === 'admin' || cur.role === 'admin') && req.user!.role !== 'admin') return res.status(403).json({ code: 'ADMIN_ONLY' });
  if (!String(b.firstName ?? '').trim() || !ROLES.includes(b.role)) return res.status(400).json({ code: 'BAD_EMPLOYEE' });
  const rate = optNum(b.hourlyRate, 0, 2000), norm = optNum(b.dailyNormHours, 1, 24);
  if (Number.isNaN(rate) || Number.isNaN(norm)) return res.status(400).json({ code: 'BAD_NUMBER' });
  if (b.isActive === false && id === req.user!.employeeId) return res.status(400).json({ code: 'SELF_DEACTIVATE' });
  const params: any[] = [String(b.firstName).trim(), String(b.lastName ?? '').trim(), b.role, b.language || 'he', b.phone || null, b.email || null, b.isActive === false ? 0 : 1,
    isDate(b.hireDate) ? b.hireDate : null, String(b.idNumber ?? '').trim().slice(0, 15) || null, norm ?? null, Number(b.groupId) > 0 ? Number(b.groupId) : null];
  let pinUpdate = '';
  if (b.pin) {
    if (!/^\d{4,6}$/.test(String(b.pin))) return res.status(400).json({ code: 'BAD_PIN' });
    if (await pinTaken(req.user!.branchId, String(b.pin), id)) return res.status(409).json({ code: 'PIN_TAKEN' });
    pinUpdate = ', pin=?'; params.push(await bcrypt.hash(String(b.pin), 10));
  }
  params.push(id, req.user!.branchId);
  await pool.execute(`UPDATE employees SET first_name=?, last_name=?, role=?, language=?, phone=?, email=?, is_active=?, hire_date=?, id_number=?, daily_norm_hours=?, group_id=?${pinUpdate} WHERE id=? AND branch_id=?`, params);
  if (rate != null && rate > 0 && Number(cur.rate ?? -1) !== rate) await setRate(id, rate, isDate(b.rateFrom) ? b.rateFrom : localDate(new Date()), req.user!.employeeId);
  invalidateAuthCache();
  if (!(await saveFingerprint(id, b.fingerprintId))) return res.status(409).json({ code: 'FINGERPRINT_TAKEN' });
  return res.json({ success: true });
});

// GET /api/employees/:id/clock-history
router.get('/:id/clock-history', authenticate, requireRole('admin', 'manager'), async (req: AuthRequest, res: Response) => {
  const [rows] = await pool.execute(
    `SELECT event_type AS eventType, event_time AS eventTime FROM employee_clock_events
     WHERE employee_id = ? ORDER BY event_time DESC LIMIT 100`,
    [req.params.id]
  );
  return res.json(rows);
});

export default router;
