import { pool } from '../db/connection';
import { TZ, localDate, localToUtc } from './shabbatTimes';

export interface PaySettings {
  dailyNorm: number; weeklyNorm: number; ot1Hours: number;
  pctOt1: number; pctOt2: number; pctRest: number; pctRestOt1: number; pctRestOt2: number;
  maxShiftHours: number; city: string; candleMinutes: number; havdalahMinutes: number;
}

export async function loadSettings(branchId: number): Promise<PaySettings> {
  await pool.execute('INSERT IGNORE INTO payroll_settings (branch_id) VALUES (?)', [branchId]);
  const [[r]]: any = await pool.execute('SELECT * FROM payroll_settings WHERE branch_id = ?', [branchId]);
  return {
    dailyNorm: Number(r.daily_norm_hours), weeklyNorm: Number(r.weekly_norm_hours), ot1Hours: Number(r.ot1_hours),
    pctOt1: Number(r.pct_ot1), pctOt2: Number(r.pct_ot2), pctRest: Number(r.pct_rest), pctRestOt1: Number(r.pct_rest_ot1), pctRestOt2: Number(r.pct_rest_ot2),
    maxShiftHours: Number(r.max_shift_hours), city: r.shabbat_city, candleMinutes: Number(r.candle_minutes), havdalahMinutes: Number(r.havdalah_minutes),
  };
}

/** The pay categories: hours at the normal rate, the two overtime rates, and the same three inside Shabbat / holiday */
export const CATS = ['n100', 'n125', 'n150', 'r150', 'r175', 'r200'] as const;
export type Cat = typeof CATS[number];
const catOf = (tier: 0 | 1 | 2, rest: boolean): Cat => (rest ? (['r150', 'r175', 'r200'] as const)[tier] : (['n100', 'n125', 'n150'] as const)[tier]);
export const pctOf = (s: PaySettings): Record<Cat, number> => ({ n100: 100, n125: s.pctOt1, n150: s.pctOt2, r150: s.pctRest, r175: s.pctRestOt1, r200: s.pctRestOt2 });

export interface DayRow { date: string; shifts: { id: number; clockIn: string; clockOut: string | null; autoClosed: boolean }[]; hours: number; cats: Record<Cat, number>; pay: number | null }
export interface EmpRow {
  employeeId: number; code: string; name: string; hourlyRate: number | null; hours: number; days: number; cats: Record<Cat, number>;
  idNumber: string | null; catPay: Record<Cat, number>; gross: number | null; openShifts: number; autoClosed: number; noRate: boolean; dayRows: DayRow[];
}

const zeroCats = (): Record<Cat, number> => ({ n100: 0, n125: 0, n150: 0, r150: 0, r175: 0, r200: 0 });
const r2 = (n: number) => Math.round(n * 100) / 100;
const weekKey = (date: string) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); return d.toISOString().slice(0, 10); };   // the Sunday that starts the week

/** [first day, first day of the next month) of a month, as real instants */
export function monthBounds(year: number, month: number): { from: Date; to: Date } {
  return { from: localToUtc(year, month, 1), to: month === 12 ? localToUtc(year + 1, 1, 1) : localToUtc(year, month + 1, 1) };
}

/**
 * The month of every employee: hours by pay category and the gross wage.
 * A shift belongs to the day (and month) it started. Per working day the hours above the daily norm are overtime
 * (the first `ot1Hours` at the first overtime rate, the rest at the second); hours above the weekly norm that are not
 * already daily overtime are overtime too. Hours inside a Shabbat / holiday period use the rest-day rates.
 * The calculation runs minute by minute, so a shift that crosses the start or the end of Shabbat splits exactly.
 */
