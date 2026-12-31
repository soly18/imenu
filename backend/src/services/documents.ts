import crypto from 'crypto';
import { partLabel, parseSlices } from './pizza';
import { pool } from '../db/connection';
import { autoSlipCopies, printOrderSlips } from './cardSlip';
import { BonLine, renderBon, escposRaster, sendToPrinter } from './bonPrinter';

import { PROVIDERS } from './inbound';
export const DOC_TYPES = ['receipt', 'invoice_receipt', 'invoice', 'delivery_note'] as const;
export type DocType = typeof DOC_TYPES[number];
/** Reports that use the same "where to print" choice (per type default + per device) but are not numbered documents. */
export const REPORT_TYPES = ['x_report', 'z_report', 'statement'] as const;
export const PRINTABLE_TYPES: readonly string[] = [...DOC_TYPES, ...REPORT_TYPES];
export type Lang = 'he' | 'en' | 'ar' | 'ru';
export const langOf = (v: any): Lang => (v === 'en' || v === 'ar' || v === 'ru' ? v : 'he');
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const TZ = process.env.TZ_NAME || 'Asia/Jerusalem';

/** Document types that need a paid order, and those that must carry the customer's name (+ tax id). */
export const NEEDS_PAID: Record<DocType, boolean> = { receipt: true, invoice_receipt: true, invoice: true, delivery_note: false };
export const NEEDS_CUSTOMER: Record<DocType, boolean> = { receipt: false, invoice_receipt: false, invoice: true, delivery_note: true };

const L: Record<Lang, any> = {
  he: { tare: 'אריזה', kg: 'ק״ג', types: { receipt: 'קבלה', invoice_receipt: 'חשבונית מס קבלה', invoice: 'חשבונית מס', delivery_note: 'תעודת משלוח' }, no: 'מס׳', date: 'תאריך', order: 'הזמנה', table: 'שולחן', customer: 'לכבוד', taxId: 'ח.פ / ע.מ', taxIdBiz: 'ע.מ', qty: 'כמות', subtotal: 'סכום ביניים', discount: 'הנחה', itemDisc: 'הנחות על פריטים', rounding: 'עיגול', tip: 'טיפ', forDocs: 'עבור', consolidated: 'חשבונית ריכוז', paidTotal: 'סה״כ ששולם', total: 'סה״כ לתשלום', net: 'לפני מע״מ', vat: 'מע״מ', paid: 'שולם', exempt: 'פטור', alloc: 'מספר הקצאה', via: 'הזמנה דרך', received: 'התקבל סך', forOrder: 'עבור הזמנה', methods: { cash: 'מזומן', credit_card: 'כרטיס אשראי', cheque: 'שיק', voucher: 'שובר', tab_client: 'הקפה', member_points: 'נקודות', gift_card: 'כרטיס מתנה' }, msg: 'המסמך שלך' },
  en: { tare: 'Package', kg: 'kg', types: { receipt: 'Receipt', invoice_receipt: 'Tax invoice / receipt', invoice: 'Tax invoice', delivery_note: 'Delivery note' }, no: 'No.', date: 'Date', order: 'Order', table: 'Table', customer: 'Att.', taxId: 'Tax ID', taxIdBiz: 'Tax ID', qty: 'Qty', subtotal: 'Subtotal', discount: 'Discount', itemDisc: 'Item discounts', rounding: 'Rounding', tip: 'Tip', forDocs: 'For', consolidated: 'Consolidated invoice', paidTotal: 'Total paid', total: 'Total', net: 'Before VAT', vat: 'VAT', paid: 'Paid', exempt: 'Exempt', alloc: 'Allocation no.', via: 'Order via', received: 'Received', forOrder: 'For order', methods: { cash: 'Cash', credit_card: 'Credit card', cheque: 'Cheque', voucher: 'Voucher', tab_client: 'On account', member_points: 'Points', gift_card: 'Gift card' }, msg: 'Your document' },
  ar: { tare: 'عبوة', kg: 'كغ', types: { receipt: 'إيصال', invoice_receipt: 'فاتورة ضريبية / إيصال', invoice: 'فاتورة ضريبية', delivery_note: 'مستند تسليم' }, no: 'رقم', date: 'التاريخ', order: 'طلب', table: 'طاولة', customer: 'السادة', taxId: 'رقم ضريبي', taxIdBiz: 'رقم ضريبي', qty: 'الكمية', subtotal: 'المجموع الفرعي', discount: 'خصم', itemDisc: 'خصومات الأصناف', rounding: 'تقريب', tip: 'بقشيش', forDocs: 'عن', consolidated: 'فاتورة مجمّعة', paidTotal: 'الإجمالي المدفوع', total: 'المجموع', net: 'قبل الضريبة', vat: 'ضريبة القيمة المضافة', paid: 'مدفوع', exempt: 'معفى', alloc: 'رقم التخصيص', via: 'طلب عبر', received: 'تم استلام', forOrder: 'عن الطلب', methods: { cash: 'نقداً', credit_card: 'بطاقة ائتمان', cheque: 'شيك', voucher: 'قسيمة', tab_client: 'على الحساب', member_points: 'نقاط', gift_card: 'بطاقة هدية' }, msg: 'مستندك' },
  ru: { tare: 'Тара', kg: 'кг', types: { receipt: 'Квитанция', invoice_receipt: 'Налоговый счёт-квитанция', invoice: 'Налоговый счёт', delivery_note: 'Накладная' }, no: '№', date: 'Дата', order: 'Заказ', table: 'Стол', customer: 'Кому', taxId: 'Налоговый №', taxIdBiz: 'Налоговый №', qty: 'Кол-во', subtotal: 'Подытог', discount: 'Скидка', itemDisc: 'Скидки на позиции', rounding: 'Округление', tip: 'Чаевые', forDocs: 'За', consolidated: 'Сводный счёт', paidTotal: 'Итого оплачено', total: 'Итого', net: 'Без НДС', vat: 'НДС', paid: 'Оплачено', exempt: 'Без НДС', alloc: 'Номер аллокации', via: 'Заказ через', received: 'Получено', forOrder: 'За заказ', methods: { cash: 'Наличные', credit_card: 'Карта', cheque: 'Чек', voucher: 'Ваучер', tab_client: 'В долг', member_points: 'Баллы', gift_card: 'Подарочная карта' }, msg: 'Ваш документ' },
};
export const MARK: Record<Lang, { original: string; copy: string }> = {
  he: { original: 'מקור', copy: 'העתק' }, en: { original: 'ORIGINAL', copy: 'COPY' }, ar: { original: 'أصل', copy: 'نسخة' }, ru: { original: 'ОРИГИНАЛ', copy: 'КОПИЯ' },
};
export type PrintMark = 'original' | 'copy';
export const methodName = (lang: Lang, m: string): string => L[lang].methods[m] || m;
export const docName = (lang: Lang, type: string) => L[lang].types[type] || type;
const pick = (lang: Lang, p: string, s?: string | null, ar?: string | null, ru?: string | null) => (lang === 'ar' ? ar : lang === 'ru' ? ru : lang === 'en' ? s : null) || p;
export const money = (n: number) => (Number(n) < 0 ? '-' : '') + Math.abs(Number(n)).toFixed(2);

