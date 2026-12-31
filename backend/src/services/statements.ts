import crypto from 'crypto';
import { pool } from '../db/connection';
import { BonLine, renderBon, escposRaster, sendToPrinter } from './bonPrinter';
import { docName, langOf, money, Lang } from './documents';
import { statement } from './customers';

const TZ = process.env.TZ_NAME || 'Asia/Jerusalem';
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const e = (s: any) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]!));

const SL: Record<Lang, any> = {
  he: { title: 'כרטסת לקוח', dayTotal: 'סה״כ ליום', att: 'לכבוד', taxId: 'ע.מ / ח.פ', period: 'לתקופה', from: 'מ-', to: 'עד', opening: 'יתרת פתיחה', closing: 'יתרת סגירה', debit: 'חיוב', credit: 'זכות', balance: 'יתרה', date: 'תאריך', desc: 'תיאור',
        sale: 'מכירה · הזמנה', payment: 'תשלום', adjustment: 'התאמה', openingLine: 'יתרת פתיחה', rounding: 'עיגול החשבונית', inInvoice: 'בחשבונית', open: 'פתוח', totDebit: 'סה״כ חיובים', totCredit: 'סה״כ זכויות', owes: 'חייב', inCredit: 'בזכות', issued: 'הופק',
        methods: { cash: 'מזומן', credit_card: 'כרטיס אשראי', cheque: 'שיק', voucher: 'שובר', gift_card: 'כרטיס מתנה' } },
  en: { title: 'Customer statement', dayTotal: 'Day total', att: 'Att.', taxId: 'Tax ID', period: 'Period', from: 'From', to: 'To', opening: 'Opening balance', closing: 'Closing balance', debit: 'Debit', credit: 'Credit', balance: 'Balance', date: 'Date', desc: 'Description',
        sale: 'Sale · order', payment: 'Payment', adjustment: 'Adjustment', openingLine: 'Opening balance', rounding: 'Invoice rounding', inInvoice: 'in invoice', open: 'open', totDebit: 'Total debits', totCredit: 'Total credits', owes: 'owes', inCredit: 'in credit', issued: 'Issued',
        methods: { cash: 'Cash', credit_card: 'Credit card', cheque: 'Cheque', voucher: 'Voucher', gift_card: 'Gift card' } },
  ar: { title: 'كشف حساب الزبون', dayTotal: 'مجموع اليوم', att: 'السادة', taxId: 'الرقم الضريبي', period: 'للفترة', from: 'من', to: 'إلى', opening: 'الرصيد الافتتاحي', closing: 'الرصيد الختامي', debit: 'مدين', credit: 'دائن', balance: 'الرصيد', date: 'التاريخ', desc: 'الوصف',
        sale: 'بيع · طلب', payment: 'دفعة', adjustment: 'تسوية', openingLine: 'رصيد افتتاحي', rounding: 'تقريب الفاتورة', inInvoice: 'ضمن الفاتورة', open: 'مفتوح', totDebit: 'مجموع المدين', totCredit: 'مجموع الدائن', owes: 'مدين', inCredit: 'دائن', issued: 'صدر',
        methods: { cash: 'نقداً', credit_card: 'بطاقة ائتمان', cheque: 'شيك', voucher: 'قسيمة', gift_card: 'بطاقة هدية' } },
  ru: { title: 'Выписка по счёту клиента', dayTotal: 'Итого за день', att: 'Кому', taxId: 'Налоговый №', period: 'За период', from: 'С', to: 'По', opening: 'Начальное сальдо', closing: 'Конечное сальдо', debit: 'Дебет', credit: 'Кредит', balance: 'Баланс', date: 'Дата', desc: 'Описание',
        sale: 'Продажа · заказ', payment: 'Платёж', adjustment: 'Корректировка', openingLine: 'Начальное сальдо', rounding: 'Округление счёта', inInvoice: 'в счёте', open: 'открыто', totDebit: 'Всего дебет', totCredit: 'Всего кредит', owes: 'должен', inCredit: 'в плюсе', issued: 'Выдано',
        methods: { cash: 'Наличные', credit_card: 'Карта', cheque: 'Чек', voucher: 'Ваучер', gift_card: 'Подарочная карта' } },
};

