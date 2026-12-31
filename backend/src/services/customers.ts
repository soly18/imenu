import bcrypt from 'bcryptjs';
import type { PoolConnection } from 'mysql2/promise';
import { pool } from '../db/connection';
import { issueDocument, issueRaw, printIssued, docName, dateText, langOf, AutoDoc, DocType, Lang } from './documents';

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const SETTLE_METHODS = ['cash', 'credit_card', 'cheque', 'voucher', 'gift_card'] as const;

export interface CustomerRow {
  id: number; name: string; phone: string | null; taxId: string | null; address: string | null; email: string | null; notes: string | null;
  groupId: number | null; groupName: string | null; creditLimit: number; docMode: 'delivery_note' | 'invoice'; lang: string; isActive: boolean; balance: number; openCount: number; lastActivity: string | null;
}

const SELECT_CUSTOMERS = `
  SELECT c.id, c.name, c.phone, c.tax_id AS taxId, c.address, c.email, c.notes, c.group_id AS groupId, (SELECT g.name FROM customer_groups g WHERE g.id = c.group_id) AS groupName, c.credit_limit AS creditLimit, c.doc_mode AS docMode, c.lang, c.is_active AS isActive,
         COALESCE((SELECT SUM(l.amount) FROM customer_ledger l WHERE l.customer_id = c.id), 0) AS balance,
         (SELECT COUNT(*) FROM customer_ledger l WHERE l.customer_id = c.id AND l.kind = 'charge' AND l.amount - l.paid_amount > 0.004) AS openCount,
         (SELECT MAX(l.created_at) FROM customer_ledger l WHERE l.customer_id = c.id) AS lastActivity
    FROM tab_clients c`;

const toRow = (r: any): CustomerRow => ({
  ...r, creditLimit: Number(r.creditLimit || 0), balance: round2(Number(r.balance || 0)), openCount: Number(r.openCount || 0), isActive: !!r.isActive,
  docMode: r.docMode === 'invoice' ? 'invoice' : 'delivery_note',
});

export async function listCustomers(branchId: number, q = '', activeOnly = false): Promise<CustomerRow[]> {
  const like = `%${q.trim()}%`;
  const [rows]: any = await pool.execute(
    `${SELECT_CUSTOMERS} WHERE c.branch_id = ? ${activeOnly ? 'AND c.is_active = 1' : ''} ${q.trim() ? 'AND (c.name LIKE ? OR c.phone LIKE ? OR c.tax_id LIKE ?)' : ''} ORDER BY c.name`,
    q.trim() ? [branchId, like, like, like] : [branchId]);
  return rows.map(toRow);
}

export async function getCustomer(branchId: number, id: number): Promise<CustomerRow | null> {
  const [rows]: any = await pool.execute(`${SELECT_CUSTOMERS} WHERE c.branch_id = ? AND c.id = ?`, [branchId, id]);
  return rows.length ? toRow(rows[0]) : null;
}

/** The sale on account: called inside the payment transaction, with the customer row locked. Returns the ledger line (the document is attached after the commit). */
export async function chargeOnAccount(conn: PoolConnection, a: { branchId: number; customerId: number; orderId: number; amount: number; employeeId?: number }): Promise<number> {
  const [r]: any = await conn.execute(
    `INSERT INTO customer_ledger (branch_id, customer_id, kind, order_id, amount, created_by) VALUES (?, ?, 'charge', ?, ?, ?)`,
    [a.branchId, a.customerId, a.orderId, round2(a.amount), a.employeeId ?? null]);
  return r.insertId;
}

