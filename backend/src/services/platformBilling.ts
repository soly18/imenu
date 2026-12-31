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
  const conn = await pool.getConnection(); let total = 0, emp: number | null = null;
  try {
    await conn.beginTransaction();
    const [[o]]: any = await conn.execute('SELECT status, total, employee_id AS emp FROM orders WHERE id = ? AND branch_id = ? FOR UPDATE', [orderId, branchId]);
    if (!o || o.status === 'paid' || o.status === 'voided' || o.status === 'cancelled' || !(Number(o.total) > 0)) { await conn.rollback(); return null; }
    total = Math.round(Number(o.total) * 100) / 100; emp = o.emp;
    await conn.execute('INSERT INTO payments (order_id, method, amount, tip, reference, processed_by, customer_id) VALUES (?, ?, ?, 0, ?, ?, ?)', [orderId, 'tab_client', total, d.source, emp, customerId]);
    await conn.execute("UPDATE orders SET status = 'paid', closed_at = NOW(), tip_total = 0 WHERE id = ?", [orderId]);
    await conn.commit();
  } catch (e: any) { await conn.rollback(); console.warn('platform close failed:', String(e?.message || e).slice(0, 150)); return null; }
  finally { conn.release(); }
  void recordSale(orderId);
  try {
    const [[c]]: any = await pool.execute('SELECT name, tax_id AS taxId, phone, doc_mode AS docMode, lang FROM tab_clients WHERE id = ?', [customerId]);
    const type: DocType = c.docMode === 'invoice' ? 'invoice' : 'delivery_note';
    const doc = await issueDocument({ branchId, orderId, type, lang: (c.lang as any) || 'he', customer: { name: c.name, taxId: c.taxId, phone: c.phone }, customerId, employeeId: emp ?? undefined });
    // the company's debt is posted when this note is first printed or sent (postPlatformCharge) — the print below does it when a printer is set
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


/** The company owes from the moment its delivery note is printed or sent: posts the charge on the account, once. Never throws. */
export async function postPlatformCharge(documentId: number): Promise<void> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[d]]: any = await conn.execute(
      `SELECT d.id, d.branch_id AS b, d.order_id AS orderId, d.customer_id AS cid, d.doc_type AS type, d.created_by AS emp, o.total
         FROM documents d JOIN orders o ON o.id = d.order_id JOIN tab_clients c ON c.id = d.customer_id AND c.platform IS NOT NULL
        WHERE d.id = ? AND d.doc_type IN ('delivery_note','invoice') FOR UPDATE`, [documentId]);
    if (!d) { await conn.rollback(); return; }
    const [[x]]: any = await conn.execute('SELECT id FROM customer_ledger WHERE document_id = ? LIMIT 1', [documentId]);
    if (x) { await conn.rollback(); return; }
    const id = await chargeOnAccount(conn, { branchId: d.b, customerId: d.cid, orderId: d.orderId, amount: Number(d.total), employeeId: d.emp ?? undefined });
    await conn.execute('UPDATE customer_ledger SET doc_type = ?, document_id = ? WHERE id = ?', [d.type, d.id, id]);
    await conn.commit();
  } catch (e: any) { await conn.rollback(); console.warn('platform charge failed:', String(e?.message || e).slice(0, 150)); }
  finally { conn.release(); }
}

/** Notes of a company that were issued but not yet printed or sent: not a debt yet. */
export async function pendingNotes(branchId: number, customerId: number) {
  const [rows]: any = await pool.execute(
    `SELECT d.id AS documentId, d.doc_type AS docType, d.seq AS docNo, d.total, d.created_at AS createdAt, o.seq AS orderSeq
       FROM documents d JOIN orders o ON o.id = d.order_id JOIN tab_clients c ON c.id = d.customer_id AND c.platform IS NOT NULL
      WHERE d.branch_id = ? AND d.customer_id = ? AND d.doc_type IN ('delivery_note','invoice') AND d.original_printed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM customer_ledger l WHERE l.document_id = d.id) ORDER BY d.id DESC`, [branchId, customerId]);
  return rows.map((r: any) => ({ ...r, total: Number(r.total), orderNo: r.orderSeq ? String(r.orderSeq) : null }));
}
