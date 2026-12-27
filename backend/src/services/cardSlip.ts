import crypto from 'crypto';
import { pool } from '../db/connection';
import { loadFtp, publishPage } from './ftpPublish';
import { renderBon, escposRaster, sendToPrinter, BonLine } from './bonPrinter';
import { langOf, Lang, dateText } from './documents';

/**
 * The credit-card slip ("שובר אשראי"): what the terminal answered, laid out like the terminal's own receipt.
 * The terminal (PAX / Adytech) returns its merchant and customer receipts as name/value lines; they are kept with the card payment and printed or sent as they are.
 * Other providers have no such lines: the slip is then built from the payment's own fields. A full card number is never kept: only the last 4 digits.
 */
export interface NV { name: string; value: string }
export interface Slip { merchant: NV[]; customer: NV[]; extra?: Record<string, string> }

const clipS = (v: any, n: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const CARDNO = /card.?n(o|um)|pan|מספר כרטיס/i, NOTNO = /name|שם/i;
const LABEL_KEYS = ['name', 'label', 'title', 'key', 'caption', 'description', 'desc', 'text', 'field', 'header', 'prompt'], VALUE_KEYS = ['value', 'val', 'data', 'content', 'text'];
/** One receipt line, whatever the terminal calls its fields: {name,value}, {label,value}, {key,value}, a single {"label":"value"}, or a "label: value" string. */
function oneLine(r: any): NV | null {
  if (r == null) return null;
  if (typeof r === 'string') { const i = r.indexOf(':'); return i > 0 ? { name: r.slice(0, i).trim(), value: r.slice(i + 1).trim() } : { name: '', value: r.trim() }; }
  if (typeof r !== 'object') return { name: '', value: String(r) };
  const str = (k: string) => (typeof r[k] === 'string' || typeof r[k] === 'number' ? String(r[k]) : undefined);
  const vk = VALUE_KEYS.find((k) => str(k) !== undefined), value = vk ? str(vk)! : '';
  let name = LABEL_KEYS.filter((k) => k !== vk).map(str).find((v) => v !== undefined && v !== '') ?? '';
  if (!name) { const others = Object.keys(r).filter((k) => k !== vk && (typeof r[k] === 'string' || typeof r[k] === 'number')); if (!vk && others.length === 1) return { name: others[0], value: String(r[others[0]]) }; if (others.length === 1 && vk) name = String(r[others[0]]); }
  return { name, value };
}
function nvList(x: any): NV[] {
  const arr = Array.isArray(x) ? x : x && typeof x === 'object' ? Object.entries(x).map(([name, value]) => ({ name, value })) : [];
  return arr.slice(0, 60).map(oneLine).filter((r): r is NV => !!r).map((r) => {
    const name = clipS(r.name, 80); let value = clipS(r.value, 200);
    if (CARDNO.test(name) && !NOTNO.test(name)) { const d = value.replace(/\D/g, ''); if (d.length > 4) value = d.slice(-4); }
    return { name, value };
  }).filter((r) => r.name || r.value);
}
/** What may be stored: text lines only, card number cut to the last 4 digits (again, whatever the agent already did). */
export function sanitizeSlip(x: any): Slip | null {
  if (!x || typeof x !== 'object') return null;
  const merchant = nvList(x.merchant), customer = nvList(x.customer);
  const extra: Record<string, string> = {};
  if (x.extra && typeof x.extra === 'object') for (const [k, v] of Object.entries(x.extra).slice(0, 12)) if (clipS(v, 80)) extra[clipS(k, 30)] = clipS(v, 80);
  if (!merchant.length && !customer.length && !Object.keys(extra).length) return null;
  return { merchant, customer, extra };
}
export const newSlipToken = () => crypto.randomBytes(16).toString('hex');

const T: Record<Lang, { title: string; customer: string; merchant: string; sign: string; phone: string; date: string; brand: string; card: string; auth: string; txn: string; kind: string; sale: string; inst: string; amount: string; currency: string; printed: string; test: string }> = {
  he: { title: 'אישור ביצוע עסקה בכרטיס אשראי', customer: 'העתק לקוח', merchant: 'העתק בית עסק', sign: 'חתימת הלקוח', phone: 'מספר טלפון של הלקוח', date: 'תאריך ושעה', brand: 'שם כרטיס', card: 'מספר כרטיס', auth: 'מספר אישור', txn: 'מזהה עסקה', kind: 'סוג עסקה', sale: 'עסקת חיוב', inst: 'מספר תשלומים', amount: 'סכום העסקה', currency: 'ש"ח', printed: 'הודפס', test: 'עסקת בדיקה' },
  en: { title: 'Credit card transaction approval', customer: 'Customer copy', merchant: 'Merchant copy', sign: 'Customer signature', phone: 'Customer phone', date: 'Date and time', brand: 'Card', card: 'Card number', auth: 'Approval number', txn: 'Transaction id', kind: 'Type', sale: 'Sale', inst: 'Payments', amount: 'Amount', currency: 'ILS', printed: 'Printed', test: 'Test transaction' },
  ar: { title: 'تأكيد عملية بالبطاقة الائتمانية', customer: 'نسخة الزبون', merchant: 'نسخة المحل', sign: 'توقيع الزبون', phone: 'هاتف الزبون', date: 'التاريخ والوقت', brand: 'البطاقة', card: 'رقم البطاقة', auth: 'رقم الموافقة', txn: 'رقم العملية', kind: 'نوع العملية', sale: 'عملية دفع', inst: 'عدد الدفعات', amount: 'المبلغ', currency: 'ش.ج', printed: 'طُبع', test: 'عملية تجريبية' },
  ru: { title: 'Подтверждение операции по карте', customer: 'Копия клиента', merchant: 'Копия магазина', sign: 'Подпись клиента', phone: 'Телефон клиента', date: 'Дата и время', brand: 'Карта', card: 'Номер карты', auth: 'Код подтверждения', txn: 'Номер операции', kind: 'Тип', sale: 'Оплата', inst: 'Платежей', amount: 'Сумма', currency: 'ILS', printed: 'Напечатано', test: 'Тестовая операция' },
};

export interface SlipCtx {
  cp: { id: number; amount: number; txn_id?: string | null; auth_code?: string | null; last4?: string | null; brand?: string | null; installments?: number; created_at: any; is_test?: number | boolean };
  slip: Slip | null; business: { name: string; legalName?: string; taxId?: string; address?: string; phone?: string }; lang: Lang;
}
export type Copy = 'customer' | 'merchant';

/** The lines of one copy. The terminal's own lines when it gave some; else the payment's own fields. */
export function slipRows(c: SlipCtx, copy: Copy): NV[] {
  const L = T[c.lang], mine = c.slip ? (copy === 'merchant' ? c.slip.merchant : c.slip.customer) : [];
  const other = c.slip ? (copy === 'merchant' ? c.slip.customer : c.slip.merchant) : [];
  const own = mine.length ? mine : other;
  if (own.length) return own;
  const when = new Date(c.cp.created_at);
  const rows: NV[] = [{ name: L.date, value: dateText(when.toISOString(), c.lang) }];
  if (c.cp.brand) rows.push({ name: L.brand, value: c.cp.brand });
  if (c.cp.last4) rows.push({ name: L.card, value: String(c.cp.last4) });
  if (c.cp.txn_id) rows.push({ name: L.txn, value: String(c.cp.txn_id) });
  if (c.cp.auth_code) rows.push({ name: L.auth, value: String(c.cp.auth_code) });
  rows.push({ name: L.kind, value: L.sale });
  if ((c.cp.installments || 1) > 1) rows.push({ name: L.inst, value: String(c.cp.installments) });
  rows.push({ name: L.amount, value: Number(c.cp.amount).toFixed(2) }, { name: '', value: L.currency });
  return rows;
}

// numbers (UID, RRN, approval, terminal number) would be taken for amounts and put in the amount column: an invisible mark keeps them plain text, aligned like the rest
const plain = (v: string) => (/^[-+]?[\d,]*\.?\d*$/.test(v) && /\d/.test(v) ? v + '\u200e' : v);

export function slipLines(c: SlipCtx, copy: Copy): BonLine[] {
  const L = T[c.lang], rtl = c.lang === 'he' || c.lang === 'ar', al: 'end' | 'start' = rtl ? 'end' : 'start', out: BonLine[] = [];
  out.push({ text: c.business.name, size: 28, bold: true, align: 'center', gapBefore: 0 });
  const meta = [c.business.taxId && `${c.business.taxId}`, c.business.address, c.business.phone].filter(Boolean).join(' · ');
  if (meta) out.push({ text: meta, size: 18, align: 'center', gapBefore: 0 });
  out.push({ text: L.title, size: 22, bold: true, align: 'center', invert: true, gapBefore: 4 });
  out.push({ text: copy === 'merchant' ? L.merchant : L.customer, size: 20, bold: true, align: 'center', gapBefore: 1 });
  if (c.cp.is_test) out.push({ text: L.test, size: 20, bold: true, align: 'center', box: true, gapBefore: 2 });
  out.push({ text: '', rule: true, gapBefore: 2 });
  for (const r of slipRows(c, copy)) {
    if (!r.name) out.push({ text: r.value, size: 20, align: al, gapBefore: 0 });
    else out.push({ text: r.name, size: 20, align: al, tail: plain(r.value), gapBefore: 0 });
  }
  if (copy === 'merchant') {
    out.push({ text: L.sign, size: 18, align: al, gapBefore: 14 }); out.push({ text: '', rule: true, gapBefore: 14 });
    out.push({ text: L.phone, size: 18, align: al, gapBefore: 6 }); out.push({ text: '', rule: true, gapBefore: 14 });
  }
  return out;
}

const e = (s: any) => String(s ?? '').replace(/[<>&"']/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[ch]!));
/** The slip as a web page (the link sent to the customer). */
export function slipHtml(c: SlipCtx, copy: Copy = 'customer'): string {
  const L = T[c.lang], rtl = c.lang === 'he' || c.lang === 'ar';
  const rows = slipRows(c, copy).map((r) => r.name ? `<tr><td>${e(r.name)}</td><td class="v">${e(r.value)}</td></tr>` : `<tr><td colspan="2">${e(r.value)}</td></tr>`).join('');
  return `<!doctype html><html lang="${c.lang}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(L.title)}</title>
<style>body{font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif;background:#f3f4f6;margin:0;padding:16px;color:#111}.p{max-width:460px;margin:0 auto;background:#fff;border-radius:14px;padding:22px;box-shadow:0 1px 6px #0002}h1{margin:0;font-size:22px;text-align:center}.c{text-align:center;color:#555;font-size:13px;margin-top:4px}.t{background:#111;color:#fff;text-align:center;font-weight:700;padding:8px;border-radius:8px;margin:14px 0 6px}table{width:100%;border-collapse:collapse;margin-top:8px}td{padding:6px 4px;border-bottom:1px solid #eee;vertical-align:top;font-size:15px}td.v{text-align:end;direction:ltr;word-break:break-all}button{display:block;margin:18px auto 0;padding:12px 28px;border:0;border-radius:10px;background:#2563eb;color:#fff;font-size:16px}@media print{body{background:#fff;padding:0}.p{box-shadow:none}button{display:none}}</style></head><body><div class="p">
<h1>${e(c.business.name)}</h1><div class="c">${e([c.business.taxId, c.business.address, c.business.phone].filter(Boolean).join(' · '))}</div>
<div class="t">${e(L.title)}</div><table>${rows}</table><button onclick="print()">🖨</button></div></body></html>`;
}
/** The slip as plain text (an SMS when the system has no public address for a link). */
export function slipText(c: SlipCtx, copy: Copy = 'customer'): string {
  return [c.business.name, T[c.lang].title, ...slipRows(c, copy).map((r) => (r.name ? `${r.name}: ${r.value}` : r.value))].join('\n');
}

/** Loads a card payment with its business header, ready to render. */
export async function loadSlip(cardPaymentId: number, branchId: number, langIn?: any): Promise<(SlipCtx & { token: string | null; orderId: number; status: string }) | null> {
  const [[cp]]: any = await pool.execute('SELECT * FROM card_payments WHERE id = ? AND branch_id = ?', [cardPaymentId, branchId]);
  if (!cp) return null;
  const [[b]]: any = await pool.execute('SELECT name, legal_name, tax_id, address, phone FROM branches WHERE id = ?', [branchId]);
  let slip: Slip | null = null; try { slip = cp.slip ? JSON.parse(cp.slip) : null; } catch { slip = null; }
  return { cp: { ...cp, amount: Number(cp.amount) }, slip, lang: langOf(langIn), token: cp.slip_token || null, orderId: cp.order_id, status: cp.status,
    business: { name: b?.name || '', legalName: b?.legal_name || '', taxId: b?.tax_id || '', address: b?.address || '', phone: b?.phone || '' } };
}

/** Prints the chosen copies on a network printer. */
export async function printSlip(c: SlipCtx, branchId: number, printerId: number, copies: Copy[], noCutAtEnd = false): Promise<void> {
  const [[p]]: any = await pool.execute("SELECT address, paper_dots FROM printers WHERE id = ? AND branch_id = ? AND kind = 'network' AND is_active = 1", [printerId, branchId]);
  if (!p?.address) throw new Error('Choose a network printer');
  for (let i = 0; i < copies.length; i++) await sendToPrinter(p.address, escposRaster(renderBon(slipLines(c, copies[i]), p.paper_dots || 576, true), true, noCutAtEnd && i === copies.length - 1));
}

/** The approved card payments of an order (the credit slips that belong with its invoice). */
export async function orderSlips(orderId: number, branchId: number): Promise<{ id: number; token: string | null }[]> {
  const [rows]: any = await pool.execute("SELECT id, slip_token AS token FROM card_payments WHERE order_id = ? AND branch_id = ? AND status = 'approved' AND payment_id IS NOT NULL ORDER BY id", [orderId, branchId]);
  return rows;
}
/** The copies the card terminals of this order print by themselves (null: none). */
export async function autoSlipCopies(orderId: number, branchId: number): Promise<Copy[] | null> {
  const [rows]: any = await pool.execute("SELECT auto_slip AS m FROM card_payments WHERE order_id = ? AND branch_id = ? AND status = 'approved' AND auto_slip IS NOT NULL", [orderId, branchId]);
  if (!rows.length) return null;
  return rows.some((r: any) => r.m === 'both') ? ['customer', 'merchant'] : ['customer'];
}
/** Prints the credit slips of the order (every approved card payment), each copy cut on its own. A slip problem never fails anything. */
export async function printOrderSlips(orderId: number, branchId: number, printerId: number, lang?: any, copies: Copy[] = ['customer']): Promise<void> {
  const [rows]: any = await pool.execute("SELECT id FROM card_payments WHERE order_id = ? AND branch_id = ? AND status = 'approved' ORDER BY id", [orderId, branchId]);
  for (const r of rows) {
    try { const c = await loadSlip(r.id, branchId, lang); if (c) await printSlip(c, branchId, printerId, copies); }
    catch (e: any) { console.warn('order slip print failed:', String(e?.message || e).slice(0, 120)); }
  }
}
/** The link a customer gets for a slip: with FTP publishing on, the page goes to the website folder (like invoices do) and that address is used; otherwise the app's own /slip page. */
export async function slipLink(c: { token: string | null } & SlipCtx, branchId: number, base: string): Promise<string> {
  if (!c.token) return '';
  if ((await loadFtp(branchId)).ftpOn) { const up = await publishPage(branchId, `${c.token}.html`, slipHtml(c)); if (!up.ok) console.warn("slip publish failed:", up.response); return up.ok ? up.url! : ""; }
  return base ? `${base.replace(/\/+$/, '')}/slip/${c.token}` : '';
}

/** The slip as a block that can sit under an invoice on the same page (its own scoped style). */
export function slipBlock(c: SlipCtx, copy: Copy = 'customer'): string {
  const L = T[c.lang], rows = slipRows(c, copy).map((r) => r.name ? `<tr><td>${e(r.name)}</td><td class="slv">${e(r.value)}</td></tr>` : `<tr><td colspan="2">${e(r.value)}</td></tr>`).join('');
  return `<style>.sl{max-width:460px;margin:18px auto;background:#fff;border-radius:14px;padding:22px;box-shadow:0 1px 6px #0002;color:#111;font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif}.sl h2{margin:0;font-size:20px;text-align:center}.sl .slc{text-align:center;color:#555;font-size:13px;margin-top:4px}.sl .slt{background:#111;color:#fff;text-align:center;font-weight:700;padding:8px;border-radius:8px;margin:14px 0 6px}.sl table{width:100%;border-collapse:collapse}.sl td{padding:6px 4px;border-bottom:1px solid #eee;vertical-align:top;font-size:15px}.sl td.slv{text-align:end;direction:ltr;word-break:break-all}@media print{.sl{box-shadow:none;break-before:page}}</style>
<div class="sl" dir="${c.lang === 'he' || c.lang === 'ar' ? 'rtl' : 'ltr'}"><h2>${e(c.business.name)}</h2><div class="slc">${e([c.business.taxId, c.business.address, c.business.phone].filter(Boolean).join(' · '))}</div><div class="slt">${e(L.title)}</div><table>${rows}</table></div>`;
}
/** All credit slips of an order as page blocks (empty when the order was not paid by card). */
export async function orderSlipsHtml(orderId: number, branchId: number, lang?: any): Promise<string> {
  let out = '';
  try { for (const r of await orderSlips(orderId, branchId)) { const c = await loadSlip(r.id, branchId, lang); if (c) out += slipBlock(c); } } catch (err: any) { console.warn('order slips page failed:', String(err?.message || err).slice(0, 120)); }
  return out;
}