const ymd = (d: Date | string) => new Date(d).toLocaleDateString('sv-SE', { timeZone: TZ });
const shortDate = (iso: string, lang: Lang) => new Date(iso).toLocaleDateString(lang === 'he' ? 'he-IL' : lang === 'ar' ? 'ar-EG-u-nu-latn' : lang === 'ru' ? 'ru-RU' : 'en-GB', { timeZone: TZ, day: '2-digit', month: '2-digit', year: '2-digit' });

const dateTime = (iso: string, lang: Lang) => `${shortDate(iso, lang)} ${new Date(iso).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })}`;

export interface StatementSelection { ids?: number[]; from?: string; to?: string; groupByDay?: boolean }

/** The chosen part of a customer's account, frozen: opening balance, the rows between the first and the last one chosen, closing balance. */
export async function buildStatement(branchId: number, customerId: number, sel: StatementSelection, langIn?: string) {
  const [[c]]: any = await pool.execute('SELECT id, name, tax_id AS taxId, phone, email, address, lang FROM tab_clients WHERE id = ? AND branch_id = ?', [customerId, branchId]);
  if (!c) throw new Error('CUSTOMER_NOT_FOUND');
  const lang = langOf(langIn || c.lang), T = SL[lang];
  const all = (await statement(branchId, customerId, 100000)).reverse();   // oldest first, each with its balance after
  let chosen: any[];
  if (sel.ids?.length) {
    const ids = new Set(sel.ids.map(Number)), lo = Math.min(...ids), hi = Math.max(...ids);
    chosen = all.filter((r: any) => r.id >= lo && r.id <= hi);
  } else if (sel.from || sel.to) {
    chosen = all.filter((r: any) => (!sel.from || ymd(r.createdAt) >= sel.from) && (!sel.to || ymd(r.createdAt) <= sel.to));
  } else chosen = all;
  const first = chosen[0], idx = first ? all.indexOf(first) : 0;
  const opening = first ? (idx > 0 ? all[idx - 1].balanceAfter : 0) : (all.length ? all[all.length - 1].balanceAfter : 0);
  const closing = chosen.length ? chosen[chosen.length - 1].balanceAfter : opening;
  const [[b]]: any = await pool.execute('SELECT name, legal_name, tax_id, address, phone FROM branches WHERE id = ?', [branchId]);
  const rows = chosen.map((r: any) => {
    const roundingNote = r.note?.startsWith('rounding:') ? `${T.rounding} ${r.note.slice(9)}` : '';
    const dn = r.kind === 'charge' && r.docType === 'delivery_note' && r.docNo;
    const desc = dn ? `${docName(lang, 'delivery_note')} ${r.docNo}${r.orderNo ? ` · ${T.sale} ${r.orderNo}` : ''}` : r.kind === 'charge' ? (r.orderNo ? `${T.sale} ${r.orderNo}` : (r.note && !roundingNote ? r.note : T.openingLine))
      : r.kind === 'payment' ? `${T.payment}${r.method ? ` · ${T.methods[r.method] || r.method}` : ''}` : (r.note || T.adjustment);
    const ref = [r.docType && r.docNo && !dn ? `${docName(lang, r.docType)} ${r.docNo}` : '', r.invoiceNo ? `${T.inInvoice} ${r.invoiceNo}` : '', roundingNote,
      r.kind === 'charge' && r.open > 0.004 ? `${T.open} ${money(r.open)}` : ''].filter(Boolean).join(' · ');
    return { id: r.id, date: new Date(r.createdAt).toISOString(), desc, ref, amount: r.amount, balance: r.balanceAfter };
  });
  return {
    v: 1, type: 'statement', lang, issuedAt: new Date().toISOString(),
    business: { name: b.name, legalName: b.legal_name || b.name, taxId: b.tax_id || '', address: b.address || '', phone: b.phone || '' },
    customer: { id: c.id, name: c.name, taxId: c.taxId || '', phone: c.phone || '', email: c.email || '', address: c.address || '' },
    from: rows[0]?.date || null, to: rows.length ? rows[rows.length - 1].date : null,
    opening: round2(opening), closing: round2(closing),
    totalDebit: round2(rows.filter((r: any) => r.amount > 0).reduce((n: number, r: any) => n + r.amount, 0)),
    totalCredit: round2(-rows.filter((r: any) => r.amount < 0).reduce((n: number, r: any) => n + r.amount, 0)),
    rows,
    groupByDay: !!sel.groupByDay,
    days: sel.groupByDay ? dayTotals(rows) : [],
  };
}

