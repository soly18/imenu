import { pool } from '../db/connection';
import { PROVIDERS } from './inbound';
import { chargeOnAccount } from './customers';
import { issueDocument, printIssued, type DocType } from './documents';
import { recordSale } from '../routes/sales';

/**
 * Delivery companies (Wolt, Gizra, …) are customers on account: the company pays the restaurant, not the consumer.
 * When an order of a company is delivered it is closed on that company's account with a delivery note (packing list), not an invoice / receipt.
 * At the end of the month (or between two dates) the delivery notes are grouped into ONE tax invoice (with the allocation number) from the customer's screen.
 */
export const providerName = (code: string | null | undefined): string | null => PROVIDERS.find((p) => p.code === code)?.name ?? null;

export async function platformCustomerId(branchId: number, code: string): Promise<number | null> {
  const name = providerName(code); if (!name) return null;
  const [[c]]: any = await pool.execute('SELECT id FROM tab_clients WHERE branch_id = ? AND platform = ?', [branchId, code]);
  if (c) return c.id;
  const [r]: any = await pool.execute("INSERT INTO tab_clients (branch_id, name, platform, doc_mode, credit_limit, is_active) VALUES (?, ?, ?, 'delivery_note', 0, 1)", [branchId, name, code]);
  return r.insertId;
}

/** Closes a delivery company's order on the company's account (once; later calls do nothing). Returns the delivery note number, or null. */
export async function closeOnPlatformAccount(branchId: number, orderId: number): Promise<number | null> {
  const [[d]]: any = await pool.execute('SELECT source FROM order_delivery WHERE order_id = ? AND branch_id = ?', [orderId, branchId]);
  if (!d || !providerName(d.source)) return null;
  const customerId = await platformCustomerId(branchId, d.source); if (!customerId) return null;
  const conn = await pool.getConnection(); let chargeId = 0, total = 0, emp: number | null = null;
  try {
    await conn.beginTransaction();
    const [[o]]: any = await conn.execute('SELECT status, total, employee_id AS emp FROM orders WHERE id = ? AND branch_id = ? FOR UPDATE', [orderId, branchId]);
    if (!o || o.status === 'paid' || o.status === 'voided' || o.status === 'cancelled' || !(Number(o.total) > 0)) { await conn.rollback(); return null; }
    total = Math.round(Number(o.total) * 100) / 100; emp = o.emp;
    await conn.execute('INSERT INTO payments (order_id, method, amount, tip, reference, processed_by, customer_id) VALUES (?, ?, ?, 0, ?, ?, ?)', [orderId, 'tab_client', total, d.source, emp, customerId]);
    chargeId = await chargeOnAccount(conn, { branchId, customerId, orderId, amount: total, employeeId: emp ?? undefined });
    await conn.execute("UPDATE orders SET status = 'paid', closed_at = NOW(), tip_total = 0 WHERE id = ?", [orderId]);
    await conn.commit();
  } catch (e: any) { await conn.rollback(); console.warn('platform close failed:', String(e?.message || e).slice(0, 150)); return null; }
  finally { conn.release(); }
  void recordSale(orderId);
  try {
    const [[c]]: any = await pool.execute('SELECT name, tax_id AS taxId, phone, doc_mode AS docMode, lang FROM tab_clients WHERE id = ?', [customerId]);
    const type: DocType = c.docMode === 'invoice' ? 'invoice' : 'delivery_note';
    const doc = await issueDocument({ branchId, orderId, type, lang: (c.lang as any) || 'he', customer: { name: c.name, taxId: c.taxId, phone: c.phone }, customerId, employeeId: emp ?? undefined });
    await pool.execute('UPDATE customer_ledger SET doc_type = ?, document_id = ? WHERE id = ?', [type, doc.id, chargeId]);
    try { await printIssued(branchId, { id: doc.id, number: doc.number }, type, null); } catch { /* no printer set for this document: it stays in the customer's account, print / send it from there */ }
    return doc.number;
  } catch (e: any) { console.warn('platform note failed:', String(e?.message || e).slice(0, 150)); return null; }
}

/** Safety net: a company order accepted long ago that nobody marked delivered (Gizra does not tell us) is closed after 8 hours. */
export async function closeStalePlatformOrders(): Promise<void> {
  const codes = PROVIDERS.map((p) => p.code);
  const [rows]: any = await pool.query("SELECT order_id AS id, branch_id AS b FROM order_delivery WHERE source IN (?) AND status IN ('accepted','ready','out') AND created_at < NOW() - INTERVAL 8 HOUR LIMIT 50", [codes]);
  for (const r of rows) {
    await pool.execute("UPDATE order_delivery SET status = 'delivered', delivered_at = NOW() WHERE order_id = ?", [r.id]);
    await closeOnPlatformAccount(r.b, r.id);
  }
}
let timer: NodeJS.Timeout | null = null;
export function startPlatformCloser() { if (timer) return; timer = setInterval(() => { closeStalePlatformOrders().catch(() => {}); }, 10 * 60000); }
