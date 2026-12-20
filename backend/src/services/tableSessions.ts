import { pool } from '../db/connection';
import { ownCommand, lightCommand } from './openwebnet';
import { vatRateAt } from './vat';

const r2 = (n: number) => Math.round(n * 100) / 100;

export type PriceRow = { days: string; from: number; to: number; rate: number };

/** A table's price at a moment: the first row of its price list that covers that weekday and time, else the flat rate. */
export function rateAt(rows: PriceRow[], flat: number, local: Date): number {
  const d = local.getUTCDay(), m = local.getUTCHours() * 60 + local.getUTCMinutes();
  for (const r of rows) {
    if (r.from < r.to) { if (r.days.includes(String(d)) && m >= r.from && m < r.to) return r.rate; }
    else if ((r.days.includes(String(d)) && m >= r.from) || (r.days.includes(String((d + 6) % 7)) && m < r.to)) return r.rate;   // past midnight: belongs to the day it started on
  }
  return flat;
}

export async function priceRows(pricelistId: number | null): Promise<PriceRow[]> {
  if (!pricelistId) return [];
  const [rows]: any = await pool.execute('SELECT days, from_min AS fromMin, to_min AS toMin, hourly_rate AS rate FROM snooker_price_rows WHERE pricelist_id = ? ORDER BY id', [pricelistId]);
  return rows.map((r: any) => ({ days: String(r.days), from: Number(r.fromMin), to: Number(r.toMin), rate: Number(r.rate) }));
}

/**
 * Time and price of a game. The price is by the started minute, each minute at the rate of the hour it is played in;
 * suspended time is not counted. `startedAgo` / pause times are seconds before now, so the database clock is the only clock used.
 */
export function priceSession(a: { startedAgo: number; pauses: { from: number; to: number | null }[]; rows: PriceRow[]; flat: number; minMin: number; tzOffsetMin: number; graceMin?: number; minPrice?: number }) {
  const now = Date.now();
  const start = now - a.startedAgo * 1000;
  const ps = a.pauses.map((p) => ({ f: now - p.from * 1000, t: p.to == null ? now : now - p.to * 1000 })).sort((x, y) => x.f - y.f);
  const act: [number, number][] = []; let cur = start;
  for (const p of ps) { if (p.f > cur) act.push([cur, p.f]); cur = Math.max(cur, p.t); }
  if (now > cur) act.push([cur, now]);
  const activeSec = Math.round(act.reduce((n, [x, y]) => n + (y - x), 0) / 1000);
  let amount = 0, minutes = 0, idx = 0, pos = act.length ? act[0][0] : now, rate = a.flat;
  if (!act.length) rate = rateAt(a.rows, a.flat, new Date(now + a.tzOffsetMin * 60000));
  const use = (ms: number) => { let need = ms; while (need > 0 && idx < act.length) { const take = Math.min(need, act[idx][1] - pos); pos += take; need -= take; if (pos >= act[idx][1]) { idx++; if (idx < act.length) pos = act[idx][0]; } } };
  const grace = Math.max(0, a.graceMin || 0);
  use(grace * 60000);                                   // the first minutes (a long walk to the table) are free
  while (idx < act.length) {
    rate = rateAt(a.rows, a.flat, new Date(pos + a.tzOffsetMin * 60000));
    amount += rate / 60; minutes++;
    use(60000);                                         // one minute of active time, across pauses
  }
  if (minutes === 0 && !grace) { amount = rate / 60; minutes = 1; }
  while (minutes && minutes < (a.minMin || 0)) { amount += rate / 60; minutes++; }
  let pinned = activeSec < grace * 60;
  if (a.minPrice && amount < a.minPrice) { amount = a.minPrice; pinned = true; }          // the price list's minimum for a game
  const paused = a.pauses.some((p) => p.to == null);
  return { activeSec, minutes, amount: r2(amount), rateNow: rate, paused, pinned };
}

/** Live figures for the running games (or one): from the database clock, the table's price list and the pauses. */
export async function runningSessions(branchId: number, tableId?: number) {
  const { tzOffsetMin } = await import('./shabbatTimes');
  const [sess]: any = await pool.execute(
    `SELECT s.id, s.table_id AS tableId, s.order_id AS orderId, s.hourly_rate AS rate, s.min_min AS minMin, COALESCE(o.pricelist_id, t.pricelist_id) AS pl, TIMESTAMPDIFF(SECOND, s.started_at, NOW()) AS startedAgo
     FROM table_sessions s JOIN tables t ON t.id = s.table_id JOIN orders o ON o.id = s.order_id WHERE s.branch_id = ? AND s.ended_at IS NULL${tableId ? ' AND s.table_id = ?' : ''}`, tableId ? [branchId, tableId] : [branchId]);
  const out: any[] = [];
  for (const x of sess) {
    const [ps]: any = await pool.execute('SELECT TIMESTAMPDIFF(SECOND, started_at, NOW()) AS f, IF(ended_at IS NULL, NULL, TIMESTAMPDIFF(SECOND, ended_at, NOW())) AS t FROM table_session_pauses WHERE session_id = ?', [x.id]);
    const [[pl]]: any = x.pl ? await pool.execute('SELECT min_price AS minPrice, grace_min AS graceMin FROM snooker_pricelists WHERE id = ?', [x.pl]) : [[]];
    const r = priceSession({ graceMin: Number(pl?.graceMin) || 0, minPrice: Number(pl?.minPrice) || 0, startedAgo: Number(x.startedAgo), pauses: ps.map((p: any) => ({ from: Number(p.f), to: p.t == null ? null : Number(p.t) })), rows: await priceRows(x.pl), flat: Number(x.rate), minMin: x.minMin, tzOffsetMin: tzOffsetMin(new Date()) });
    out.push({ id: x.id, tableId: x.tableId, orderId: x.orderId, rate: Number(x.rate), seconds: r.activeSec, minutes: r.minutes, amount: r.amount, rateNow: r.rateNow, paused: r.paused, pinned: r.pinned });
  }
  return out;
}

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
    `SELECT s.id, s.order_id, s.hourly_rate, t.label FROM table_sessions s JOIN tables t ON t.id = s.table_id
     WHERE s.table_id = ? AND s.branch_id = ? AND s.ended_at IS NULL ORDER BY s.id DESC LIMIT 1`, [tableId, branchId]);
  if (!s) return null;
  const [live] = await runningSessions(branchId, tableId);
  await pool.execute('UPDATE table_session_pauses SET ended_at = NOW() WHERE session_id = ? AND ended_at IS NULL', [s.id]);
  const minutes = live.minutes;
  const amount = bill ? live.amount : 0;
  let itemId: number | null = null;
  if (bill && amount > 0) {
    const vat = await vatRateAt(branchId);
    const name = `Snooker ${s.label} · ${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} h`;
    const [r]: any = await pool.execute(
      `INSERT INTO order_items (order_id, menu_item_id, name_primary, quantity, unit_price, total_price, notes, vat_rate, sent_to_kitchen) VALUES (?, NULL, ?, 1, ?, ?, ?, ?, 1)`,
      [s.order_id, name, amount, amount, null, vat]);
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