/** Per calendar day: how many lines, the debits (sales) and credits (payments) of the day, and the balance at the end of the day. */
function dayTotals(rows: any[]) {
  const out: { day: string; count: number; debit: number; credit: number; balance: number }[] = [];
  for (const r of rows) {
    const day = ymd(r.date); let d = out[out.length - 1];
    if (!d || d.day !== day) { d = { day, count: 0, debit: 0, credit: 0, balance: 0 }; out.push(d); }
    d.count++; if (r.amount > 0) d.debit = round2(d.debit + r.amount); else d.credit = round2(d.credit - r.amount); d.balance = r.balance;
  }
  return out;
}
const dayOfRow = (r: any) => ymd(r.date);

/** Like a bank statement: what the customer owes is shown as a negative balance, what he paid as positive. */
const bank = (n: number) => money(Math.abs(n) < 0.005 ? 0 : -n);
const status = (n: number, T: any) => (Math.abs(n) < 0.005 ? '' : n > 0 ? T.owes : T.inCredit);

/** The statement as bon lines for a receipt printer. */
export function statementLines(s: any): BonLine[] {
  const lang: Lang = langOf(s.lang), T = SL[lang], rtl = lang === 'he' || lang === 'ar', al: 'end' | 'start' = rtl ? 'end' : 'start';
  const out: BonLine[] = [];
  const line = (text: string, o: Partial<BonLine> = {}) => out.push({ text, align: al, ...o });
  out.push({ text: s.business.name, size: 34, bold: true, align: 'center', gapBefore: 0 });
  const meta = [s.business.taxId && `${T.taxId}: ${s.business.taxId}`, s.business.address, s.business.phone].filter(Boolean).join(' · ');
  if (meta) out.push({ text: meta, size: 22, align: 'center', gapBefore: 2 });
  out.push({ text: s.title || T.title, size: 30, bold: true, align: 'center', invert: true, gapBefore: 10 });
  line(`${T.att}: ${s.customer.name}`, { size: 26, bold: true, gapBefore: 8 });
  if (s.customer.taxId) line(`${T.taxId}: ${s.customer.taxId}`, { size: 22, gapBefore: 2 });
  if (s.from) line(`${T.period}: ${shortDate(s.from, lang)} - ${shortDate(s.to, lang)}`, { size: 22, gapBefore: 2 });
  line(`${T.issued}: ${dateTime(s.issuedAt, lang)}`, { size: 20, gapBefore: 0 });
  out.push({ text: '', rule: true, gapBefore: 6 });
  line(T.opening, { size: 24, bold: true, tail: bank(s.opening), gapBefore: 4 });
  const dayTot = new Map<string, any>((s.days || []).map((d: any) => [d.day, d]));
  s.rows.forEach((r: any, i: number) => {
    const day = dayOfRow(r);
    if (s.groupByDay && (i === 0 || dayOfRow(s.rows[i - 1]) !== day)) line(shortDate(r.date, lang), { size: 24, bold: true, gapBefore: 10 });
    line(s.groupByDay ? new Date(r.date).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : dateTime(r.date, lang), { size: 20, tail: (r.amount > 0 ? '-' : '+') + money(Math.abs(r.amount)), gapBefore: 6 });
    line(r.desc, { size: 22, bold: true, gapBefore: 0 });
    line([r.ref, `${T.balance} ${bank(r.balance)}`].filter(Boolean).join(' · '), { size: 18, gapBefore: 0 });
    if (s.groupByDay && (i === s.rows.length - 1 || dayOfRow(s.rows[i + 1]) !== day)) {
      const d = dayTot.get(day); out.push({ text: '', rule: true, gapBefore: 4 });
      line(`${T.dayTotal} (${d.count})`, { size: 22, bold: true, tail: money(d.debit), gapBefore: 2 });
      if (d.credit > 0) line(T.credit, { size: 20, tail: money(d.credit), gapBefore: 0 });
    }
  });
  out.push({ text: '', rule: true, gapBefore: 8 });
  line(T.totDebit, { size: 22, tail: money(s.totalDebit), gapBefore: 2 });
  line(T.totCredit, { size: 22, tail: money(s.totalCredit), gapBefore: 2 });
  line(T.closing, { size: 32, bold: true, tail: bank(s.closing), gapBefore: 8 });
  const st = status(s.closing, T); if (st) line(st, { size: 22, gapBefore: 2 });
  out.push({ text: ' ', size: 10 });
  return out;
}