export interface Customer { name?: string | null; taxId?: string | null; phone?: string | null }

/** Everything printed on the document, frozen at issue time (later menu / price / VAT changes never alter an issued document). */
async function snapshotOf(orderId: number, branchId: number, type: DocType, number: number, lang: Lang, customer: Customer) {
  const [[o]]: any = await pool.execute(`SELECT o.*, t.label AS tableLabel FROM orders o LEFT JOIN tables t ON t.id = o.table_id WHERE o.id = ? AND o.branch_id = ?`, [orderId, branchId]);
  const [[b]]: any = await pool.execute('SELECT name, legal_name, tax_id, address, phone, email, doc_footer FROM branches WHERE id = ?', [branchId]);
  const [items]: any = await pool.execute(
    `SELECT oi.id, oi.name_primary, oi.name_secondary, mi.name_ar, mi.name_ru, oi.quantity, oi.unit_price, oi.total_price, oi.discount_amount, oi.tare_of, mi.weight_item AS wi, COALESCE(oi.vat_rate, mi.vat_rate, 0) AS rate
       FROM order_items oi LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id WHERE oi.order_id = ? AND oi.is_voided = 0 ORDER BY oi.id`, [orderId]);
  const [chs]: any = await pool.execute(
    `SELECT oic.order_item_id AS iid, oic.name_primary AS p, co.name_secondary AS s, co.name_ar AS ar, co.name_ru AS ru, oic.extra_price AS extra, oic.slices AS sl, oic.slice_total AS st
       FROM order_item_choices oic JOIN order_items oi ON oi.id = oic.order_item_id LEFT JOIN choice_options co ON co.id = oic.choice_id WHERE oi.order_id = ?`, [orderId]);
  const [pays]: any = await pool.execute('SELECT method, amount, tip, reference FROM payments WHERE order_id = ? ORDER BY id', [orderId]);
  const [dls]: any = await pool.execute('SELECT label FROM order_discounts WHERE order_id = ? ORDER BY id', [orderId]);

  const [[dv]]: any = await pool.execute('SELECT kind, source, contact_name AS name, phone, address, city, floor_notes AS notes FROM order_delivery WHERE order_id = ? AND branch_id = ?', [orderId, branchId]);
  const subtotal = Number(o.subtotal), lineDisc = Number(o.line_discount_total || 0), total = Number(o.total);
  const base = round2(subtotal - lineDisc), ratio = base > 0 ? total / base : 0;      // the order-level discount is shared out pro rata
  const byRate = new Map<number, number>();
  const rows = items.map((it: any) => {
    const cs = chs.filter((c: any) => c.iid === it.id);
    const gross = round2(Number(it.total_price) + cs.reduce((n: number, c: any) => n + Number(c.extra || 0), 0) * Number(it.quantity));
    const disc = Number(it.discount_amount || 0), rate = Number(it.rate);
    if (gross > 0) byRate.set(rate, (byRate.get(rate) || 0) + (gross - disc) * ratio);
    else byRate.set(rate, (byRate.get(rate) || 0) + gross * (ratio || 1));
    const nm = pick(lang, it.name_primary, it.name_secondary, it.name_ar, it.name_ru);
    return { name: it.tare_of ? `${L[lang].tare}: ${nm}` : nm, tare: !!it.tare_of, kg: !!it.wi, qty: Number(it.quantity), unit: Number(it.unit_price), total: gross, discount: disc, rate,
      options: optionLines(cs, lang) };
  });
  const vat = [...byRate.entries()].sort((a, b) => b[0] - a[0]).map(([rate, incl]) => { const v = round2(incl * rate / (100 + rate)); return { rate, incl: round2(incl), vat: v, net: round2(incl - v) }; });
  const vatTotal = round2(vat.reduce((n, x) => n + x.vat, 0));
  return {
    v: 1, type, number, lang, issuedAt: new Date().toISOString(),
    business: { name: b.name, legalName: b.legal_name || b.name, taxId: b.tax_id || '', address: b.address || '', phone: b.phone || '', email: b.email || '', footer: b.doc_footer || '' },
    order: { id: orderId, number: o.seq ? String(o.seq) : o.order_number, table: o.tableLabel || null, via: dv ? (PROVIDERS.find((x) => x.code === dv.source)?.name || null) : null },
    customer: { name: customer.name || '', taxId: customer.taxId || '', phone: customer.phone || '' },
    delivery: dv ? { kind: dv.kind, name: dv.name || '', phone: dv.phone || '', address: dv.address || '', city: dv.city || '', notes: dv.notes || '' } : null,
    items: rows, subtotal, discount: round2(Number(o.discount_total || 0)), lineDiscount: lineDisc, rounding: round2(Number(o.rounding_total || 0)), discountLabel: dls.map((d: any) => String(d.label || '').trim()).filter(Boolean).join(', ').slice(0, 60), total, vat, vatTotal, net: round2(total - vatTotal),
    tip: round2(Number(o.tip_total || 0)),
    payments: pays.map((p: any) => ({ method: p.method, amount: Number(p.amount), tip: Number(p.tip || 0), reference: p.reference || null })),
    allocationNumber: null as string | null,
  };
}