export async function monthReport(branchId: number, year: number, month: number): Promise<{ settings: PaySettings; business: { name: string; address: string | null; taxId: string | null }; employees: EmpRow[] }> {
  const settings = await loadSettings(branchId);
  const { from, to } = monthBounds(year, month);
  const [emps]: any = await pool.execute(
    `SELECT id, code, first_name AS fn, last_name AS ln, hourly_rate AS rate, daily_norm_hours AS norm, id_number AS idn, (SELECT g.hourly_rate FROM employee_groups g WHERE g.id = employees.group_id) AS grate FROM employees WHERE branch_id = ? ORDER BY last_name, first_name`, [branchId]);
  const [shifts]: any = await pool.execute(
    `SELECT id, employee_id AS eid, clock_in AS cin, clock_out AS cout, auto_closed AS ac FROM shifts WHERE branch_id = ? AND clock_in >= ? AND clock_in < ? ORDER BY clock_in`, [branchId, from, to]);
  // the weekly norm needs the earlier days of the first week, so the minutes of the days before the month are counted too (not paid)
  const weekFrom = new Date(from.getTime() - 7 * 86400000);
  const [prior]: any = await pool.execute(
    `SELECT employee_id AS eid, clock_in AS cin, clock_out AS cout FROM shifts WHERE branch_id = ? AND clock_in >= ? AND clock_in < ? AND clock_out IS NOT NULL ORDER BY clock_in`, [branchId, weekFrom, from]);
  const [rest]: any = await pool.execute(
    `SELECT starts_at AS s, ends_at AS e FROM rest_periods WHERE branch_id = ? AND ends_at > ? AND starts_at < ? ORDER BY starts_at`, [branchId, new Date(weekFrom.getTime() - 86400000), new Date(to.getTime() + 86400000)]);
  const rp: [number, number][] = rest.map((x: any) => [new Date(x.s).getTime(), new Date(x.e).getTime()]);
  const inRest = (ms: number) => { let lo = 0, hi = rp.length - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (ms < rp[mid][0]) hi = mid - 1; else if (ms >= rp[mid][1]) lo = mid + 1; else return true; } return false; };
  const [rates]: any = await pool.execute(
    `SELECT er.employee_id AS eid, er.effective_from AS f, er.hourly_rate AS r FROM employee_rates er JOIN employees e ON e.id = er.employee_id WHERE e.branch_id = ? ORDER BY er.employee_id, er.effective_from`, [branchId]);
  const rateOf = new Map<number, { f: string; r: number }[]>();
  for (const x of rates) { const f = typeof x.f === 'string' ? x.f.slice(0, 10) : new Date(x.f).toLocaleDateString('sv-SE'); (rateOf.get(x.eid) ?? rateOf.set(x.eid, []).get(x.eid)!).push({ f, r: Number(x.r) }); }
  const groupRate = new Map<number, number>(); for (const e of emps) if (Number(e.grate) > 0) groupRate.set(e.id, Number(e.grate));
  const rateAt = (eid: number, date: string): number | null => { const l = rateOf.get(eid); if (!l?.length) return groupRate.get(eid) ?? null; let v = l[0].r; for (const x of l) if (x.f <= date) v = x.r; return v; };
  const pct = pctOf(settings);

  const out: EmpRow[] = [];
  for (const e of emps) {
    const mine = shifts.filter((s: any) => s.eid === e.id);
    const before = prior.filter((s: any) => s.eid === e.id);
    if (!mine.length) continue;
    const norm = (e.norm != null ? Number(e.norm) : settings.dailyNorm) * 60, wnorm = settings.weeklyNorm * 60, ot1 = settings.ot1Hours * 60;
    const dayMin = new Map<string, number>(), wkReg = new Map<string, number>(), wkOt = new Map<string, number>();
    const cats = zeroCats(), catPay = zeroCats(); let gross = 0, noRate = false, hoursMin = 0;
    const days = new Map<string, DayRow & { _min: Record<Cat, number> }>();
    const walk = (cin: Date, cout: Date, paid: boolean, shiftId?: number, ac?: boolean) => {
      const date = localDate(cin), wk = weekKey(date), rate = paid ? rateAt(e.id, date) : null;
      if (paid && rate == null) noRate = true;
      let row = days.get(date);
      if (paid && !row) { row = { date, shifts: [], hours: 0, cats: zeroCats(), pay: 0, _min: zeroCats() }; days.set(date, row); }
      if (paid && row) row.shifts.push({ id: shiftId!, clockIn: cin.toISOString(), clockOut: cout.toISOString(), autoClosed: !!ac });
      const startMin = Math.floor(cin.getTime() / 60000), endMin = Math.floor(cout.getTime() / 60000);
      for (let m = startMin; m < endMin; m++) {
        const cum = dayMin.get(date) ?? 0; dayMin.set(date, cum + 1);
        let tier: 0 | 1 | 2;
        if (cum < norm) {
          if ((wkReg.get(wk) ?? 0) >= wnorm) { const w = wkOt.get(wk) ?? 0; wkOt.set(wk, w + 1); tier = w < ot1 ? 1 : 2; }
          else { wkReg.set(wk, (wkReg.get(wk) ?? 0) + 1); tier = 0; }
        } else tier = cum < norm + ot1 ? 1 : 2;
        if (!paid) continue;
        const c = catOf(tier, inRest(m * 60000));
        row!._min[c] += 1; cats[c] += 1; hoursMin += 1;
        if (rate != null) { const v = (rate / 60) * (pct[c] / 100); gross += v; catPay[c] += v; }
      }
    };
    for (const s of before) walk(new Date(s.cin), new Date(s.cout), false);
    let open = 0, auto = 0;
    for (const s of mine) {
      if (!s.cout) { open++; continue; }
      if (s.ac) auto++;
      walk(new Date(s.cin), new Date(s.cout), true, s.id, !!s.ac);
    }
    const dayRows = [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map((d) => {
      const c = zeroCats(); let h = 0, pay = 0;
      for (const k of CATS) { c[k] = r2(d._min[k] / 60); h += d._min[k]; }
      const rate = rateAt(e.id, d.date);
      if (rate != null) for (const k of CATS) pay += (d._min[k] / 60) * rate * (pct[k] / 100);
      return { date: d.date, shifts: d.shifts, hours: r2(h / 60), cats: c, pay: rate != null ? r2(pay) : null };
    });
    out.push({
      employeeId: e.id, code: e.code, name: `${e.fn} ${e.ln}`, hourlyRate: e.rate != null ? Number(e.rate) : null,
      hours: r2(hoursMin / 60), days: dayRows.length, cats: Object.fromEntries(CATS.map((k) => [k, r2(cats[k] / 60)])) as Record<Cat, number>,
      idNumber: e.idn ?? null, catPay: Object.fromEntries(CATS.map((k) => [k, r2(catPay[k])])) as Record<Cat, number>,
      gross: noRate && gross === 0 ? null : r2(gross), openShifts: open, autoClosed: auto, noRate, dayRows,
    });
  }
  const [[br]]: any = await pool.execute('SELECT name, address, tax_id AS taxId FROM branches WHERE id = ?', [branchId]);
  return { settings, business: { name: br?.name ?? '', address: br?.address ?? null, taxId: br?.taxId ?? null }, employees: out };
}