/** The statement as a web page (the link in a message, and the body of an email). */
export function statementHtml(s: any, forMail = false): string {
  const lang: Lang = langOf(s.lang), T = SL[lang], rtl = lang === 'he' || lang === 'ar';
  const dayTot = new Map<string, any>((s.days || []).map((d: any) => [d.day, d]));
  const rowHtml = (r: any) => `<tr><td class="d">${e(s.groupByDay ? new Date(r.date).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : dateTime(r.date, lang))}</td><td>${e(r.desc)}${r.ref ? `<div class="o">${e(r.ref)}</div>` : ''}</td><td class="n">${r.amount > 0 ? money(r.amount) : ''}</td><td class="n g">${r.amount < 0 ? money(-r.amount) : ''}</td><td class="n">${bank(r.balance)}</td></tr>`;
  const rows = s.rows.map((r: any, i: number) => {
    const day = dayOfRow(r);
    const head = s.groupByDay && (i === 0 || dayOfRow(s.rows[i - 1]) !== day) ? `<tr class="s"><td colspan="5"><b>${e(shortDate(r.date, lang))}</b></td></tr>` : '';
    const d = dayTot.get(day);
    const foot = s.groupByDay && d && (i === s.rows.length - 1 || dayOfRow(s.rows[i + 1]) !== day) ? `<tr class="s"><td colspan="2"><b>${e(T.dayTotal)} (${d.count})</b></td><td class="n"><b>${money(d.debit)}</b></td><td class="n g"><b>${d.credit > 0 ? money(d.credit) : ''}</b></td><td class="n">${bank(d.balance)}</td></tr>` : '';
    return head + rowHtml(r) + foot;
  }).join('');
  return `<!doctype html><html lang="${lang}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(T.title)} - ${e(s.customer.name)}</title>
<style>body{font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif;background:#f3f4f6;margin:0;padding:16px;color:#111}.p{max-width:680px;margin:0 auto;background:#fff;border-radius:14px;padding:24px;box-shadow:0 1px 6px #0002}h1{margin:0;font-size:22px;text-align:center}.c{text-align:center;color:#555;font-size:13px;margin-top:4px}.t{background:#111;color:#fff;text-align:center;font-weight:700;padding:8px;border-radius:8px;margin:16px 0 8px}.m{font-size:14px;color:#333;line-height:1.7}table{width:100%;border-collapse:collapse;margin-top:10px;font-size:14px}th{font-size:12px;color:#666;font-weight:600;text-align:start;padding:6px 4px;border-bottom:2px solid #111}td{padding:6px 4px;border-bottom:1px solid #eee;vertical-align:top}.n{text-align:end;white-space:nowrap;direction:ltr}.d{white-space:nowrap;color:#555}.g{color:#15803d}.o{font-size:12px;color:#666}tr.s td{font-weight:700;border-top:2px solid #111}tr.s.big td{font-size:18px}button{display:block;margin:18px auto 0;padding:12px 28px;border:0;border-radius:10px;background:#2563eb;color:#fff;font-size:16px}@media print{body{background:#fff;padding:0}.p{box-shadow:none}button{display:none}}</style></head><body><div class="p">
<h1>${e(s.business.name)}</h1><div class="c">${e([s.business.taxId && `${T.taxId}: ${s.business.taxId}`, s.business.address, s.business.phone].filter(Boolean).join(' · '))}</div>
<div class="t">${e(T.title)}</div>
<div class="m"><b>${e(T.att)}: ${e(s.customer.name)}${s.customer.taxId ? ` · ${e(T.taxId)} ${e(s.customer.taxId)}` : ''}</b>${s.from ? `<br>${e(T.period)}: ${e(shortDate(s.from, lang))} - ${e(shortDate(s.to, lang))}` : ''}<br>${e(T.issued)}: ${e(dateTime(s.issuedAt, lang))}</div>
<table><tr><th>${e(T.date)}</th><th>${e(T.desc)}</th><th class="n">${e(T.debit)}</th><th class="n">${e(T.credit)}</th><th class="n">${e(T.balance)}</th></tr>
<tr class="s"><td colspan="4">${e(T.opening)}</td><td class="n">${bank(s.opening)}</td></tr>${rows}
<tr class="s"><td colspan="2">${e(T.totDebit)} / ${e(T.totCredit)}</td><td class="n">${money(s.totalDebit)}</td><td class="n g">${money(s.totalCredit)}</td><td></td></tr>
<tr class="s big"><td colspan="4">${e(T.closing)} ${e(status(s.closing, T))}</td><td class="n">${bank(s.closing)}</td></tr></table>
${forMail ? '' : '<button onclick="print()">🖨</button>'}</div></body></html>`;
}

