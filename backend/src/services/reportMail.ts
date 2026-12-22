import { pool } from '../db/connection';
import { sendEmail } from './messaging';
import { buildAnalytics, type ReportId } from './analytics';
import { buildReportDoc, toHtml, toPdf } from './reportDoc';
import { getAiSettings, aiReady, insightFor } from './ai';

type L = 'he' | 'en' | 'ar' | 'ru';
const T: Record<L, Record<string, string>> = {
  he: { subject: 'דוח מכירות', sales: 'מכירות נטו', orders: 'הזמנות', avg: 'חשבון ממוצע', guests: 'סועדים', vat: 'מע״מ', tips: 'טיפים', pay: 'אמצעי תשלום', top: 'הפריטים הנמכרים ביותר', emp: 'לפי עובד', disc: 'הנחות', voids: 'ביטולים', cash: 'מזומן', credit_card: 'אשראי', cheque: 'שיק', voucher: 'שובר', tab_client: 'חשבון לקוח', member_points: 'נקודות', gift_card: 'כרטיס מתנה', none: 'אין מכירות בתקופה', dir: 'rtl' },
  en: { subject: 'Sales report', sales: 'Net sales', orders: 'Orders', avg: 'Average check', guests: 'Guests', vat: 'VAT', tips: 'Tips', pay: 'Payment methods', top: 'Best-selling items', emp: 'By employee', disc: 'Discounts', voids: 'Voids', cash: 'Cash', credit_card: 'Credit card', cheque: 'Cheque', voucher: 'Voucher', tab_client: 'Customer account', member_points: 'Points', gift_card: 'Gift card', none: 'No sales in this period', dir: 'ltr' },
  ar: { subject: 'تقرير المبيعات', sales: 'صافي المبيعات', orders: 'الطلبات', avg: 'متوسط الفاتورة', guests: 'الضيوف', vat: 'ضريبة القيمة المضافة', tips: 'البقشيش', pay: 'طرق الدفع', top: 'الأكثر مبيعًا', emp: 'حسب الموظف', disc: 'الخصومات', voids: 'الإلغاءات', cash: 'نقدًا', credit_card: 'بطاقة', cheque: 'شيك', voucher: 'قسيمة', tab_client: 'حساب العميل', member_points: 'نقاط', gift_card: 'بطاقة هدية', none: 'لا توجد مبيعات', dir: 'rtl' },
  ru: { subject: 'Отчёт о продажах', sales: 'Чистые продажи', orders: 'Заказы', avg: 'Средний чек', guests: 'Гости', vat: 'НДС', tips: 'Чаевые', pay: 'Способы оплаты', top: 'Самые продаваемые', emp: 'По сотрудникам', disc: 'Скидки', voids: 'Отмены', cash: 'Наличные', credit_card: 'Карта', cheque: 'Чек', voucher: 'Ваучер', tab_client: 'Счёт клиента', member_points: 'Баллы', gift_card: 'Подарочная карта', none: 'Нет продаж за период', dir: 'ltr' },
};
const money = (v: number) => (Math.round(v * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

export async function buildReportMail(branchId: number, from: string, to: string, lang: L): Promise<{ subject: string; html: string; text: string }> {
  const t = T[lang] || T.en;
  const [[b]]: any = await pool.execute('SELECT name FROM branches WHERE id = ?', [branchId]);
  const [sum, pay, items, emps, exc] = await Promise.all(['summary', 'payments', 'items', 'employees', 'exceptions'].map((r) => buildAnalytics(pool, branchId, r as any, from, to)));
  const c = sum.current;
  const day = from === to ? from : `${from} → ${to}`;
  const row = (a: string, v: string) => `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(a)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:end" dir="ltr">${esc(v)}</td></tr>`;
  const table = (rows: string) => `<table style="border-collapse:collapse;width:100%;max-width:560px;font-size:14px">${rows}</table>`;
  const h = (s: string) => `<h3 style="margin:18px 0 6px;font-size:15px">${esc(s)}</h3>`;
  const html = `<div dir="${t.dir}" style="font-family:Arial,Helvetica,sans-serif;color:#111"><h2 style="margin:0 0 4px">${esc(b?.name || '')}</h2><div style="color:#666;margin-bottom:12px" dir="ltr">${esc(t.subject)} · ${esc(day)}</div>`
    + (c.orders === 0 ? `<p>${esc(t.none)}</p>` : table(row(t.sales, money(c.net)) + row(t.orders, String(c.orders)) + row(t.avg, money(c.avgCheck)) + row(t.guests, String(c.guests)) + row(t.vat, money(c.vat)) + row(t.tips, money(c.tips)) + row(t.disc, money(c.discounts + c.lineDiscounts)) + row(t.voids, money(exc.totals.voids)))
      + h(t.pay) + table(pay.rows.map((r: any) => row(t[r.method] || r.method, money(r.amount))).join(''))
      + h(t.top) + table(items.items.slice(0, 10).map((i: any) => row(`${i.name} ×${i.qty}`, money(i.net))).join(''))
      + h(t.emp) + table(emps.rows.map((r: any) => row(r.name, `${money(r.net)} (${r.orders})`)).join(''))) + '</div>';
  const text = `${b?.name || ''} — ${t.subject} ${day}\n${t.sales}: ${money(c.net)}\n${t.orders}: ${c.orders}\n${t.avg}: ${money(c.avgCheck)}\n${t.tips}: ${money(c.tips)}`;
  return { subject: `${t.subject} · ${b?.name || ''} · ${day}`, html, text };
}

/** Sends the report to the chosen recipients; returns how many were sent and the failures. */
export async function sendReportMail(branchId: number, from: string, to: string, onlyIds?: number[], report: ReportId = 'summary'): Promise<{ sent: number; errors: string[] }> {
  const [[cfg]]: any = await pool.execute('SELECT employee_ids FROM report_mail WHERE branch_id = ?', [branchId]);
  const ids = (onlyIds || String(cfg?.employee_ids || '').split(',').map(Number)).filter((x) => Number.isInteger(x) && x > 0);
  if (!ids.length) return { sent: 0, errors: ['No recipients chosen'] };
  const [emps]: any = await pool.query('SELECT id, email, language FROM employees WHERE branch_id = ? AND is_active = 1 AND email IS NOT NULL AND email <> \'\' AND id IN (?)', [branchId, ids]);
  let sent = 0; const errors: string[] = []; const docs = new Map<string, { pdf: Buffer; html: string }>(); const insights = new Map<string, string>(); const aiEnabled = aiReady(await getAiSettings(branchId));
  for (const e of emps) {
    const lang = (['he', 'en', 'ar', 'ru'].includes(e.language) ? e.language : 'he') as L;
    const m = await buildReportMail(branchId, from, to, lang);
    let att: { filename: string; content: Buffer | string; contentType?: string }[] | undefined;
    try {      // the report with its charts, attached as PDF and as a web page (built once per language)
      let d = docs.get(lang); if (!d) { const doc = await buildReportDoc(branchId, report, from, to, lang); d = { pdf: toPdf(doc), html: toHtml(doc) }; docs.set(lang, d); }
      const base = `${report}_${from}${from === to ? '' : '_' + to}`;
      att = [{ filename: `${base}.pdf`, content: d.pdf, contentType: 'application/pdf' }, { filename: `${base}.html`, content: d.html, contentType: 'text/html; charset=utf-8' }];
    } catch (err: any) { console.error('[report-mail] attachment failed:', err?.message); }
    let html = m.html, txt = m.text;
    try {      // optional AI insights paragraph (only when the AI assistant is set up)
      if (aiEnabled) { let ins = insights.get(lang); if (ins === undefined) { ins = await insightFor(branchId, report, from, to, lang); insights.set(lang, ins); }
        if (ins) { const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;'); html = html.replace('</body>', `<div style="max-width:640px;margin:16px auto;padding:14px 16px;border-radius:12px;background:#f5f3ff;font-family:Arial,sans-serif;font-size:14px;white-space:pre-wrap;color:#111827"><b>✨ AI</b>\n${esc(ins)}</div></body>`); txt += '\n\n✨ AI\n' + ins; } }
    } catch (err: any) { console.error('[report-mail] AI insight failed:', err?.message); }
    const r = await sendEmail(branchId, e.email, m.subject, html, txt, att);
    if (r.ok) sent += 1; else errors.push(`${e.email}: ${r.response}`);
  }
  if (!emps.length) errors.push('The chosen employees have no email address');
  return { sent, errors };
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function tick() {
  try {
    const now = new Date(), hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`, today = ymd(now);
    const [rows]: any = await pool.execute(`SELECT branch_id, send_time, DATE_FORMAT(last_sent, '%Y-%m-%d') AS last_sent FROM report_mail WHERE is_on = 1`);
    for (const r of rows) {
      if (r.last_sent === today || hm < r.send_time) continue;
      await pool.execute('UPDATE report_mail SET last_sent = ? WHERE branch_id = ?', [today, r.branch_id]);   // marked first: a slow mail server must not cause a second send
      const y = new Date(now); y.setDate(y.getDate() - 1);
      const day = r.send_time >= '12:00' ? today : ymd(y);          // an evening time reports today, a night/morning time reports yesterday
      const res = await sendReportMail(r.branch_id, day, day);
      console.log(`[report-mail] business ${r.branch_id}: sent ${res.sent}${res.errors.length ? ' errors: ' + res.errors.join('; ') : ''}`);
    }
  } catch (e: any) { console.error('[report-mail]', e?.message); }
}
export function startReportMailer() { setInterval(tick, 60_000); }
