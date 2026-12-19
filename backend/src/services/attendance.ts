import { pool } from '../db/connection';
import { loadSettings } from './payroll';

export interface ShiftState { employeeId: number; name: string; inShift: boolean; since: string | null; shiftId: number | null }

/** Closes the open shifts that have run longer than the branch's maximum: they are cut at that length and flagged for the manager. */
export async function closeForgotten(branchId: number, employeeId?: number): Promise<number> {
  const st = await loadSettings(branchId);
  if (!(st.maxShiftHours > 0)) return 0;
  const [r]: any = await pool.execute(
    `UPDATE shifts SET clock_out = DATE_ADD(clock_in, INTERVAL ? MINUTE), out_source = 'auto', auto_closed = 1
      WHERE branch_id = ? AND clock_out IS NULL AND clock_in < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? MINUTE)${employeeId ? ' AND employee_id = ?' : ''}`,
    employeeId ? [Math.round(st.maxShiftHours * 60), branchId, Math.round(st.maxShiftHours * 60), employeeId] : [Math.round(st.maxShiftHours * 60), branchId, Math.round(st.maxShiftHours * 60)]);
  return r.affectedRows || 0;
}

export async function stateOf(branchId: number, employeeId: number): Promise<ShiftState | null> {
  await closeForgotten(branchId, employeeId);
  const [[e]]: any = await pool.execute('SELECT id, first_name AS fn, last_name AS ln FROM employees WHERE id = ? AND branch_id = ? AND is_active = 1', [employeeId, branchId]);
  if (!e) return null;
  const [o]: any = await pool.execute('SELECT id, clock_in AS cin FROM shifts WHERE employee_id = ? AND clock_out IS NULL ORDER BY clock_in DESC LIMIT 1', [employeeId]);
  return { employeeId, name: `${e.fn} ${e.ln}`, inShift: o.length > 0, since: o.length ? new Date(o[0].cin).toISOString() : null, shiftId: o.length ? o[0].id : null };
}

/** Enter or exit. `action` 'in' | 'out' must match the state (a stale screen gets a 409 with the real state); omitted = toggle. */
export async function punch(branchId: number, employeeId: number, source: string, deviceUid: string | null, action?: 'in' | 'out'): Promise<{ ok: true; action: 'in' | 'out'; time: string; state: ShiftState } | { ok: false; code: string; state: ShiftState | null }> {
  const before = await stateOf(branchId, employeeId);
  if (!before) return { ok: false, code: 'NO_EMPLOYEE', state: null };
  const want = action ?? (before.inShift ? 'out' : 'in');
  if ((want === 'in') === before.inShift) return { ok: false, code: before.inShift ? 'ALREADY_IN' : 'NOT_IN', state: before };
  const now = new Date();
  if (want === 'in') await pool.execute('INSERT INTO shifts (branch_id, employee_id, clock_in, in_source, device_uid) VALUES (?, ?, ?, ?, ?)', [branchId, employeeId, now, source, deviceUid]);
  else await pool.execute('UPDATE shifts SET clock_out = ?, out_source = ? WHERE id = ? AND clock_out IS NULL', [now, source, before.shiftId]);
  // the old event log stays in step (older reports read it)
  await pool.execute('INSERT INTO employee_clock_events (employee_id, event_type, event_time) VALUES (?, ?, ?)', [employeeId, want === 'in' ? 'clock_in' : 'clock_out', now]);
  return { ok: true, action: want, time: now.toISOString(), state: (await stateOf(branchId, employeeId))! };
}
