import type { Pool, PoolConnection } from 'mysql2/promise';
import type { TipSettings, TipSplit, TipSplitRow, UserRole } from '@imenu25/shared';

type Db = Pool | PoolConnection;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const ROLES: UserRole[] = ['admin', 'manager', 'cashier', 'waiter', 'kitchen'];

export async function getTipSettings(db: Db, branchId: number): Promise<TipSettings> {
  const [rows]: any = await db.execute('SELECT server_percent, pool_roles, pool_method FROM tip_settings WHERE branch_id = ?', [branchId]);
  if (!rows.length) return { serverPercent: 100, poolRoles: [], poolMethod: 'hours' };
  return { serverPercent: Number(rows[0].server_percent), poolRoles: String(rows[0].pool_roles || '').split(',').filter((r: string) => ROLES.includes(r as UserRole)) as UserRole[], poolMethod: rows[0].pool_method };
}

/** Hours each employee was clocked in between from and to (an open clock-in counts until `to`). */
async function hoursWorked(db: Db, branchId: number, from: Date, to: Date): Promise<Map<number, number>> {
  const [ev]: any = await db.execute(
    `SELECT ce.employee_id AS id, ce.event_type AS type, ce.event_time AS at
     FROM employee_clock_events ce JOIN employees e ON e.id = ce.employee_id
     WHERE e.branch_id = ? AND ce.event_time <= ? AND ce.event_time >= DATE_SUB(?, INTERVAL 1 DAY)
     ORDER BY ce.employee_id, ce.event_time, ce.id`, [branchId, to, from]);
  const hours = new Map<number, number>();
  const open = new Map<number, number>();
  const add = (id: number, a: number, b: number) => {
    const s = Math.max(a, from.getTime()), e = Math.min(b, to.getTime());
    if (e > s) hours.set(id, (hours.get(id) || 0) + (e - s) / 3_600_000);
  };
  for (const r of ev) {
    const t = new Date(r.at).getTime();
    if (r.type === 'clock_in') { if (!open.has(r.id)) open.set(r.id, t); }
    else if (open.has(r.id)) { add(r.id, open.get(r.id)!, t); open.delete(r.id); }
  }
  for (const [id, t] of open) add(id, t, to.getTime());
  return hours;
}

/**
 * Splits the tips of the paid, not yet closed orders: the employee of the order keeps `serverPercent`,
 * the rest goes into a pool shared by the pool roles who worked in the period (by hours, or equally).
 * If nobody from the pool roles worked, the pool goes back to the order employees in proportion to their own tips.
 */
export async function computeTipSplit(db: Db, branchId: number, from: Date, to: Date): Promise<TipSplit> {
  const settings = await getTipSettings(db, branchId);
  const [orders]: any = await db.execute(
    `SELECT employee_id AS id, SUM(tip_total) AS tips FROM orders
     WHERE branch_id = ? AND status = 'paid' AND z_report_id IS NULL AND tip_total > 0 GROUP BY employee_id`, [branchId]);
  const total = round2(orders.reduce((a: number, r: any) => a + Number(r.tips), 0));
  const server = new Map<number, number>(), pool = new Map<number, number>();
  let poolTotal = 0;
  for (const r of orders) {
    const tips = Number(r.tips);
    const own = settings.poolRoles.length ? round2(tips * settings.serverPercent / 100) : tips;
    server.set(r.id, round2((server.get(r.id) || 0) + own));
    poolTotal += tips - own;
  }
  poolTotal = round2(poolTotal);

  const hours = await hoursWorked(db, branchId, from, to);
  let recipients: { id: number; w: number }[] = [];
  if (poolTotal > 0 && settings.poolRoles.length) {
    const [emps]: any = await db.query(`SELECT id FROM employees WHERE branch_id = ? AND is_active = 1 AND role IN (?)`, [branchId, settings.poolRoles]);
    recipients = emps.map((e: any) => ({ id: e.id, w: hours.get(e.id) || 0 })).filter((e: any) => e.w > 0)
      .map((e: any) => ({ id: e.id, w: settings.poolMethod === 'equal' ? 1 : e.w }));
  }
  if (poolTotal > 0) {
    if (recipients.length) {
      const sumW = recipients.reduce((a, r) => a + r.w, 0); let left = poolTotal;
      recipients.forEach((r, i) => { const part = i === recipients.length - 1 ? left : round2(poolTotal * r.w / sumW); left = round2(left - part); pool.set(r.id, round2((pool.get(r.id) || 0) + part)); });
    } else {   // nobody to share with: back to the order employees
      const sumS = [...server.values()].reduce((a, b) => a + b, 0); let left = poolTotal; const ids = [...server.keys()];
      ids.forEach((id, i) => { const part = i === ids.length - 1 ? left : round2(poolTotal * (server.get(id)! / sumS)); left = round2(left - part); pool.set(id, part); });
    }
  }
  const ids = [...new Set([...server.keys(), ...pool.keys()])];
  const rows: TipSplitRow[] = [];
  if (ids.length) {
    const [names]: any = await db.query(`SELECT id, CONCAT(first_name, ' ', last_name) AS name, role FROM employees WHERE id IN (?)`, [ids]);
    for (const n of names) {
      const st = server.get(n.id) || 0, pt = pool.get(n.id) || 0;
      rows.push({ employeeId: n.id, name: n.name, role: n.role, hours: round2(hours.get(n.id) || 0), serverTips: st, poolTips: pt, total: round2(st + pt) });
    }
  }
  rows.sort((a, b) => b.total - a.total);
  return { settings, totalTips: total, poolTotal, rows };
}