/** Locks the customer and says whether the sale fits under his credit limit. */
export async function creditCheck(conn: PoolConnection, branchId: number, customerId: number, amount: number):
  Promise<{ ok: true } | { ok: false; code: 'CUSTOMER_NOT_FOUND' | 'CUSTOMER_INACTIVE' | 'CREDIT_LIMIT'; balance?: number; limit?: number }> {
  const [c]: any = await conn.execute('SELECT id, credit_limit AS lim, is_active AS active FROM tab_clients WHERE id = ? AND branch_id = ? FOR UPDATE', [customerId, branchId]);
  if (!c.length) return { ok: false, code: 'CUSTOMER_NOT_FOUND' };
  if (!c[0].active) return { ok: false, code: 'CUSTOMER_INACTIVE' };
  const limit = Number(c[0].lim || 0);
  if (limit > 0) {
    const [[b]]: any = await conn.execute('SELECT COALESCE(SUM(amount), 0) AS bal FROM customer_ledger WHERE customer_id = ?', [customerId]);
    const balance = round2(Number(b.bal));
    if (balance + amount > limit + 0.004) return { ok: false, code: 'CREDIT_LIMIT', balance, limit };
  }
  return { ok: true };
}

/** A manager's PIN (checked against every active manager / admin of the branch) lets a sale go over the credit limit. */
export async function managerPinOk(branchId: number, pin: any): Promise<boolean> {
  if (!pin) return false;
  const [mgrs]: any = await pool.execute("SELECT pin FROM employees WHERE branch_id = ? AND is_active = 1 AND role IN ('admin', 'manager')", [branchId]);
  for (const m of mgrs) if (m.pin && await bcrypt.compare(String(pin), m.pin)) return true;
  return false;
}

/** After the payment commit: the document that goes with a sale on account — a delivery note, or a tax invoice, as the customer is managed. */
export async function issueTabDocument(a: { branchId: number; customerId: number; orderId: number; chargeId: number; lang: Lang; terminalId?: number | null; employeeId?: number }): Promise<AutoDoc | null> {
  try {
    const c = await getCustomer(a.branchId, a.customerId);
    if (!c) return null;
    const type: DocType = c.docMode === 'invoice' ? 'invoice' : 'delivery_note';
    const d = await issueDocument({ branchId: a.branchId, orderId: a.orderId, type, lang: a.lang, customer: { name: c.name, taxId: c.taxId, phone: c.phone }, customerId: c.id, employeeId: a.employeeId });
    await pool.execute('UPDATE customer_ledger SET doc_type = ?, document_id = ? WHERE id = ?', [type, d.id, a.chargeId]);
    return await printIssued(a.branchId, d, type, a.terminalId);
  } catch (e: any) { console.error('issueTabDocument: ' + e.message); return null; }
}

/** The statement, oldest first with a running balance (the screen shows it newest first, like a bank). */
export async function statement(branchId: number, customerId: number, limit = 500) {
  const [rows]: any = await pool.execute(
    `SELECT l.id, l.kind, l.doc_type AS docType, l.document_id AS documentId, d.seq AS docNo, l.order_id AS orderId, o.seq AS orderSeq, o.order_number AS orderNumber,
            l.invoice_id AS invoiceId, inv.seq AS invoiceNo, l.amount, l.paid_amount AS paidAmount, l.method, l.note, l.created_at AS createdAt, e.first_name AS byName
       FROM customer_ledger l
       LEFT JOIN documents d ON d.id = l.document_id
       LEFT JOIN documents inv ON inv.id = l.invoice_id
       LEFT JOIN orders o ON o.id = l.order_id
       LEFT JOIN employees e ON e.id = l.created_by
      WHERE l.branch_id = ? AND l.customer_id = ? ORDER BY l.id`, [branchId, customerId]);
  let run = 0;
  const all = rows.map((r: any) => {
    run = round2(run + Number(r.amount));
    return { ...r, amount: Number(r.amount), paidAmount: Number(r.paidAmount), open: r.kind === 'charge' ? round2(Number(r.amount) - Number(r.paidAmount)) : 0, balanceAfter: run, orderNo: r.orderSeq ? String(r.orderSeq) : r.orderNumber || null };
  });
  return all.slice(-limit).reverse();
}

