import { pool } from '../db/connection';
import { ownCommand, lightCommand } from './openwebnet';
import { vatRateAt } from './vat';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Minutes charged for a session: the real time rounded up to whole minutes, at least `minMin`, then up to a multiple of `stepMin`. */
export function billableMinutes(seconds: number, stepMin: number, minMin: number): number {
  const step = Math.max(1, stepMin || 1);
  const m = Math.max(Math.ceil(seconds / 60), minMin || 0, 1);
  return Math.ceil(m / step) * step;
}
export const sessionAmount = (minutes: number, rate: number) => r2(minutes / 60 * rate);

export async function getLight(branchId: number) {
  const [[r]]: any = await pool.execute('SELECT * FROM light_settings WHERE branch_id = ?', [branchId]);
  return r ? { enabled: !!r.enabled, host: r.host || '', port: Number(r.port) || 20000, password: r.password || '', who: r.who || '1', autoLight: !!r.auto_light }
           : { enabled: false, host: '', port: 20000, password: '', who: '1', autoLight: true };
}

/** Switches the light above a table. Never throws: returns { ok, error } so a dead gateway never blocks the game or the bill. */
export async function setTableLight(branchId: number, tableId: number, on: boolean): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  const cfg = await getLight(branchId);
  const [[t]]: any = await pool.execute(
    'SELECT t.light_where AS w FROM tables t JOIN floor_plans f ON f.id = t.floor_plan_id WHERE t.id = ? AND f.branch_id = ?', [tableId, branchId]);
  if (!cfg.enabled || !cfg.host || !t?.w) return { ok: true, skipped: true };
  try {
    const ok = await ownCommand({ host: cfg.host, port: cfg.port, password: cfg.password }, lightCommand(cfg.who, on ? 1 : 0, String(t.w)));
    if (!ok) return { ok: false, error: 'The gateway refused the command' };
    await pool.execute('UPDATE tables SET light_on = ? WHERE id = ?', [on ? 1 : 0, tableId]);
    return { ok: true };
  } catch (e: any) { return { ok: false, error: e?.message || 'Gateway error' }; }
}

/**
 * Ends a running session: works out the time and the price and, when `bill`, puts one line on the table's order.
 * Returns null when the table has no running session.
 */
export async function stopSession(branchId: number, tableId: number, opts: { bill?: boolean; light?: boolean } = {}) {
  const bill = opts.bill !== false;
  const [[s]]: any = await pool.execute(
    `SELECT s.*, t.label, TIMESTAMPDIFF(SECOND, s.started_at, NOW()) AS secs FROM table_sessions s JOIN tables t ON t.id = s.table_id
     WHERE s.table_id = ? AND s.branch_id = ? AND s.ended_at IS NULL ORDER BY s.id DESC LIMIT 1`, [tableId, branchId]);
  if (!s) return null;
  const minutes = billableMinutes(Number(s.secs), s.step_min, s.min_min);
  const amount = bill ? sessionAmount(minutes, Number(s.hourly_rate)) : 0;
  let itemId: number | null = null;
  if (bill && amount > 0) {
    const vat = await vatRateAt(branchId);
    const name = `Snooker ${s.label} · ${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} h`;
    const [r]: any = await pool.execute(
      `INSERT INTO order_items (order_id, menu_item_id, name_primary, quantity, unit_price, total_price, notes, vat_rate, sent_to_kitchen) VALUES (?, NULL, ?, 1, ?, ?, ?, ?, 1)`,
      [s.order_id, name, amount, amount, `${s.hourly_rate}/h`, vat]);
    itemId = r.insertId;
    const { recalcOrderTotals } = await import('../routes/orders');
    await recalcOrderTotals(s.order_id);
  }
  await pool.execute('UPDATE table_sessions SET ended_at = NOW(), minutes = ?, amount = ?, order_item_id = ? WHERE id = ?', [minutes, amount, itemId, s.id]);
  const light = opts.light === false ? { ok: true, skipped: true } : await setTableLight(branchId, tableId, false);
  return { sessionId: s.id, orderId: s.order_id, minutes, amount, light };
}

/** Before an order is paid or cancelled: every running table on it is stopped (and billed when it is being paid). */
export async function stopSessionsForOrder(branchId: number, orderId: number | string, bill: boolean) {
  const [rows]: any = await pool.execute('SELECT DISTINCT table_id FROM table_sessions WHERE order_id = ? AND ended_at IS NULL', [orderId]);
  for (const r of rows) await stopSession(branchId, r.table_id, { bill });
}