/** A short text version (for SMS / WhatsApp when there is no public link). */
export function statementSummary(s: any): string {
  const lang: Lang = langOf(s.lang), T = SL[lang];
  const lines = [s.business.name, `${T.title} · ${s.customer.name}`];
  if (s.from) lines.push(`${shortDate(s.from, lang)} - ${shortDate(s.to, lang)}`);
  lines.push(`${T.opening}: ₪${bank(s.opening)}`, `${T.totDebit}: ₪${money(s.totalDebit)}`, `${T.totCredit}: ₪${money(s.totalCredit)}`, `${T.closing}: ₪${bank(s.closing)} ${status(s.closing, T)}`.trim());
  return lines.join('\n');
}

export const statementTitle = (s: any) => `${SL[langOf(s.lang)].title} - ${s.business.name}`;

/** Keeps a frozen copy under a random token (the link that goes out in a message). */
export async function saveStatement(branchId: number, customerId: number, snap: any, employeeId?: number): Promise<string> {
  const token = crypto.randomBytes(16).toString('hex');
  await pool.execute('INSERT INTO customer_statements (branch_id, customer_id, token, snapshot, created_by) VALUES (?,?,?,?,?)', [branchId, customerId, token, JSON.stringify(snap), employeeId ?? null]);
  return token;
}

export async function printStatement(branchId: number, snap: any, printerId: number): Promise<void> {
  const [[p]]: any = await pool.execute("SELECT address, paper_dots FROM printers WHERE id = ? AND branch_id = ? AND kind = 'network' AND is_active = 1", [printerId, branchId]);
  if (!p?.address) throw new Error('Choose a network printer');
  await sendToPrinter(p.address, escposRaster(renderBon(statementLines(snap), p.paper_dots || 576)));
}