/** A manual line: opening balance (+) or a correction / credit (−). */
export async function adjust(branchId: number, customerId: number, amount: number, note: string, employeeId?: number) {
  const a = round2(amount);
  if (!a) throw new Error('ZERO');
  await pool.execute(
    `INSERT INTO customer_ledger (branch_id, customer_id, kind, amount, note, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
    [branchId, customerId, a > 0 ? 'charge' : 'adjust', a, note.slice(0, 255) || null, employeeId ?? null]);
}

// ── settlement ───────────────────────────────────────────────────────────────────────────────────

const refsText = (lang: Lang, docs: { type: string; no: number }[]) => {
  const by = new Map<string, number[]>();
  for (const d of docs) by.set(d.type, [...(by.get(d.type) || []), d.no]);
  return [...by.entries()].map(([t, ns]) => `${docName(lang, t)} ${ns.sort((a, b) => a - b).join(', ')}`).join(' · ');
};

async function baseSnapshot(branchId: number, type: DocType, number: number, lang: Lang, customer: any) {
  const [[b]]: any = await pool.execute('SELECT name, legal_name, tax_id, address, phone, email, doc_footer FROM branches WHERE id = ?', [branchId]);
  return {
    v: 1, type, number, lang, issuedAt: new Date().toISOString(),
    business: { name: b.name, legalName: b.legal_name || b.name, taxId: b.tax_id || '', address: b.address || '', phone: b.phone || '', email: b.email || '', footer: b.doc_footer || '' },
    order: { id: 0, number: '', table: null }, customer: { name: customer.name || '', taxId: customer.taxId || '', phone: customer.phone || '' },
    items: [] as any[], subtotal: 0, discount: 0, lineDiscount: 0, rounding: 0, discountLabel: '', total: 0, vat: [] as any[], vatTotal: 0, net: 0, tip: 0, payments: [] as any[],
    allocationNumber: null as string | null,
  };
}

export interface SettleInput { customerId: number; chargeIds: number[]; amount: number; method: string; lang?: Lang; terminalId?: number | null; employeeId?: number; allocationNumber?: string }
export interface SettleResult { documents: AutoDoc[]; applied: number; credit: number; balance: number }

/**
 * The customer pays (all or part of) what he owes.
 *  – charges the cashier ticked are paid oldest first; what is left over stays as credit on the account;
 *  – delivery-note customer: the ticked, not-yet-invoiced notes become ONE tax invoice (tax invoice / receipt when this payment covers them in full);
 *  – every payment that is not already on an invoice/receipt gets a receipt.
 */
export async function settle(branchId: number, a: SettleInput): Promise<SettleResult> {
  const amount = round2(a.amount);
  if (!(amount >= 0)) throw new Error('BAD_AMOUNT');
  if (amount > 0 && !(SETTLE_METHODS as readonly string[]).includes(a.method)) throw new Error('BAD_METHOD');
  const conn = await pool.getConnection();
  const docs: { id: number; number: number; type: DocType }[] = [];
  let applied = 0, balance = 0;
  try {
    await conn.beginTransaction();
    const [cs]: any = await conn.execute('SELECT id, name, tax_id AS taxId, phone, doc_mode AS docMode, lang FROM tab_clients WHERE id = ? AND branch_id = ? FOR UPDATE', [a.customerId, branchId]);
    if (!cs.length) throw new Error('CUSTOMER_NOT_FOUND');
    const c = cs[0], lang = a.lang || langOf(c.lang), customer = { name: c.name, taxId: c.taxId, phone: c.phone };
    const ids = [...new Set((a.chargeIds || []).map(Number).filter((n) => Number.isInteger(n)))];
    let sel: any[] = [];
    if (ids.length) {
      const [rows]: any = await conn.query(
        `SELECT l.*, d.seq AS docNo, d.snapshot AS snap, inv.seq AS invNo FROM customer_ledger l LEFT JOIN documents d ON d.id = l.document_id LEFT JOIN documents inv ON inv.id = l.invoice_id
          WHERE l.customer_id = ? AND l.branch_id = ? AND l.kind = 'charge' AND l.id IN (?) AND l.amount - l.paid_amount > 0.004 ORDER BY l.id FOR UPDATE`, [a.customerId, branchId, ids]);
      sel = rows;
      if (sel.length !== ids.length) throw new Error('CHARGE_NOT_OPEN');
    }
    if (!sel.length && !(amount > 0)) throw new Error('NOTHING_TO_DO');
    const open = (l: any) => round2(Number(l.amount) - Number(l.paid_amount));
    const toInvoice = sel.filter((l) => l.doc_type === 'delivery_note' && !l.invoice_id);
    // The delivery notes carry exact totals; the bill is rounded now, on the invoice (to the branch's step, nearest). The difference goes on the first note's ledger line, so the account matches the invoice.
    let rnd = 0, exactSum = 0;
    if (toInvoice.length) {
      exactSum = round2(toInvoice.reduce((n, l) => n + Number(JSON.parse(l.snap).total), 0));
      const [[br]]: any = await conn.execute('SELECT rounding_step AS step FROM branches WHERE id = ?', [branchId]);
      const step = Number(br?.step) > 0.011 ? Number(br.step) : 0;
      const rounded = step && exactSum > 0 ? round2(Math.round(exactSum / step + 1e-9) * step) : exactSum;
      rnd = round2(rounded - exactSum);
      if (rnd !== 0) {
        await conn.execute('UPDATE customer_ledger SET amount = amount + ?, note = ? WHERE id = ?', [rnd, `rounding:${rnd > 0 ? '+' : '-'}${Math.abs(rnd).toFixed(2)}`, toInvoice[0].id]);
        toInvoice[0].amount = round2(Number(toInvoice[0].amount) + rnd);
      }
    }
    const selOpen = round2(sel.reduce((n, l) => n + open(l), 0));
    const invoiceTotal = round2(toInvoice.reduce((n, l) => n + Number(l.amount), 0));
    let receiptCovered = false;   // the payment is already on a tax invoice / receipt, so no separate receipt

    // 1) the delivery notes become one tax invoice
    if (toInvoice.length) {
      const coversAll = toInvoice.length === sel.length && amount >= selOpen - 0.004 && Math.abs(invoiceTotal - selOpen) < 0.005;
      const type: DocType = coversAll ? 'invoice_receipt' : 'invoice';
      const d = await issueRaw({
        branchId, type, orderId: 0, lang, customer, customerId: c.id, employeeId: a.employeeId,
        build: async (seq) => {
          const snap: any = await baseSnapshot(branchId, type, seq, lang, customer);
          const vatBy = new Map<number, { incl: number; vat: number; net: number }>();
          const labels: string[] = [];
          for (const l of toInvoice) {
            const s = JSON.parse(l.snap);
            snap.items.push({ header: `${docName(lang, 'delivery_note')} ${l.docNo} · ${dateText(s.issuedAt, lang)}` }, ...s.items);
            snap.subtotal += Number(s.subtotal); snap.discount += Number(s.discount || 0); snap.lineDiscount += Number(s.lineDiscount || 0);
            snap.rounding += Number(s.rounding || 0); snap.total += Number(s.total); snap.vatTotal += Number(s.vatTotal || 0); snap.net += Number(s.net || 0);
            if (s.discountLabel) labels.push(s.discountLabel);
            for (const v of s.vat || []) { const x = vatBy.get(v.rate) || { incl: 0, vat: 0, net: 0 }; x.incl += v.incl; x.vat += v.vat; x.net += v.net; vatBy.set(v.rate, x); }
          }
          for (const k of ['subtotal', 'discount', 'lineDiscount', 'rounding', 'total', 'vatTotal', 'net']) snap[k] = round2(snap[k]);
          if (rnd !== 0) {   // the invoice total is rounded: its rounding row, and the VAT follows the rounded total
            const ratio = exactSum > 0 ? (exactSum + rnd) / exactSum : 1;
            snap.rounding = round2(snap.rounding + rnd); snap.total = round2(snap.total + rnd);
            for (const x of vatBy.values()) x.incl = round2(x.incl * ratio);
            snap.vatTotal = 0;
          }
          snap.discountLabel = [...new Set(labels)].join(', ').slice(0, 60);
          snap.vat = [...vatBy.entries()].sort((x, y) => y[0] - x[0]).map(([rate, v]) => {
            if (rnd === 0) return { rate, incl: round2(v.incl), vat: round2(v.vat), net: round2(v.net) };
            const vat = round2(v.incl * rate / (100 + rate));
            snap.vatTotal = round2(snap.vatTotal + vat);
            return { rate, incl: round2(v.incl), vat, net: round2(v.incl - vat) };
          });
          if (rnd !== 0) snap.net = round2(snap.total - snap.vatTotal);
          snap.consolidated = true;
          if (a.allocationNumber) snap.allocationNumber = a.allocationNumber;
          snap.refs = refsText(lang, toInvoice.map((l) => ({ type: 'delivery_note', no: l.docNo })));
          if (coversAll) snap.payments = [{ method: a.method, amount, tip: 0, reference: null }];
          return snap;
        },
      });
      docs.push({ id: d.id, number: d.number, type });
      await conn.query('UPDATE customer_ledger SET invoice_id = ? WHERE id IN (?)', [d.id, toInvoice.map((l) => l.id)]);
      if (coversAll) {
        receiptCovered = true;
        await conn.execute(`INSERT INTO customer_ledger (branch_id, customer_id, kind, doc_type, document_id, amount, method, created_by) VALUES (?, ?, 'payment', ?, ?, ?, ?, ?)`,
          [branchId, c.id, type, d.id, -amount, a.method, a.employeeId ?? null]);
      }
    }

    // 2) the payment is spread over the ticked charges, oldest first
    let left = amount;
    for (const l of sel) {
      const x = Math.min(open(l), left);
      if (x > 0) { await conn.execute('UPDATE customer_ledger SET paid_amount = paid_amount + ? WHERE id = ?', [x, l.id]); left = round2(left - x); applied = round2(applied + x); }
    }

    // 3) a receipt for the payment (unless the invoice / receipt above already is one)
    if (amount > 0 && !receiptCovered) {
      const refDocs = sel.map((l) => (l.invoice_id ? { type: 'invoice', no: l.invNo } : { type: l.doc_type || 'invoice', no: l.docNo })).filter((x) => x.no);
      const inv = docs.find((x) => x.type === 'invoice');
      const refs = refsText(lang, [...(inv ? [{ type: 'invoice', no: inv.number }] : []), ...refDocs.filter((r) => r.type !== 'delivery_note' || !inv)]);
      const d = await issueRaw({
        branchId, type: 'receipt', orderId: 0, lang, customer, customerId: c.id, employeeId: a.employeeId,
        build: async (seq) => {
          const snap: any = await baseSnapshot(branchId, 'receipt', seq, lang, customer);
          snap.total = amount; snap.subtotal = amount; snap.net = amount; snap.refs = refs || null;
          snap.payments = [{ method: a.method, amount, tip: 0, reference: null }];
          return snap;
        },
      });
      docs.push({ id: d.id, number: d.number, type: 'receipt' });
      await conn.execute(`INSERT INTO customer_ledger (branch_id, customer_id, kind, doc_type, document_id, amount, method, created_by) VALUES (?, ?, 'payment', 'receipt', ?, ?, ?, ?)`,
        [branchId, c.id, d.id, -amount, a.method, a.employeeId ?? null]);
    }
    const [[b]]: any = await conn.execute('SELECT COALESCE(SUM(amount), 0) AS bal FROM customer_ledger WHERE customer_id = ?', [c.id]);
    balance = round2(Number(b.bal));
    await conn.commit();
    const printed: AutoDoc[] = [];
    for (const d of docs) printed.push(await printIssued(branchId, d, d.type, a.terminalId));
    return { documents: printed, applied, credit: round2(amount - applied), balance };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally { conn.release(); }
}