/** Issues a document with the next number of its type (continuous per branch and type). */
/** An item's add-ons as lines: plain ones one by one; a pizza's grouped by part ("Right half: olives, mushrooms"), the whole pizza first, then the parts in slice order. */
function optionLines(cs: any[], lang: Lang): string[] {
  const nm = (c: any) => pick(lang, c.p, c.s, c.ar, c.ru);
  const out: string[] = []; const groups = new Map<string, { first: number; label: string; names: string[] }>();
  for (const c of cs) {
    const sl = parseSlices(c.sl), n = Number(c.st);
    if (!sl || !n) { out.push(nm(c)); continue; }
    const whole = sl.length >= n, key = whole ? 'all' : [...sl].sort((x, y) => x - y).join(',');
    if (!groups.has(key)) groups.set(key, { first: whole ? -1 : Math.min(...sl), label: partLabel(sl, n, lang), names: [] });
    groups.get(key)!.names.push(nm(c));
  }
  for (const g of [...groups.values()].sort((x, y) => x.first - y.first)) out.push(`${g.label}: ${g.names.join(', ')}`);
  return out;
}

/** Next free number of a document type, then the INSERT; retried when two documents race for the same number. `build` makes the frozen snapshot for the number it got. */
export async function issueRaw(a: { branchId: number; type: DocType; orderId: number; lang: Lang; customer: Customer; customerId?: number | null; employeeId?: number; build: (seq: number) => Promise<any> }) {
  const [[st]]: any = await pool.execute('SELECT start_no FROM document_settings WHERE branch_id = ? AND doc_type = ?', [a.branchId, a.type]);
  for (let attempt = 0; attempt < 5; attempt++) {
    const [[m]]: any = await pool.execute('SELECT COALESCE(MAX(seq), 0) AS m FROM documents WHERE branch_id = ? AND doc_type = ?', [a.branchId, a.type]);
    const seq = Math.max(Number(m.m) + 1, Number(st?.start_no || 1));
    const snap = await a.build(seq);
    const token = crypto.randomBytes(16).toString('hex');
    try {
      const [r]: any = await pool.execute(
        `INSERT INTO documents (branch_id, doc_type, seq, order_id, customer_id, customer_name, customer_tax_id, customer_phone, total, lang, token, snapshot, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [a.branchId, a.type, seq, a.orderId, a.customerId ?? null, a.customer.name || null, a.customer.taxId || null, a.customer.phone || null, snap.total, a.lang, token, JSON.stringify(snap), a.employeeId ?? null]);
      return { id: r.insertId as number, number: seq, token, snapshot: snap };
    } catch (e: any) { if (e.code !== 'ER_DUP_ENTRY') throw e; }
  }
  throw new Error('Could not allocate a document number');
}

export async function issueDocument(a: { branchId: number; orderId: number; type: DocType; lang: Lang; customer: Customer; customerId?: number | null; employeeId?: number }) {
  const r = await issueRaw({ ...a, build: (seq) => snapshotOf(a.orderId, a.branchId, a.type, seq, a.lang, a.customer) });
  return { id: r.id, number: r.number, token: r.token };
}

export const dateText = (iso: string, lang: Lang) => new Date(iso).toLocaleString(lang === 'he' ? 'he-IL' : lang === 'ar' ? 'ar-EG-u-nu-latn' : lang === 'ru' ? 'ru-RU' : 'en-GB', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' });


/** The discount rows under the dishes: they always add up (subtotal − item discounts − order discount = total). Old documents without lineDiscount are worked out from their lines. */
/** "12.5%" style text: a share of a base amount, without trailing zeros. */
function pctText(part: number, base: number): string {
  if (!(base > 0) || !(part > 0)) return '';
  return `${String(Math.round(part / base * 10000) / 100)}%`;
}
/** Text for the brackets after a row label: a typed discount name (if it is not just a percent) and the percent. */
function bracket(label: string, pct: string): string {
  const l = (label || '').trim(), parts = [l && !/^[\d.,\s]*%$/.test(l) ? l : '', pct].filter(Boolean);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

function discountRows(s: any, T: any, hasItems: boolean): { label: string; value: string }[] {
  const disc = Number(s.discount || 0), rnd = round2(Number(s.rounding || 0));
  const rrow = rnd !== 0 ? [{ label: T.rounding || 'Rounding', value: (rnd > 0 ? '+' : '-') + money(Math.abs(rnd)) }] : [];
  if (!(disc > 0)) return hasItems && rrow.length ? [{ label: T.subtotal, value: money(s.subtotal) }, ...rrow] : rrow.length ? [{ label: T.subtotal, value: money(round2(s.total - rnd)) }, ...rrow] : [];
  const lineD = round2(s.lineDiscount ?? (s.items || []).reduce((n: number, i: any) => n + Number(i.discount || 0), 0));
  const orderD = round2(disc - lineD);
  const rows = [{ label: T.subtotal, value: money(s.subtotal) }];
  if (!hasItems) return [...rows, { label: T.discount + bracket(s.discountLabel, pctText(disc, Number(s.subtotal))), value: '-' + money(disc) }, ...rrow];
  if (lineD > 0) rows.push({ label: (T.itemDisc || T.discount) + bracket('', pctText(lineD, Number(s.subtotal))), value: '-' + money(lineD) });
  if (orderD > 0) rows.push({ label: T.discount + bracket(s.discountLabel, pctText(orderD, round2(Number(s.subtotal) - lineD))), value: '-' + money(orderD) });
  return [...rows, ...rrow];
}

/** Tip rows: the tip is not part of the taxed sale, so it is listed after the total and VAT, with the sum the customer really paid. */
function tipRows(s: any, T: any): { label: string; value: string; bold?: boolean }[] {
  const tip = round2(Number(s.tip || 0)); if (!(tip > 0)) return [];
  return [{ label: T.tip + bracket('', pctText(tip, Number(s.total))), value: money(tip) }, { label: T.paidTotal, value: money(round2(Number(s.total) + tip)), bold: true }];
}

/** The document as bon lines for a 80 mm receipt printer. */
export function docLines(s: any, mark?: PrintMark): BonLine[] {
  const lang: Lang = langOf(s.lang), T = L[lang], rtl = lang === 'he' || lang === 'ar', al: 'end' | 'start' = rtl ? 'end' : 'start';
  const out: BonLine[] = []; const type: DocType = s.type;
  const line = (text: string, o: Partial<BonLine> = {}) => out.push({ text, align: al, ...o });
  const priced = true, hasItems = type !== 'receipt';
  out.push({ text: s.business.name, size: 34, bold: true, align: 'center', gapBefore: 0 });
  if (s.business.legalName && s.business.legalName !== s.business.name) out.push({ text: s.business.legalName, size: 24, align: 'center', gapBefore: 2 });
  const meta = [s.business.taxId && `${T.taxIdBiz}: ${s.business.taxId}`, s.business.address, s.business.phone].filter(Boolean).join(' · ');
  if (meta) out.push({ text: meta, size: 22, align: 'center', gapBefore: 2 });
  out.push({ text: `${T.types[type]}  ${T.no} ${s.number}`, size: 30, bold: true, align: 'center', invert: true, gapBefore: 10 });
  if (s.consolidated) out.push({ text: `(${T.consolidated})`, size: 26, bold: true, align: 'center', gapBefore: 4 });
  if (mark) out.push({ text: MARK[lang][mark], size: 32, bold: true, align: 'center', box: mark === 'original', gapBefore: 6 });
  line(`${T.date}: ${dateText(s.issuedAt, lang)}`, { size: 22, gapBefore: 8 });
  if (!s.refs) line(`${T.order} ${s.order.number}${s.order.table ? ` · ${T.table} ${s.order.table}` : ''}`, { size: 22, gapBefore: 2 });
  if (s.order.via && !s.refs) line(`${T.via} ${s.order.via}`, { size: 24, bold: true, gapBefore: 2 });
  if (s.customer.name) line(`${T.customer}: ${s.customer.name}${s.customer.taxId ? ` · ${T.taxId} ${s.customer.taxId}` : ''}`, { size: 24, bold: true, gapBefore: 4 });
  for (const [i, t] of deliveryLines(s, lang).entries()) line(t, { size: 24, bold: i === 0, gapBefore: i === 0 ? 4 : 0 });
  if (s.refs && hasItems) line(`${T.forDocs}: ${s.refs}`, { size: 22, gapBefore: 2 });
  out.push({ text: '', rule: true, gapBefore: 6 });
  if (hasItems) {
    for (const it of s.items) {
      if (it.header) { line(it.header, { size: 22, bold: true, gapBefore: 10 }); continue; }
      line(it.name, { lead: it.tare ? '' : it.kg ? `${Number(it.qty).toFixed(3)} ${T.kg}` : `${it.qty}×`, size: 26, bold: true, gapBefore: 6, ...(priced ? { tail: money(it.total) } : {}) });
      if (priced && it.kg) line(`× ${money(it.unit)} / ${T.kg}`, { size: 20, indent: 24, gapBefore: 0 });
      for (const o of it.options) line(o, { lead: '+', size: 20, indent: 24, gapBefore: 0 });
      if (priced && it.discount > 0) line(`${T.discount}${bracket('', pctText(it.discount, it.total))}`, { size: 20, indent: 24, gapBefore: 0, tail: '-' + money(it.discount) });
    }
    out.push({ text: '', rule: true, gapBefore: 8 });
  } else {
    if (s.refs || s.order.number) line(s.refs ? `${T.forDocs}: ${s.refs}` : `${T.forOrder} ${s.order.number}`, { size: 26, gapBefore: 6 });
  }
  if (priced) {
    discountRows(s, T, hasItems).forEach((r, i) => line(r.label, { size: 24, tail: r.value, gapBefore: i ? 2 : 4 }));
    line(hasItems ? T.total : T.received, { size: 34, bold: true, tail: money(s.total), gapBefore: 6 });
    if (hasItems) {
      line(T.net, { size: 22, tail: money(s.net), gapBefore: 6 });
      for (const v of s.vat) line(v.rate > 0 ? `${T.vat} ${v.rate}%` : `${T.vat} (${T.exempt})`, { size: 22, tail: money(v.vat), gapBefore: 2 });
    }
    tipRows(s, T).forEach((r, i) => line(r.label, { size: r.bold ? 30 : 26, bold: r.bold, tail: r.value, gapBefore: i ? 4 : 10 }));
    if ((type === 'receipt' || type === 'invoice_receipt') && s.payments.length) {
      out.push({ text: '', rule: true, gapBefore: 8 });
      for (const p of s.payments) line(T.methods[p.method] || p.method, { size: 24, tail: money(Number(p.amount) + Number(p.tip || 0)), gapBefore: 4 });
    }
  }
  if (s.allocationNumber) line(`${T.alloc}: ${s.allocationNumber}`, { size: 22, gapBefore: 8 });
  if (s.business.footer) out.push({ text: s.business.footer, size: 22, align: 'center', gapBefore: 12 });
  if (type === 'delivery_note') { out.push({ text: '', rule: true, gapBefore: 24 }); line('', { size: 18 }); }
  out.push({ text: ' ', size: 10 });
  return out;
}

const DL: Record<Lang, { delivery: string; takeaway: string; phone: string; address: string }> = {
  he: { delivery: 'משלוח', takeaway: 'איסוף עצמי', phone: 'טלפון', address: 'כתובת' },
  en: { delivery: 'Delivery', takeaway: 'Take-away', phone: 'Phone', address: 'Address' },
  ar: { delivery: 'توصيل', takeaway: 'استلام', phone: 'هاتف', address: 'العنوان' },
  ru: { delivery: 'Доставка', takeaway: 'Самовывоз', phone: 'Телефон', address: 'Адрес' },
};
/** The delivery / take-away details of the order, one text per line (what the courier and the customer need on the paper). */
export function deliveryLines(s: any, lang: Lang): string[] {
  const d = s.delivery; if (!d) return [];
  const D = DL[lang], out = [`${d.kind === 'delivery' ? D.delivery : D.takeaway}${d.name ? ': ' + d.name : ''}`];
  if (d.phone) out.push(`${D.phone}: ${d.phone}`);
  if (d.kind === 'delivery' && (d.address || d.city)) out.push(`${D.address}: ${[d.address, d.city].filter(Boolean).join(', ')}`);
  if (d.notes) out.push(String(d.notes));
  return out;
}
const e = (s: any) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]!));

/** The same document as a web page (the link sent by SMS / WhatsApp; the browser can print it or save it as PDF). */
export function docHtml(s: any, mark?: PrintMark, extra = ''): string {
  const lang: Lang = langOf(s.lang), T = L[lang], rtl = lang === 'he' || lang === 'ar', type: DocType = s.type;
  const priced = true, hasItems = type !== 'receipt';
  const rows = hasItems ? s.items.map((it: any) => it.header ? `<tr><td colspan="${priced ? 3 : 2}"><b>${e(it.header)}</b></td></tr>` : `<tr><td>${e(it.name)}${priced && it.kg ? `<div class="o">× ${money(it.unit)} / ${e(T.kg)}</div>` : ''}${it.options.map((o: string) => `<div class="o">+ ${e(o)}</div>`).join('')}${priced && it.discount > 0 ? `<div class="o">${e(T.discount + bracket('', pctText(it.discount, it.total)))} -${money(it.discount)}</div>` : ''}</td><td class="n">${it.tare ? '' : it.kg ? `${Number(it.qty).toFixed(3)} ${T.kg}` : it.qty}</td>${priced ? `<td class="n">${money(it.total)}</td>` : ''}</tr>`).join('') : '';
  const tot = (k: string, v: string, b = false) => `<tr class="${b ? 'b' : ''}"><td colspan="${hasItems ? 2 : 1}">${e(k)}</td><td class="n">${v}</td></tr>`;
  let sums = '';
  if (priced) {
    for (const r of discountRows(s, T, hasItems)) sums += tot(r.label, r.value);
    sums += tot(hasItems ? T.total : T.received, '₪' + money(s.total), true);
    if (hasItems) { sums += tot(T.net, money(s.net)); for (const v of s.vat) sums += tot(v.rate > 0 ? `${T.vat} ${v.rate}%` : `${T.vat} (${T.exempt})`, money(v.vat)); }
    for (const r of tipRows(s, T)) sums += tot(r.label, r.value, !!r.bold);
    if (type === 'receipt' || type === 'invoice_receipt') for (const p of s.payments) sums += tot(T.methods[p.method] || p.method, money(Number(p.amount) + Number(p.tip || 0)));
  }
  return `<!doctype html><html lang="${lang}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(T.types[type])} ${s.number}</title>
<style>body{font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif;background:#f3f4f6;margin:0;padding:16px;color:#111}.p{max-width:560px;margin:0 auto;background:#fff;border-radius:14px;padding:24px;box-shadow:0 1px 6px #0002}h1{margin:0;font-size:22px;text-align:center}.c{text-align:center;color:#555;font-size:13px;margin-top:4px}.t{background:#111;color:#fff;text-align:center;font-weight:700;padding:8px;border-radius:8px;margin:16px 0 8px}.m{font-size:13px;color:#444;line-height:1.7}table{width:100%;border-collapse:collapse;margin-top:10px}td{padding:6px 4px;border-bottom:1px solid #eee;vertical-align:top}.n{text-align:end;white-space:nowrap;direction:ltr}.o{font-size:12px;color:#666}tr.b td{font-size:18px;font-weight:700;border-top:2px solid #111}button{display:block;margin:18px auto 0;padding:12px 28px;border:0;border-radius:10px;background:#2563eb;color:#fff;font-size:16px}@media print{body{background:#fff;padding:0}.p{box-shadow:none}button{display:none}}</style></head><body><div class="p">
<h1>${e(s.business.name)}</h1><div class="c">${e([s.business.legalName !== s.business.name ? s.business.legalName : '', s.business.taxId && `${T.taxIdBiz}: ${s.business.taxId}`, s.business.address, s.business.phone].filter(Boolean).join(' · '))}</div>
<div class="t">${e(T.types[type])} ${e(T.no)} ${s.number}${s.consolidated ? `<br><small>${e(T.consolidated)}</small>` : ''}</div>
${mark ? `<div style="text-align:center;font-weight:700;font-size:20px;margin:10px auto;padding:4px 18px;width:fit-content;${mark === 'original' ? 'border:2px solid #111;border-radius:6px' : 'color:#555'}">${e(MARK[lang][mark])}</div>` : ''}<div class="m">${e(T.date)}: ${e(dateText(s.issuedAt, lang))}<br>${s.refs ? `${e(T.forDocs)}: ${e(s.refs)}` : `${e(T.order)} ${e(s.order.number)}${s.order.table ? ` · ${e(T.table)} ${e(s.order.table)}` : ''}`}${s.order.via && !s.refs ? `<br><b>${e(T.via)} ${e(s.order.via)}</b>` : ''}${s.customer.name ? `<br><b>${e(T.customer)}: ${e(s.customer.name)}${s.customer.taxId ? ` · ${e(T.taxId)} ${e(s.customer.taxId)}` : ''}</b>` : ''}${deliveryLines(s, lang).map((t, i) => `<br>${i === 0 ? '<b>' + e(t) + '</b>' : e(t)}`).join('')}</div>
<table>${hasItems ? `<tr><td></td><td class="n">${e(T.qty)}</td>${priced ? '<td></td>' : ''}</tr>` : ''}${rows}${sums}</table>
${s.allocationNumber ? `<div class="m">${e(T.alloc)}: ${e(s.allocationNumber)}</div>` : ''}${s.business.footer ? `<div class="c" style="margin-top:14px">${e(s.business.footer)}</div>` : ''}
<button onclick="print()">🖨</button></div>${extra}</body></html>`;
}

/**
 * Prints a document. The very first successful print of a document is the ORIGINAL (מקור) and is marked so — once in the document's whole life.
 * Every later print (reprint, extra copies) is marked COPY (העתק). A failed print does not use up the original.
 */
export async function printDocument(docId: number, branchId: number, printerId: number, copies = 1, slips?: { orderId: number; copies: ('customer' | 'merchant')[]; lang?: any }): Promise<{ original: boolean }> {
  const [[d]]: any = await pool.execute('SELECT snapshot FROM documents WHERE id = ? AND branch_id = ?', [docId, branchId]);
  if (!d) throw new Error('Document not found');
  const [[p]]: any = await pool.execute("SELECT address, paper_dots FROM printers WHERE id = ? AND branch_id = ? AND kind = 'network' AND is_active = 1", [printerId, branchId]);
  if (!p?.address) throw new Error('Choose a network printer');
  const snap = JSON.parse(d.snapshot), width = p.paper_dots || 576;
  // Claim the original first, so two prints at the same moment cannot both be the original; give it back if nothing came out.
  const [claim]: any = await pool.execute('UPDATE documents SET original_printed_at = NOW() WHERE id = ? AND original_printed_at IS NULL', [docId]);
  const claimed = claim.affectedRows === 1;
  let sent = 0;
  try {
    const n = Math.max(1, Math.min(5, copies));
    for (let i = 0; i < n; i++) {
      // with credit slips to follow, the invoice is not cut: the customer slip comes right under it on the same strip
      await sendToPrinter(p.address, escposRaster(renderBon(docLines(snap, claimed && i === 0 ? 'original' : 'copy'), width), false, !!slips && i === n - 1));
      sent++;
    }
  } catch (e) {
    if (claimed && sent === 0) await pool.execute('UPDATE documents SET original_printed_at = NULL WHERE id = ?', [docId]);
    throw e;
  }
  if (slips) await printOrderSlips(slips.orderId, branchId, printerId, slips.lang, slips.copies);
  void import('./platformBilling').then((m) => m.postPlatformCharge(docId)).catch(() => {});   // a delivery company owes from the moment its note is printed
  return { original: claimed };
}

/** The printer for a document type on a device: the device's own choice, else the type's default. */
export async function resolvePrinter(branchId: number, type: string, terminalId?: number | null): Promise<number | null> {
  if (terminalId) {
    const [t]: any = await pool.execute('SELECT printer_id FROM document_terminal_printers WHERE branch_id = ? AND terminal_id = ? AND doc_type = ?', [branchId, terminalId, type]);
    if (t.length) return t[0].printer_id;
  }
  const [d]: any = await pool.execute('SELECT printer_id FROM document_settings WHERE branch_id = ? AND doc_type = ?', [branchId, type]);
  return d[0]?.printer_id ?? null;
}

/** Prints a freshly issued document on the printer chosen for its type (device first, then the type's default). Never throws. */
export async function printIssued(branchId: number, d: { id: number; number: number }, type: DocType, terminalId?: number | null, copies = 1): Promise<AutoDoc> {
  const entry: AutoDoc = { id: d.id, type, number: d.number, printed: false, printerName: null };
  try {
    const pid = await resolvePrinter(branchId, type, terminalId);
    if (!pid) { entry.error = 'NO_PRINTER'; return entry; }
    const [[pn]]: any = await pool.execute('SELECT name FROM printers WHERE id = ?', [pid]); entry.printerName = pn?.name ?? null;
    await printDocument(d.id, branchId, pid, copies); entry.printed = true;
  } catch (e: any) { entry.error = String(e.message || e); }
  return entry;
}

export interface AutoDoc { id: number; type: DocType; number: number; printed: boolean; printerName: string | null; error?: string }

/** After a payment: issues (and prints on this device's printer) the documents that go out automatically — the invoice-receipt unless switched off. Never throws. */
export async function autoDocuments(branchId: number, orderId: number, lang: Lang, terminalId?: number | null, employeeId?: number): Promise<AutoDoc[]> {
  const out: AutoDoc[] = [];
  let slipCopies: ('customer' | 'merchant')[] | null = null, slipsDone = false;
  try { slipCopies = await autoSlipCopies(orderId, branchId); } catch { /* no slips */ }
  try {
    const [rows]: any = await pool.execute('SELECT doc_type, enabled, auto_print, copies FROM document_settings WHERE branch_id = ?', [branchId]);
    for (const type of DOC_TYPES) {
      if (NEEDS_CUSTOMER[type] || !NEEDS_PAID[type]) continue;
      const r = rows.find((x: any) => x.doc_type === type);
      const enabled = r ? !!r.enabled : true, auto = r ? !!r.auto_print : type === 'invoice_receipt';
      if (!enabled || !auto) continue;
      try {
        const d = await issueDocument({ branchId, orderId, type, lang, customer: {}, employeeId });
        const entry: AutoDoc = { id: d.id, type, number: d.number, printed: false, printerName: null };
        const pid = await resolvePrinter(branchId, type, terminalId);
        if (!pid) entry.error = 'NO_PRINTER';
        else {
          const [[pn]]: any = await pool.execute('SELECT name FROM printers WHERE id = ?', [pid]); entry.printerName = pn?.name ?? null;
          try { await printDocument(d.id, branchId, pid, r?.copies ?? 1, type === 'invoice_receipt' && slipCopies ? { orderId, copies: slipCopies, lang } : undefined); entry.printed = true; if (type === 'invoice_receipt') slipsDone = true; } catch (e: any) { entry.error = String(e.message || e); }
        }
        out.push(entry);
      } catch (e: any) { console.warn(`Auto document ${type} failed: ${e.message}`); }
    }
    // no invoice carried them (none printed): the slips still come out, on the receipt printer
    if (slipCopies && !slipsDone) { const pid = await resolvePrinter(branchId, 'invoice_receipt', terminalId) ?? await resolvePrinter(branchId, 'receipt', terminalId); if (pid) await printOrderSlips(orderId, branchId, pid, lang, slipCopies); }
  } catch (e: any) { console.error('autoDocuments: ' + e.message); }
  return out;
}

/** A short text version of the document (for SMS / WhatsApp when there is no public link): business, document, total, VAT, payments. */
export function docSummary(s: any): string {
  const lang: Lang = langOf(s.lang), T = L[lang];
  const lines = [s.business.name, `${T.types[s.type]} ${T.no} ${s.number}`, dateText(s.issuedAt, lang)];
  if (s.business.taxId) lines.push(`${T.taxIdBiz}: ${s.business.taxId}`);
  {
    lines.push(`${s.type === 'receipt' ? T.received : T.total}: ₪${money(s.total)}`);
    if (s.type !== 'receipt' && s.vatTotal > 0) lines.push(`${T.vat}: ₪${money(s.vatTotal)}`);
    for (const r of tipRows(s, T)) lines.push(`${r.label}: ₪${r.value}`);
    if (s.type === 'receipt' || s.type === 'invoice_receipt') for (const p of s.payments) lines.push(`${T.methods[p.method] || p.method}: ₪${money(Number(p.amount) + Number(p.tip || 0))}`);
  }
  if (s.customer.name) lines.push(`${T.customer}: ${s.customer.name}`);
  return lines.join('\n');
}


// ── The bill: what the guests of a table get to see what they have to pay (not a tax document, nothing is issued or numbered) ──
const BILL: Record<Lang, { title: string; note: string; scan: string }> = {
  he: { title: 'חשבון לתשלום', note: 'אינו חשבונית מס / קבלה', scan: 'סרקו לתשלום מהיר' },
  en: { title: 'BILL', note: 'Not a tax invoice / receipt', scan: 'Scan to pay' },
  ar: { title: 'الحساب', note: 'ليست فاتورة ضريبية / إيصال', scan: 'امسح للدفع السريع' },
  ru: { title: 'СЧЁТ', note: 'Не является налоговым документом', scan: 'Сканируйте для оплаты' },
};
/** The signature of the pay link of an order (so a link cannot be guessed for another order). */
export const payToken = (orderId: number) => `${orderId}.${crypto.createHmac('sha256', process.env.JWT_SECRET || 'imenu').update(`pay:${orderId}`).digest('hex').slice(0, 20)}`;
export const payTokenOrder = (token: string): number | null => { const id = Number(String(token).split('.')[0]); return Number.isInteger(id) && id > 0 && payToken(id) === token ? id : null; };

/** The bill of an open order as bon lines: the dishes and the amount to pay, with a QR code to the (future) online payment page. */
export async function billLines(orderId: number, branchId: number, lang: Lang, payUrl: string | null): Promise<BonLine[]> {
  const snap: any = await snapshotOf(orderId, branchId, 'invoice', 0, lang, {});
  const out = docLines(snap), T = BILL[lang];
  const h = out.findIndex((l) => l.invert);
  if (h >= 0) out.splice(h, 1, { text: T.title, size: 38, bold: true, align: 'center', invert: true, gapBefore: 10 }, { text: T.note, size: 22, align: 'center', gapBefore: 4 });
  out.pop();                                   // the trailing spacer: the QR goes before it
  if (payUrl) out.push({ text: T.scan, size: 28, bold: true, align: 'center', gapBefore: 14 }, { text: '', qr: payUrl, gapBefore: 6 });
  out.push({ text: ' ', size: 10 });
  return out;
}

export async function printBill(orderId: number, branchId: number, printerId: number, lang: Lang, payUrl: string | null): Promise<void> {
  const [[p]]: any = await pool.execute("SELECT address, paper_dots FROM printers WHERE id = ? AND branch_id = ? AND kind = 'network' AND is_active = 1", [printerId, branchId]);
  if (!p?.address) throw new Error('Choose a network printer');
  await sendToPrinter(p.address, escposRaster(renderBon(await billLines(orderId, branchId, lang, payUrl), Number(p.paper_dots) || 576)));
}
