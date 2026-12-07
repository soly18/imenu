import { pool } from '../db/connection';

type Db = { execute: (sql: string, params?: any[]) => Promise<any> };

/** Local date as YYYY-MM-DD. */
export const dayOf = (d: Date = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The VAT rate (%) in force on a date: the latest row of vat_rates that started on or before it (falls back to the branch's own rate). */
export async function vatRateAt(branchId: number, date: Date | string = new Date(), db: Db = pool): Promise<number> {
  const day = typeof date === 'string' ? date.slice(0, 10) : dayOf(date);
  const [r]: any = await db.execute('SELECT percent FROM vat_rates WHERE branch_id = ? AND effective_from <= ? ORDER BY effective_from DESC LIMIT 1', [branchId, day]);
  if (r.length) return Number(r[0].percent);
  const [b]: any = await db.execute('SELECT vat_rate AS v FROM branches WHERE id = ?', [branchId]);
  return Number(b[0]?.v ?? 17);
}

/** A dish's VAT share (100 = the full rate, 50 = half the rate, 0 = exempt) applied to a rate. */
export const effectiveRate = (rate: number, share: number) => Math.round(rate * Math.max(0, Math.min(100, share))) / 100;

/** share from a form / import: 0..100, blank = not given */
export const shareIn = (v: any): number | null => { if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : null; };
